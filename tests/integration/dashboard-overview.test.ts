import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import request from 'supertest';
import type { AgentMemoryView } from '../../packages/contracts/src/agent';
import type { DashboardOverview } from '../../packages/contracts/src/dashboard';
import { readyMemory } from '../support/agent-memory';
import { fixturePassword, testApplication } from '../support/application';

type Agent = ReturnType<typeof request.agent>;

describe('/dashboard 概览工作台聚合接口与用户隔离', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let alice: Agent;
  let bob: Agent;
  let aliceId: string;
  let png: Buffer;

  async function write(agent: Agent, path: string, body: object, status = 201, method = 'post') {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
    const req = method === 'patch' ? agent.patch(`/api/v1${path}`) : agent.post(`/api/v1${path}`);
    return req
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }

  beforeAll(async () => {
    png = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#2563eb' } })
      .png()
      .withMetadata()
      .toBuffer();
    f = await testApplication();
    admin = request.agent(f.app.getHttpServer());
    alice = request.agent(f.app.getHttpServer());
    bob = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'dash_admin', password: fixturePassword });
    aliceId = (
      await write(alice, '/auth/register', { username: 'dash_alice', password: fixturePassword })
    ).body.user.id;
    await write(bob, '/auth/register', { username: 'dash_bob', password: fixturePassword });
  });

  afterAll(async () => {
    await f?.close();
  });

  it('未登录拒绝访问，新建用户返回空概览状态，完善资料/素材/订单/最近工作后准确聚合且严格隔离用户', async () => {
    await request.agent(f.app.getHttpServer()).get('/api/v1/dashboard/overview').expect(401);

    const empty = (await alice.get('/api/v1/dashboard/overview').expect(200))
      .body as DashboardOverview;
    expect(empty.hotelProfile.readiness).toBe('NEEDS_SETUP');
    expect(empty.hotelProfile.missingFields.length).toBeGreaterThan(0);
    expect(empty.materials.count).toBe(0);
    expect(empty.pendingOrdersCount).toBe(0);
    expect(empty.pendingOrder).toBeNull();
    expect(empty.recentItems).toEqual([]);
    expect(empty.recentLedger).toEqual([]);

    const memory = (await alice.get('/api/v1/agent/memory').expect(200)).body as AgentMemoryView;
    await write(
      alice,
      '/agent/memory',
      readyMemory(memory, { name: '西湖云居酒店', types: ['度假酒店', '商务酒店'] }),
      200,
      'patch',
    );

    const aliceCsrf = (await alice.get('/api/v1/auth/csrf')).body.csrfToken;
    await alice
      .post('/api/v1/materials')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', aliceCsrf)
      .attach('file', png, { filename: 'lobby.png', contentType: 'image/png' })
      .expect(201);

    const plans = (
      await write(admin, '/admin/billing/plans', {
        code: 'dash_starter',
        name: '概览测试套餐',
        enabled: true,
        periodCredits: '200.00',
        priceMinor: '1900',
      })
    ).body;
    const versionId = plans[0].versions[0].id as string;
    const order = (
      await write(alice, '/billing/orders', {
        planVersionId: versionId,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;

    const olderTask = await f.database.agentTask.create({
      data: {
        userId: aliceId,
        title: '早茶推广文案对话',
        updatedAt: new Date(Date.now() - 120_000),
      },
    });
    const newerOta = await f.database.otaCreation.create({
      data: {
        userId: aliceId,
        scene: 'review',
        title: '携程客诉回复草案',
        updatedAt: new Date(Date.now() - 10_000),
      },
    });

    const withPending = (await alice.get('/api/v1/dashboard/overview').expect(200))
      .body as DashboardOverview;
    expect(withPending.hotelProfile.readiness).toBe('READY');
    expect(withPending.hotelProfile.name).toBe('西湖云居酒店');
    expect(withPending.hotelProfile.types).toEqual(['度假酒店', '商务酒店']);
    expect(withPending.materials.count).toBe(1);
    expect(withPending.pendingOrdersCount).toBe(1);
    expect(withPending.pendingOrder).toMatchObject({
      id: order.id,
      planName: '概览测试套餐',
      amountMinor: '1900',
    });
    expect(withPending.recentItems.map((item) => item.id)).toEqual([newerOta.id, olderTask.id]);
    expect(withPending.recentItems[0]).toMatchObject({
      module: 'ota',
      href: `/dashboard/ota?creation=${newerOta.id}`,
    });
    expect(withPending.recentItems[1]).toMatchObject({
      module: 'agent',
      href: `/dashboard/agent?task=${olderTask.id}`,
    });

    await write(
      admin,
      `/admin/billing/orders/${order.id}/confirm`,
      { reason: '线下确认', amountMinor: '1900' },
      201,
    );

    const settled = (await alice.get('/api/v1/dashboard/overview').expect(200))
      .body as DashboardOverview;
    expect(settled.pendingOrdersCount).toBe(0);
    expect(settled.pendingOrder).toBeNull();
    expect(settled.recentLedger.length).toBe(1);
    expect(settled.recentLedger[0]).toMatchObject({
      kind: 'GRANT',
      deltaRemaining: '200.00',
    });

    const bobOverview = (await bob.get('/api/v1/dashboard/overview').expect(200))
      .body as DashboardOverview;
    expect(bobOverview.hotelProfile.readiness).toBe('NEEDS_SETUP');
    expect(bobOverview.hotelProfile.name).toBe('');
    expect(bobOverview.materials.count).toBe(0);
    expect(bobOverview.pendingOrdersCount).toBe(0);
    expect(bobOverview.recentItems).toEqual([]);
    expect(bobOverview.recentLedger).toEqual([]);
  });
});
