import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { AdminOverview } from '../../packages/contracts/src/admin-overview';
import { fixturePassword, testApplication } from '../support/application';

type Agent = ReturnType<typeof request.agent>;

describe('/admin/overview 运营总览只读聚合接口与权限隔离', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let member: Agent;
  let memberId: string;

  async function write(agent: Agent, path: string, body: object, status = 201) {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
    return agent
      .post(`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }

  beforeAll(async () => {
    f = await testApplication();
    admin = request.agent(f.app.getHttpServer());
    member = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'overview_admin', password: fixturePassword });
    memberId = (
      await write(member, '/auth/register', {
        username: 'overview_member',
        password: fixturePassword,
      })
    ).body.user.id;
  });

  afterAll(async () => {
    await f?.close();
  });

  it('未登录与普通用户拒绝访问，管理员返回准确统计、待办队列与脱敏状态灯', async () => {
    await request.agent(f.app.getHttpServer()).get('/api/v1/admin/overview').expect(401);
    await member.get('/api/v1/admin/overview').expect(403);

    const initial = (await admin.get('/api/v1/admin/overview').expect(200)).body as AdminOverview;
    expect(initial.metrics.totalUsers).toBe(2);
    expect(initial.metrics.activeUsers).toBe(2);
    expect(initial.metrics.pendingReconciliations).toBe(0);
    expect(initial.metrics.pendingOfflineOrders).toBe(0);
    expect(initial.metrics.pendingOfflineAmountMinor).toBe('0');
    expect(initial.metrics.fullStorageUsers).toBe(0);
    expect(initial.todos).toEqual([]);
    expect(initial.services).toHaveLength(6);
    expect(initial.services.map((s) => s.key)).toEqual([
      'models',
      'payments',
      'storage',
      'smtp',
      'socialLogin',
      'agent',
    ]);

    const plans = (
      await write(admin, '/admin/billing/plans', {
        code: 'overview_plan',
        name: '总览测试套餐',
        enabled: true,
        periodCredits: '100.00',
        priceMinor: '2500',
      })
    ).body;
    await write(member, '/billing/orders', {
      planVersionId: plans[0].versions[0].id,
      idempotencyKey: randomUUID(),
      acceptBillingRules: true,
    });

    const model = await f.database.platformModel.create({
      data: {
        slug: 'overview-text',
        name: '总览文本模型',
        kind: 'text',
        enabled: true,
      },
    });
    const price = await f.database.modelPriceVersion.create({
      data: {
        platformModelId: model.id,
        version: 1,
        effectiveAt: new Date(),
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '1.00',
          cachedInputPerMillion: '0.00',
          outputPerMillion: '1.00',
        },
      },
    });
    await f.database.aiRequest.create({
      data: {
        userId: memberId,
        platformModelId: model.id,
        priceVersionId: price.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'a'.repeat(64),
        status: 'UNKNOWN',
      },
    });
    await f.database.storageAccount.upsert({
      where: { userId: memberId },
      create: {
        userId: memberId,
        usedBytes: 1073741824n,
        reservedBytes: 0n,
      },
      update: {
        usedBytes: 1073741824n,
      },
    });

    const after = (await admin.get('/api/v1/admin/overview').expect(200)).body as AdminOverview;
    expect(after.metrics.pendingReconciliations).toBe(1);
    expect(after.metrics.pendingOfflineOrders).toBe(1);
    expect(after.metrics.pendingOfflineAmountMinor).toBe('2500');
    expect(after.metrics.fullStorageUsers).toBe(1);
    expect(after.todos.map((t) => t.kind)).toEqual([
      'reconciliation',
      'offline_order',
      'storage_full',
    ]);
    expect(after.todos[0]?.route).toBe('channels/reconciliation');
    expect(after.todos[1]?.route).toBe('billing/orders');
    expect(after.todos[2]?.route).toBe('materials');

    const serialized = JSON.stringify(after);
    expect(serialized).not.toContain('encrypted');
    expect(serialized).not.toContain('passwordHash');
  });
});
