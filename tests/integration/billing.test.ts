import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import type { AuthRequest } from '../../apps/api/src/modules/identity/security.service';
import { BillingService } from '../../apps/api/src/modules/billing/billing.service';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { fixturePassword, testApplication } from '../support/application';
import { Credits, lockAccount } from '../../packages/billing/src/credits';
import {
  DEFAULT_PLAN_BENEFITS,
  DEFAULT_PLAN_FEATURES,
  type AdminPlanView,
  type PlanView,
} from '../../packages/contracts/src/billing';
import { periodEnd } from '../../packages/contracts/src/subscription-policy';
import { BYTES_PER_GIB } from '../../packages/contracts/src/materials';
import {
  confirmOrder,
  createOrder,
  maintainBilling,
  planTerms,
  refundOrder,
} from '../../packages/billing/src/subscriptions';
type Agent = ReturnType<typeof request.agent>;

describe('套餐、30 天订阅及个人积分事务', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let user: Agent;
  let stranger: Agent;
  let userId: string;
  let otherId: string;
  let adminId: string;
  let planId: string;
  let planRevision: number;
  const selection = () => ({ planId, planRevision });
  let orderId: string;
  const agent = () => request.agent(f.app.getHttpServer());
  const tx = <T>(fn: (client: Prisma.TransactionClient) => Promise<T>) =>
    f.database.$transaction(fn, { timeout: 10000 });
  async function mutate(
    client: Agent,
    path: string,
    data: object,
    status = 201,
    method: 'post' | 'patch' = 'post',
  ) {
    const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
    return client[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(data)
      .expect(status);
  }
  const manual = (amountMinor = '1500') => ({
    reason: '线下实际收款核对',
    amountMinor,
  });
  beforeAll(async () => {
    f = await testApplication();
    admin = agent();
    user = agent();
    stranger = agent();
    adminId = (
      await mutate(admin, '/auth/setup', { username: 'billing_admin', password: fixturePassword })
    ).body.user.id;
    userId = (
      await mutate(user, '/auth/register', { username: 'subscriber', password: fixturePassword })
    ).body.user.id;
    otherId = (
      await mutate(stranger, '/auth/register', {
        username: 'other_subscriber',
        password: fixturePassword,
      })
    ).body.user.id;
  });
  afterAll(async () => {
    await f?.close();
  });
  it('管理员新增入门、进阶套餐，金额与积分是十进制字符串，越权和浮点拒绝', async () => {
    const fields = {
      code: 'starter',
      name: '入门套餐',
      enabled: true,
      periodCredits: '100.00',
      priceMinor: '1500',
    };
    await mutate(user, '/admin/billing/plans', fields, 403);
    await mutate(admin, '/admin/billing/plans', { ...fields, priceMinor: '15.01' }, 400);
    const plans = (await mutate(admin, '/admin/billing/plans', fields)).body;
    planId = plans[0].id;
    planRevision = plans[0].revision;
    expect(plans[0]).toMatchObject({
      periodCredits: '100.00',
      priceMinor: '1500',
      currency: 'CNY',
    });
    await mutate(admin, '/admin/billing/plans', {
      code: 'advanced',
      name: '进阶套餐',
      enabled: true,
      periodCredits: '1000.00',
      priceMinor: '3000',
    });
    await user.get('/api/v1/admin/billing/orders').expect(403);
    await agent().get('/api/v1/billing/summary').expect(401);
  });
  it('匿名仅可查看上架套餐的当前配置，个人账务和订阅写入仍要求登录', async () => {
    await mutate(admin, '/admin/billing/plans', {
      code: 'unlisted',
      name: '未上架套餐',
      enabled: false,
      periodCredits: '50.00',
      priceMinor: '500',
    });
    const response = await agent().get('/api/v1/public/billing/plans').expect(200);
    expect(response.body).toHaveLength(2);
    expect(response.body.map((p: { code: string }) => p.code)).not.toContain('unlisted');
    expect(Object.keys(response.body[0]).sort()).toEqual([
      'benefits',
      'billingDays',
      'code',
      'currency',
      'enabled',
      'features',
      'id',
      'materialQuotaBytes',
      'name',
      'periodCredits',
      'priceMinor',
      'revision',
      'sale',
      'serverTime',
    ]);
    expect(response.body[0].benefits).toEqual(DEFAULT_PLAN_BENEFITS);
    expect(response.body[0].features).toEqual(DEFAULT_PLAN_FEATURES);
    for (const path of [
      '/billing/summary',
      '/billing/orders',
      '/billing/ledger',
      '/admin/billing/plans',
    ])
      await agent().get(`/api/v1${path}`).expect(401);
    await mutate(
      agent(),
      '/billing/orders',
      { ...selection(), idempotencyKey: 'anonymous_order', acceptBillingRules: true },
      401,
    );
  });
  it('订阅申请要求确认 30 天规则，只创建待确认订单，不发积分且不能伪造价格或用户', async () => {
    await mutate(
      user,
      '/billing/orders',
      { ...selection(), idempotencyKey: 'initial_order', acceptBillingRules: false },
      400,
    );
    await mutate(
      user,
      '/billing/orders',
      {
        ...selection(),
        idempotencyKey: 'initial_order',
        acceptBillingRules: true,
        amountMinor: '1',
        userId: otherId,
      },
      400,
    );
    const order = (
      await mutate(user, '/billing/orders', {
        ...selection(),
        idempotencyKey: 'initial_order',
        acceptBillingRules: true,
      })
    ).body;
    orderId = order.id;
    expect(order).toMatchObject({
      status: 'PENDING',
      amountMinor: '1500',
      periodCredits: '100.00',
      userId,
    });
    expect(await f.database.creditGrant.count()).toBe(0);
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('0.00');
  });
  it('同一用户相同幂等标识与同周期重复点击只创建一张订单，不同套餐冲突', async () => {
    for (const idempotencyKey of ['initial_order', 'repeat_another_key'])
      expect(
        (
          await mutate(user, '/billing/orders', {
            ...selection(),
            idempotencyKey,
            acceptBillingRules: true,
          })
        ).body.id,
      ).toBe(orderId);
    const advanced = (await user.get('/api/v1/billing/plans')).body.find(
      (p: { code: string }) => p.code === 'advanced',
    );
    await mutate(
      user,
      '/billing/orders',
      {
        planId: advanced.id,
        planRevision: advanced.revision,
        idempotencyKey: 'initial_order',
        acceptBillingRules: true,
      },
      409,
    );
    expect(await f.database.order.count()).toBe(1);
  });
  it('微信支付未启用时拒绝下单，伪造回调不能更改订单，个人数据不可跨用户读取或取消', async () => {
    await mutate(user, `/billing/orders/${orderId}/wechat`, {}, 409);
    await stranger
      .post('/api/v1/payments/wechat/notify')
      .send({ orderId, trade_state: 'SUCCESS', amount: { total: 1500 } })
      .expect(400);
    await mutate(stranger, `/billing/orders/${orderId}/cancel`, {}, 404);
    expect((await stranger.get('/api/v1/billing/orders')).body.total).toBe(0);
    expect((await stranger.get('/api/v1/billing/ledger')).body.total).toBe(0);
    expect((await f.database.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe(
      'PENDING',
    );
  });
  it('管理员登录后直接确认收款，仍复核订单金额，重复确认只有一份订阅/周期/积分/支付事件', async () => {
    await mutate(user, `/admin/billing/orders/${orderId}/confirm`, manual(), 403);
    await mutate(admin, `/admin/billing/orders/${orderId}/confirm`, manual('1'), 409);
    await mutate(admin, `/admin/billing/orders/${orderId}/confirm`, manual());
    await mutate(admin, `/admin/billing/orders/${orderId}/confirm`, manual());
    expect(await f.database.subscription.count()).toBe(1);
    expect(await f.database.subscriptionPeriod.count()).toBe(1);
    expect(await f.database.creditGrant.count()).toBe(1);
    expect(await f.database.paymentEvent.count()).toBe(1);
    expect(await f.database.creditLedger.count()).toBe(1);
    const s = (await user.get('/api/v1/billing/summary')).body;
    expect(s).toMatchObject({
      available: '100.00',
      held: '0.00',
      subscription: { periodCredits: '100.00', planName: '入门套餐' },
    });
    expect((await f.database.user.findUniqueOrThrow({ where: { id: userId } })).platformRole).toBe(
      'USER',
    );
  });
  it('保存套餐覆盖当前配置，已付周期保持原名称、价格与积分，旧报价不能下单', async () => {
    const plans = (
      await mutate(
        admin,
        `/admin/billing/plans/${planId}`,
        {
          name: '入门套餐新名称',
          enabled: true,
          periodCredits: '120.00',
          priceMinor: '1800',
          expectedRevision: 1,
        },
        200,
        'patch',
      )
    ).body;
    const current = plans.find((p: { id: string }) => p.id === planId);
    expect(current).toMatchObject({ revision: 2, periodCredits: '120.00', name: '入门套餐新名称' });
    expect(current).not.toHaveProperty('versions');
    const s = (await user.get('/api/v1/billing/summary')).body;
    expect(s.subscription).toMatchObject({
      periodCredits: '100.00',
      priceMinor: '1500',
      planName: '入门套餐',
    });
    await mutate(
      stranger,
      '/billing/orders',
      { ...selection(), idempotencyKey: 'old_version_order', acceptBillingRules: true },
      409,
    );
    const purchased = await f.database.order.findUniqueOrThrow({ where: { id: orderId } });
    await expect(
      f.database.subscriptionPeriod.update({
        where: { id: purchased.periodId! },
        data: { periodCredits: 20000n },
      }),
    ).rejects.toThrow('immutable subscription period terms');
    planRevision = current.revision;
    const publicPlan = (await agent().get('/api/v1/public/billing/plans')).body.find(
      (p: { id: string }) => p.id === planId,
    );
    expect(publicPlan).not.toHaveProperty('versions');
    expect(publicPlan).toMatchObject({ priceMinor: '1800', periodCredits: '120.00' });
    await mutate(
      admin,
      `/admin/billing/plans/${planId}`,
      {
        name: '入门套餐',
        enabled: true,
        periodCredits: '120.00',
        priceMinor: '1800',
        expectedRevision: 1,
      },
      409,
      'patch',
    );
  });
  it('下个月续订提前付费，本期积分不重置；下月额度不提前可用，不允许重复预购，升级付款前保持原权益', async () => {
    const renewed = (
      await mutate(user, '/billing/orders', {
        ...selection(),
        idempotencyKey: 'renew_next_month',
        acceptBillingRules: true,
      })
    ).body;
    await mutate(admin, `/admin/billing/orders/${renewed.id}/confirm`, manual('1800'));
    const s = (await user.get('/api/v1/billing/summary')).body;
    expect(s.available).toBe('100.00');
    expect(s.subscription.nextPeriod.periodCredits).toBe('120.00');
    await mutate(
      user,
      '/billing/orders',
      { ...selection(), idempotencyKey: 'extra_next_month', acceptBillingRules: true },
      409,
    );
    const advanced = (await user.get('/api/v1/billing/plans')).body.find(
      (p: { code: string }) => p.code === 'advanced',
    );
    const upgrade = await mutate(user, '/billing/orders', {
      planId: advanced.id,
      planRevision: advanced.revision,
      idempotencyKey: 'change_plan_now',
      acceptBillingRules: true,
    });
    expect(upgrade.body.kind).toBe('UPGRADE');
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('100.00');
    await mutate(user, `/billing/orders/${upgrade.body.id}/cancel`, {});
  });
  it('待确认申请可取消，下架阻止新申请；过期未付订单不能开通', async () => {
    const create = await tx((t) =>
      createOrder(t, otherId, selection(), 'cancel_then_disable', new Date()),
    );
    await mutate(stranger, `/billing/orders/${create.id}/cancel`, {});
    await mutate(stranger, `/billing/orders/${create.id}/cancel`, {});
    await mutate(admin, `/admin/billing/orders/${create.id}/confirm`, manual('1800'), 409);
    await mutate(
      admin,
      `/admin/billing/plans/${planId}`,
      {
        name: '入门套餐',
        enabled: false,
        periodCredits: '120.00',
        priceMinor: '1800',
        expectedRevision: 2,
      },
      200,
      'patch',
    );
    await mutate(
      stranger,
      '/billing/orders',
      { ...selection(), idempotencyKey: 'disabled_new_order', acceptBillingRules: true },
      409,
    );
    const past = new Date(Date.now() - 3600000);
    const disabled = await f.database.plan.findUniqueOrThrow({ where: { id: planId } });
    expect(disabled.revision).toBe(3);
    await mutate(
      admin,
      `/admin/billing/plans/${planId}`,
      {
        name: '入门套餐',
        enabled: true,
        periodCredits: '120.00',
        priceMinor: '1800',
        expectedRevision: disabled.revision,
      },
      200,
      'patch',
    );
    planRevision = 4;
    const expired = await tx((t) =>
      createOrder(t, otherId, selection(), 'past_expired_order', past),
    );
    await mutate(admin, `/admin/billing/orders/${expired.id}/confirm`, manual('1800'), 409);
    expect(await f.database.creditGrant.count({ where: { userId: otherId } })).toBe(0);
  });
  it('订单价格快照及支付事件不可改写，非法金额/角色外数据由数据库拒绝', async () => {
    await expect(
      f.database.order.update({ where: { id: orderId }, data: { amountMinor: 1n } }),
    ).rejects.toThrow('immutable');
    const event = await f.database.paymentEvent.findFirstOrThrow();
    await expect(f.database.paymentEvent.delete({ where: { id: event.id } })).rejects.toThrow(
      'immutable',
    );
    await expect(
      f.database.plan.update({ where: { id: planId }, data: { billingDays: 365 } }),
    ).rejects.toThrow();
    const summary = (await admin.get(`/api/v1/admin/billing/users/${userId}/summary`)).body;
    expect(summary.available).toBe('100.00');
    expect((await user.get(`/api/v1/billing/summary?userId=${otherId}`)).body.available).toBe(
      '100.00',
    );
  });

  async function account() {
    const id = randomUUID();
    await f.database.user.create({
      data: { id, username: `u_${id.replaceAll('-', '').slice(0, 25)}`, passwordHash: 'fixture' },
    });
    await f.database.creditAccount.create({ data: { userId: id } });
    return id;
  }
  async function grant(id: string, amount: bigint, start: Date, end: Date) {
    return f.database.creditGrant.create({
      data: {
        userId: id,
        source: 'TEST',
        sourceKey: randomUUID(),
        amount,
        remaining: amount,
        validFrom: start,
        expiresAt: end,
      },
    });
  }
  async function aiRequest(id: string, createdAt?: Date) {
    const model = await f.database.platformModel.upsert({
      where: { slug: 'billing-test' },
      update: {},
      create: { slug: 'billing-test', name: 'Billing Test', kind: 'text' },
    });
    return f.database.aiRequest.create({
      data: {
        userId: id,
        platformModelId: model.id,
        creditRates: {},
        idempotencyKey: randomUUID(),
        payloadHash: 'a'.repeat(64),
        createdAt,
      },
    });
  }
  it('本期用量只累计本人当前有效批次实际结算，发放、冻结、释放和其他用户不算消费', async () => {
    const id = await account();
    const now = new Date();
    const end = new Date(now.getTime() + 40 * 86400000);
    await grant(id, 10000n, new Date(now.getTime() - 1000), end);
    const req = await aiRequest(id);
    const engine = new Credits(f.database);
    const service = f.app.get(BillingService);
    await engine.reserve(id, req.id, 5000n);
    expect(await service.summary(id)).toMatchObject({
      available: '50.00',
      held: '50.00',
      periodUsed: '0.00',
    });
    await engine.settle(id, req.id, 3000n);
    expect(await service.summary(id)).toMatchObject({
      available: '70.00',
      held: '0.00',
      periodUsed: '30.00',
    });
    expect((await user.get('/api/v1/billing/summary')).body.periodUsed).toBe('0.00');
  });
  it('生成后并发结算不超支，无 HOLD/RELEASE 流水，同一实际消费只扣一次', async () => {
    const id = await account();
    const now = new Date();
    const g = await grant(
      id,
      10000n,
      new Date(now.getTime() - 1000),
      new Date(now.getTime() + 86400000),
    );
    const a = await aiRequest(id),
      b = await aiRequest(id);
    const credits = new Credits(f.database);
    const results = await Promise.allSettled([
      tx((client) => credits.charge(id, a.id, 7000n, client)),
      tx((client) => credits.charge(id, b.id, 7000n, client)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    const receipts = await f.database.creditReservation.findMany({ where: { userId: id } });
    expect(receipts.map((r) => r.settled).sort()).toEqual([3000n, 7000n]);
    const receipt = await f.database.creditReservation.findFirstOrThrow({ where: { userId: id } });
    expect(receipt).toMatchObject({
      billingMode: 'POSTPAID',
      amount: 7000n,
      status: 'SETTLED',
    });
    await Promise.all([
      tx((client) => credits.charge(id, receipt.requestId, 7000n, client)),
      tx((client) => credits.charge(id, receipt.requestId, 7000n, client)),
    ]);
    expect(await f.database.creditGrant.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({
      remaining: 0n,
      held: 0n,
    });
    const ledger = await f.database.creditLedger.findMany({ where: { userId: id } });
    expect(ledger).toHaveLength(2);
    expect(ledger.every((entry) => entry.kind === 'SETTLE' && entry.deltaHeld === 0n)).toBe(true);
    expect(ledger.reduce((sum, entry) => sum + entry.deltaRemaining, 0n)).toBe(-10000n);
    expect(await f.app.get(BillingService).summary(id)).toMatchObject({
      available: '0.00',
      held: '0.00',
      periodUsed: '100.00',
    });
    const alreadyRunning = await aiRequest(id);
    expect(
      await tx((client) => credits.charge(id, alreadyRunning.id, 7000n, client)),
    ).toMatchObject({
      amount: 7000n,
      settled: 0n,
      status: 'SETTLED',
    });
    expect(await f.database.creditLedger.count({ where: { requestId: alreadyRunning.id } })).toBe(
      0,
    );
    await expect(
      tx((client) => credits.charge(id, receipt.requestId, 7100n, client)),
    ).rejects.toThrow('重复结算金额不一致');
    await expect(
      tx((client) => credits.charge(otherId, receipt.requestId, 7000n, client)),
    ).rejects.toThrow('请求不存在');
  });
  it('剩一分而实际两分只扣一分，下月恢复额度且旧请求重试不追扣免收差额', async () => {
    const id = await account();
    const now = new Date();
    const nextMonth = periodEnd(now);
    const current = await grant(id, 100n, new Date(now.getTime() - 1000), nextMonth);
    const future = await grant(id, 10000n, nextMonth, periodEnd(nextMonth));
    const req = await aiRequest(id);
    const credits = new Credits(f.database);
    expect(await tx((client) => credits.charge(id, req.id, 200n, client))).toMatchObject({
      amount: 200n,
      settled: 100n,
      status: 'SETTLED',
    });
    expect(
      await f.database.creditGrant.findUniqueOrThrow({ where: { id: current.id } }),
    ).toMatchObject({ remaining: 0n, held: 0n });
    expect(await f.app.get(BillingService).summary(id)).toMatchObject({
      available: '0.00',
      held: '0.00',
      periodUsed: '1.00',
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    const later = new Date(nextMonth.getTime() + 1000);
    vi.setSystemTime(later);
    try {
      expect(await f.app.get(BillingService).summary(id)).toMatchObject({
        available: '100.00',
        held: '0.00',
      });
      expect(await tx((client) => credits.charge(id, req.id, 200n, client))).toMatchObject({
        amount: 200n,
        settled: 100n,
      });
      expect(
        await f.database.creditGrant.findUniqueOrThrow({ where: { id: future.id } }),
      ).toMatchObject({ remaining: 10000n });
      const next = await aiRequest(id, later);
      expect(await tx((client) => credits.charge(id, next.id, 200n, client))).toMatchObject({
        amount: 200n,
        settled: 200n,
      });
      expect(
        await f.database.creditGrant.findUniqueOrThrow({ where: { id: future.id } }),
      ).toMatchObject({ remaining: 9800n });
      expect(
        await f.database.creditLedger.count({ where: { requestId: req.id, kind: 'SETTLE' } }),
      ).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('生成后扣费跨批次分配且不动旧冻结，额度不足时扣完可用余额', async () => {
    const id = await account();
    const now = new Date();
    const start = new Date(now.getTime() - 1000);
    const first = await grant(id, 3000n, start, new Date(now.getTime() + 86400000));
    const second = await grant(id, 7000n, start, new Date(now.getTime() + 2 * 86400000));
    const credits = new Credits(f.database);
    const old = await aiRequest(id);
    await credits.reserve(id, old.id, 2000n);
    const actual = await aiRequest(id);
    await tx((client) => credits.charge(id, actual.id, 6000n, client));
    expect(
      await f.database.creditGrant.findUniqueOrThrow({ where: { id: first.id } }),
    ).toMatchObject({ remaining: 2000n, held: 2000n });
    expect(
      await f.database.creditGrant.findUniqueOrThrow({ where: { id: second.id } }),
    ).toMatchObject({ remaining: 2000n, held: 0n });
    const insufficient = await aiRequest(id);
    await tx((client) => credits.charge(id, insufficient.id, 2100n, client));
    expect(
      await f.database.creditReservation.findUnique({ where: { requestId: insufficient.id } }),
    ).toMatchObject({ amount: 2100n, settled: 2000n, status: 'SETTLED' });
    expect(
      await f.database.creditLedger.findMany({ where: { requestId: insufficient.id } }),
    ).toEqual([expect.objectContaining({ deltaRemaining: -2000n, deltaHeld: 0n })]);
    await credits.settle(id, old.id, 1000n);
    expect(await f.app.get(BillingService).summary(id)).toMatchObject({
      available: '10.00',
      held: '0.00',
      periodUsed: '90.00',
    });
  });
  it('零费率直接记零结算，不冻结最小积分；非法实际金额及无效凭据由服务和 SQL 拒绝', async () => {
    const id = await account();
    const req = await aiRequest(id);
    const credits = new Credits(f.database);
    await tx((client) => credits.charge(id, req.id, 0n, client));
    expect(
      await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: req.id } }),
    ).toMatchObject({ billingMode: 'POSTPAID', amount: 0n, settled: 0n, status: 'SETTLED' });
    expect(await f.database.creditLedger.count({ where: { requestId: req.id } })).toBe(0);
    for (const actual of [-100n, 922337203685477580800n])
      await expect(tx((client) => credits.charge(id, req.id, actual, client))).rejects.toThrow(
        '实际积分超出支持范围',
      );
    for (const data of [
      { billingMode: 'OTHER' },
      { status: 'HELD' as const },
      { amount: -100n },
      { settled: 100n },
      { resolvedAt: null },
    ])
      await expect(
        f.database.creditReservation.update({ where: { requestId: req.id }, data }),
      ).rejects.toThrow();
    const next = await aiRequest(id);
    await expect(
      f.database.creditReservation.create({ data: { userId: id, requestId: next.id, amount: 0n } }),
    ).rejects.toThrow();
  });
  it('生成后结算不复活过期额度、不提前用未来额度，也不扣请求提交后才生效的新周期', async () => {
    const id = await account();
    const now = new Date();
    await grant(id, 10000n, new Date(now.getTime() - 2000), new Date(now.getTime() - 1000));
    await grant(id, 10000n, new Date(now.getTime() + 1000), new Date(now.getTime() + 86400000));
    const req = await aiRequest(id);
    const credits = new Credits(f.database);
    await tx((client) => credits.charge(id, req.id, 100n, client));
    expect(
      await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: req.id } }),
    ).toMatchObject({ amount: 100n, settled: 0n, status: 'SETTLED' });
    expect(await f.database.creditLedger.count({ where: { requestId: req.id } })).toBe(0);
  });
  it('并发冻结不能超支，同请求重试不重复冻结，不同参数冲突且跨用户拒绝', async () => {
    const id = await account();
    const now = new Date('2028-01-15T00:00:00Z');
    await grant(id, 10000n, now, new Date('2028-01-31T16:00:00Z'));
    const a = await aiRequest(id);
    const b = await aiRequest(id);
    const engine = new Credits(f.database);
    const results = await Promise.allSettled([
      engine.reserve(id, a.id, 7000n, () => now),
      engine.reserve(id, b.id, 7000n, () => now),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const held = await f.database.creditReservation.findFirstOrThrow({ where: { userId: id } });
    await engine.reserve(id, held.requestId, 7000n, () => now);
    expect(await f.database.creditLedger.count({ where: { userId: id, kind: 'HOLD' } })).toBe(1);
    await expect(engine.reserve(id, held.requestId, 7100n, () => now)).rejects.toThrow('参数不同');
    await expect(engine.reserve(otherId, held.requestId, 7000n, () => now)).rejects.toThrow(
      '请求不存在',
    );
    expect((await f.database.creditGrant.findFirstOrThrow({ where: { userId: id } })).held).toBe(
      7000n,
    );
  });
  it('按到期先后跨批次分摊，实际消费与释放幂等，不能超过冻结预算', async () => {
    const id = await account();
    const now = new Date('2028-01-15T00:00:00Z');
    const first = await grant(id, 3000n, now, new Date('2028-01-20T00:00:00Z'));
    const second = await grant(id, 7000n, now, new Date('2028-01-31T16:00:00Z'));
    const req = await aiRequest(id);
    const engine = new Credits(f.database);
    await engine.reserve(id, req.id, 8000n, () => now);
    await expect(engine.settle(id, req.id, 8100n, () => now)).rejects.toThrow('超出冻结预算');
    await engine.settle(id, req.id, 4000n, () => now);
    await engine.settle(id, req.id, 4000n, () => now);
    expect(
      await f.database.creditGrant.findUniqueOrThrow({ where: { id: first.id } }),
    ).toMatchObject({ remaining: 0n, held: 0n });
    expect(
      await f.database.creditGrant.findUniqueOrThrow({ where: { id: second.id } }),
    ).toMatchObject({ remaining: 6000n, held: 0n });
    await expect(engine.settle(id, req.id, 4100n, () => now)).rejects.toThrow('重复结算金额不一致');
  });
  it('跨月未用完失效，未知超时仍冻结，核对结算后释放的旧积分立即作废', async () => {
    const id = await account();
    const now = new Date('2028-01-31T15:59:59Z');
    const boundary = new Date('2028-01-31T16:00:00Z');
    const g = await grant(id, 10000n, now, boundary);
    const req = await aiRequest(id);
    const engine = new Credits(f.database);
    await engine.reserve(id, req.id, 8000n, () => now);
    await engine.unknown(id, req.id);
    await maintainBilling(f.database, boundary);
    await maintainBilling(f.database, boundary);
    expect(await f.database.creditGrant.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({
      remaining: 8000n,
      held: 8000n,
    });
    const second = await aiRequest(id);
    await expect(engine.reserve(id, second.id, 100n, () => boundary)).rejects.toThrow('积分不足');
    expect(
      (await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: req.id } }))
        .status,
    ).toBe('RECONCILIATION');
    await engine.settle(id, req.id, 3000n, () => boundary);
    expect(await f.database.creditGrant.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({
      remaining: 0n,
      held: 0n,
    });
    const expired = await f.database.creditLedger.findMany({
      where: { userId: id, kind: 'EXPIRE' },
    });
    expect(expired.reduce((s, l) => s - l.deltaRemaining, 0n)).toBe(7000n);
  });
  it('确认无费用可释放全部冻结，未来积分不可提前使用', async () => {
    const id = await account();
    const now = new Date('2028-01-15T00:00:00Z');
    const req = await aiRequest(id);
    await grant(id, 10000n, new Date('2028-01-31T16:00:00Z'), new Date('2028-02-29T16:00:00Z'));
    const engine = new Credits(f.database);
    await expect(engine.reserve(id, req.id, 100n, () => now)).rejects.toThrow('积分不足');
    await grant(id, 10000n, now, new Date('2028-01-31T16:00:00Z'));
    await engine.reserve(id, req.id, 5000n, () => now);
    await engine.settle(id, req.id, 0n, () => now);
    await engine.settle(id, req.id, 0n, () => now);
    expect(
      (await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: req.id } }))
        .status,
    ).toBe('RELEASED');
  });
  it('30 天首期、预购下期、到期补跑：旧额度作废，新额度自动可用且不重复发放', async () => {
    const id = await account();
    const january = new Date('2028-01-15T02:00:00Z');
    const boundary = periodEnd(january);
    const order = await tx((t) => createOrder(t, id, selection(), 'calendar_january', january));
    expect(order.endsAt.toISOString()).toBe(boundary.toISOString());
    await tx((t) => confirmOrder(t, order.id, adminId, 'test', january));
    const next = await tx((t) => createOrder(t, id, selection(), 'calendar_february', january));
    await tx((t) => confirmOrder(t, next.id, adminId, 'test', january));
    await maintainBilling(f.database, boundary);
    await maintainBilling(f.database, boundary);
    const grants = await f.database.creditGrant.findMany({
      where: { userId: id },
      orderBy: { validFrom: 'asc' },
    });
    expect(grants).toHaveLength(2);
    expect(grants[0]?.remaining).toBe(0n);
    expect(grants[1]?.remaining).toBe(12000n);
    expect(grants[1]?.expiresAt?.toISOString()).toBe(periodEnd(boundary).toISOString());
    await maintainBilling(f.database, new Date('2028-03-31T16:00:00Z'));
    expect((await f.database.subscription.findFirstOrThrow({ where: { userId: id } })).status).toBe(
      'EXPIRED',
    );
    expect(await f.database.creditGrant.count({ where: { userId: id } })).toBe(2);
  });
  it('并发确认只发放一次，线下退款登记幂等且收回未用积分，消费/冻结后拒绝退款', async () => {
    const id = await account();
    const now = new Date('2028-04-15T00:00:00Z');
    const order = await tx((t) => createOrder(t, id, selection(), 'refund_test_order', now));
    await Promise.all([
      tx((t) => confirmOrder(t, order.id, adminId, 'test', now)),
      tx((t) => confirmOrder(t, order.id, adminId, 'test', now)),
    ]);
    expect(await f.database.creditGrant.count({ where: { userId: id } })).toBe(1);
    const req = await aiRequest(id);
    const engine = new Credits(f.database);
    await engine.reserve(id, req.id, 1000n, () => now);
    await expect(tx((t) => refundOrder(t, order.id, adminId, 'refund', now))).rejects.toThrow(
      '未使用且未冻结',
    );
    await engine.settle(id, req.id, 0n, () => now);
    await tx((t) => refundOrder(t, order.id, adminId, 'refund', now));
    await tx((t) => refundOrder(t, order.id, adminId, 'refund', now));
    expect(
      (await f.database.creditGrant.findFirstOrThrow({ where: { userId: id } })).remaining,
    ).toBe(0n);
    expect(await f.database.paymentEvent.count({ where: { orderId: order.id } })).toBe(2);
    expect((await f.database.subscription.findFirstOrThrow({ where: { userId: id } })).status).toBe(
      'CANCELED',
    );
    const used = await tx((t) => createOrder(t, id, selection(), 'used_refund_test', now));
    await tx((t) => confirmOrder(t, used.id, adminId, 'test', now));
    const usedReq = await aiRequest(id);
    await engine.reserve(id, usedReq.id, 1000n, () => now);
    await engine.settle(id, usedReq.id, 1000n, () => now);
    await expect(tx((t) => refundOrder(t, used.id, adminId, 'refund', now))).rejects.toThrow(
      '未使用且未冻结',
    );
  });
  it('管理员线下退款接口使用登录会话、生成补偿流水，重复登记不重复退款记账', async () => {
    const order = (
      await mutate(stranger, '/billing/orders', {
        ...selection(),
        idempotencyKey: 'http_refund_order',
        acceptBillingRules: true,
      })
    ).body;
    await mutate(admin, `/admin/billing/orders/${order.id}/confirm`, manual('1800'));
    await mutate(admin, `/admin/billing/orders/${order.id}/refund`, manual('1800'));
    await mutate(admin, `/admin/billing/orders/${order.id}/refund`, manual('1800'));
    expect((await stranger.get('/api/v1/billing/summary')).body).toMatchObject({
      available: '0.00',
      subscription: null,
    });
    expect(
      await f.database.creditLedger.count({ where: { userId: otherId, kind: 'ADJUST' } }),
    ).toBe(1);
  });
  it('清理任务停机也不能消费已过期积分，退款下月套餐不会清零本月余额', async () => {
    const id = await account();
    const before = new Date('2028-01-15T00:00:00Z');
    const after = periodEnd(before);
    await grant(id, 10000n, before, after);
    const req = await aiRequest(id);
    await expect(new Credits(f.database).reserve(id, req.id, 100n, () => after)).rejects.toThrow(
      '积分不足',
    );
    const subscribing = await account();
    const current = await tx((t) =>
      createOrder(t, subscribing, selection(), 'refund_current_period', before),
    );
    await tx((t) => confirmOrder(t, current.id, adminId, 'test', before));
    const next = await tx((t) =>
      createOrder(t, subscribing, selection(), 'refund_future_period', before),
    );
    await tx((t) => confirmOrder(t, next.id, adminId, 'test', before));
    await expect(tx((t) => refundOrder(t, current.id, adminId, 'refund', before))).rejects.toThrow(
      '后续',
    );
    await tx((t) => refundOrder(t, next.id, adminId, 'refund', before));
    expect(
      (
        await f.database.creditGrant.findFirstOrThrow({
          where: {
            userId: subscribing,
            periodId: (await f.database.order.findUniqueOrThrow({ where: { id: current.id } }))
              .periodId,
          },
        })
      ).remaining,
    ).toBe(12000n);
    expect(
      (
        await f.database.subscription.findFirstOrThrow({ where: { userId: subscribing } })
      ).paidThrough.toISOString(),
    ).toBe(after.toISOString());
    const repurchase = await tx((t) =>
      createOrder(t, subscribing, selection(), 'repurchase_refunded_future', before),
    );
    await tx((t) => confirmOrder(t, repurchase.id, adminId, 'repurchase', before));
    expect(
      await f.database.subscriptionPeriod.count({
        where: { userId: subscribing, startsAt: after, voidedAt: null },
      }),
    ).toBe(1);
    expect(
      await f.database.subscriptionPeriod.count({
        where: { userId: subscribing, startsAt: after },
      }),
    ).toBe(2);
  });
  it('不同用户不能关联订阅周期订单，数据库拒绝非法周期和订单状态', async () => {
    const paid = await f.database.order.findUniqueOrThrow({ where: { id: orderId } });
    const other = await tx((t) =>
      createOrder(t, otherId, selection(), 'cross_user_order', new Date()),
    );
    await expect(
      f.database.order.update({
        where: { id: other.id },
        data: { subscriptionId: paid.subscriptionId },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.order.update({ where: { id: other.id }, data: { status: 'SUCCESS' } }),
    ).rejects.toThrow();
    await expect(
      f.database.subscriptionPeriod.create({
        data: {
          userId,
          subscriptionId: paid.subscriptionId!,
          planId: paid.planId,
          planRevision: paid.planRevision,
          planName: paid.planName,
          periodCredits: paid.periodCredits,
          regularPriceMinor: paid.regularPriceMinor,
          entitlements: {},
          startsAt: new Date('2030-01-15T00:00:00Z'),
          endsAt: new Date('2030-02-15T00:00:00Z'),
        },
      }),
    ).rejects.toThrow();
    await tx(async (t) => {
      await lockAccount(t, otherId);
    });
  });
  it('流水与订单支持可选页长，遍历完整历史不遗漏、不重复、不越权，兼容原每页20条', async () => {
    const reader = agent();
    const readerId = (
      await mutate(reader, '/auth/register', {
        username: 'billing_pagination',
        password: fixturePassword,
      })
    ).body.user.id;
    const now = new Date();
    const batch = await grant(readerId, 53n, now, periodEnd(now));
    const ledgerRows = Array.from({ length: 53 }, () => ({
      id: randomUUID(),
      userId: readerId,
      grantId: batch.id,
      kind: 'GRANT' as const,
      deltaRemaining: 1n,
      deltaHeld: 0n,
      operationKey: randomUUID(),
      reason: '分页测试发放',
      createdAt: now,
    }));
    const terms = planTerms(await f.database.plan.findUniqueOrThrow({ where: { id: planId } }));
    const orderRows = Array.from({ length: 53 }, () => ({
      id: randomUUID(),
      userId: readerId,
      ...terms,
      entitlements: { schemaVersion: 1 },
      orderNo: randomUUID(),
      amountMinor: terms.regularPriceMinor,
      status: 'CANCELED',
      idempotencyKey: randomUUID(),
      startsAt: now,
      endsAt: periodEnd(now),
      expiresAt: new Date(now.getTime() + 30 * 60000),
      createdAt: now,
    }));
    await f.database.creditLedger.createMany({ data: ledgerRows });
    await f.database.order.createMany({ data: orderRows });

    for (const [endpoint, rows] of [
      ['ledger', ledgerRows],
      ['orders', orderRows],
    ] as const) {
      const path = `/api/v1/billing/${endpoint}`;
      const defaults = await reader.get(path).expect(200);
      expect(defaults.body).toMatchObject({ total: 53, page: 1, pageSize: 20 });
      expect(defaults.body.items).toHaveLength(20);
      const expectedIds: string[] = rows
        .map((row) => row.id)
        .sort()
        .reverse();
      for (const pageSize of [10, 20, 50]) {
        const ids: string[] = [];
        for (let page = 1; page <= Math.ceil(53 / pageSize); page++) {
          const response = await reader
            .get(`${path}?page=${page}&pageSize=${pageSize}`)
            .expect(200);
          expect(response.body).toMatchObject({ total: 53, page, pageSize });
          ids.push(...response.body.items.map((item: { id: string }) => item.id));
        }
        expect(ids).toEqual(expectedIds);
        expect((await reader.get(`${path}?page=7&pageSize=${pageSize}`)).body.items).toEqual([]);
      }
      const foreign = await stranger.get(`${path}?pageSize=50&userId=${readerId}`).expect(200);
      expect(foreign.body.items.some((item: { id: string }) => expectedIds.includes(item.id))).toBe(
        false,
      );
      for (const pageSize of ['0', '-1', '5', '11', '100', '10.5', 'invalid', ''])
        await reader.get(`${path}?pageSize=${pageSize}`).expect(400);
      await reader.get(`${path}?page=0&pageSize=10`).expect(400);
      await agent().get(`${path}?pageSize=10`).expect(401);
    }
    const adminOrders = await admin.get('/api/v1/admin/billing/orders').expect(200);
    expect(adminOrders.body.pageSize).toBe(20);
    expect(adminOrders.body.items).toHaveLength(20);
  });

  it('个人积分流水支持服务端 kind 枚举单选、多选筛选及非法参数拒绝', async () => {
    const filteredUser = agent();
    const filteredUserId = (
      await mutate(filteredUser, '/auth/register', {
        username: 'billing_kind_filter',
        password: fixturePassword,
      })
    ).body.user.id;
    const otherReader = agent();
    await mutate(otherReader, '/auth/register', {
      username: 'billing_kind_other',
      password: fixturePassword,
    });

    const baseTime = new Date();
    const batch = await grant(filteredUserId, 10000n, baseTime, periodEnd(baseTime));
    const t = (offsetSec: number) => new Date(baseTime.getTime() + offsetSec * 1000);
    const settleRows = Array.from({ length: 12 }, (_, idx) => ({
      id: randomUUID(),
      userId: filteredUserId,
      grantId: batch.id,
      kind: 'SETTLE' as const,
      deltaRemaining: -100n,
      deltaHeld: 0n,
      operationKey: randomUUID(),
      reason: `消费测试 ${idx + 1}`,
      createdAt: t(idx + 1),
    }));
    const grantRow = {
      id: randomUUID(),
      userId: filteredUserId,
      grantId: batch.id,
      kind: 'GRANT' as const,
      deltaRemaining: 500n,
      deltaHeld: 0n,
      operationKey: randomUUID(),
      reason: '发放测试',
      createdAt: t(20),
    };
    const adjustRow = {
      id: randomUUID(),
      userId: filteredUserId,
      grantId: batch.id,
      kind: 'ADJUST' as const,
      deltaRemaining: 100n,
      deltaHeld: 0n,
      operationKey: randomUUID(),
      reason: '补偿测试',
      createdAt: t(21),
    };
    const expireRow = {
      id: randomUUID(),
      userId: filteredUserId,
      grantId: batch.id,
      kind: 'EXPIRE' as const,
      deltaRemaining: -50n,
      deltaHeld: 0n,
      operationKey: randomUUID(),
      reason: '到期测试',
      createdAt: t(22),
    };
    await f.database.creditLedger.createMany({
      data: [...settleRows, grantRow, adjustRow, expireRow],
    });

    const all = await filteredUser.get('/api/v1/billing/ledger?page=1&pageSize=10').expect(200);
    expect(all.body.total).toBe(15);

    const settlePage1 = await filteredUser
      .get('/api/v1/billing/ledger?page=1&pageSize=10&kind=SETTLE')
      .expect(200);
    expect(settlePage1.body).toMatchObject({ total: 12, page: 1, pageSize: 10 });
    expect(settlePage1.body.items).toHaveLength(10);
    expect(settlePage1.body.items.every((item: { kind: string }) => item.kind === 'SETTLE')).toBe(
      true,
    );

    const settlePage2 = await filteredUser
      .get('/api/v1/billing/ledger?page=2&pageSize=10&kind=SETTLE')
      .expect(200);
    expect(settlePage2.body.items).toHaveLength(2);

    const grantOnly = await filteredUser
      .get('/api/v1/billing/ledger?page=1&pageSize=10&kind=GRANT')
      .expect(200);
    expect(grantOnly.body.total).toBe(1);
    expect(grantOnly.body.items[0].id).toBe(grantRow.id);

    const multi = await filteredUser
      .get('/api/v1/billing/ledger?page=1&pageSize=10&kind=ADJUST,EXPIRE,HOLD,RELEASE')
      .expect(200);
    expect(multi.body.total).toBe(2);
    expect(multi.body.items.map((item: { id: string }) => item.id)).toEqual([
      expireRow.id,
      adjustRow.id,
    ]);

    // 跨用户严格隔离：其他用户带相同筛选不会看到目标用户数据
    const foreign = await otherReader
      .get('/api/v1/billing/ledger?page=1&pageSize=10&kind=SETTLE')
      .expect(200);
    expect(foreign.body.total).toBe(0);

    for (const invalid of ['', 'INVALID', 'SETTLE,', 'SETTLE,BAD']) {
      await filteredUser
        .get(`/api/v1/billing/ledger?page=1&pageSize=10&kind=${encodeURIComponent(invalid)}`)
        .expect(400);
    }
  });
  it('套餐权益独立配置、按版本锁定，恢复默认后保留历史订单快照', async () => {
    const code = 'custom_benefits';
    const fields = {
      name: '自定义权益套餐',
      enabled: true,
      periodCredits: '6500.00',
      priceMinor: '19900',
    };
    const initialBenefits = ['酒店场景模板库', '专属使用指南'];
    const buyer = agent();
    await mutate(buyer, '/auth/register', {
      username: 'benefits_buyer',
      password: fixturePassword,
    });
    const adminPlan = (body: AdminPlanView[]) => body.find((plan) => plan.code === code)!;
    const created = await mutate(admin, '/admin/billing/plans', {
      ...fields,
      code,
      customBenefits: [' 酒店场景模板库 ', '专属使用指南'],
    });
    const original = adminPlan(created.body);
    expect(original).toMatchObject({
      revision: 1,
      benefits: initialBenefits,
      customBenefits: initialBenefits,
    });
    const path = `/admin/billing/plans/${original.id}`;
    const update = (data: object, status = 200) =>
      mutate(admin, path, { ...fields, ...data }, status, 'patch');
    await mutate(
      buyer,
      path,
      { ...fields, expectedRevision: 1, customBenefits: null },
      403,
      'patch',
    );
    for (const invalid of [
      [],
      [' '],
      ['Guide', ' guide '],
      ['跨行\n文本'],
      ['字'.repeat(61)],
      Array.from({ length: 9 }, (_, index) => `权益 ${index}`),
    ]) {
      await update({ expectedRevision: 1, customBenefits: invalid }, 400);
    }
    const readPlans = async (client: Agent, endpoint: string) =>
      ((await client.get(`/api/v1/${endpoint}/plans`).expect(200)).body as PlanView[]).find(
        (item) => item.code === code,
      )!;
    for (const catalog of [
      await readPlans(agent(), 'public/billing'),
      await readPlans(buyer, 'billing'),
    ]) {
      expect(catalog).not.toHaveProperty('versions');
      expect(catalog.benefits).toEqual(initialBenefits);
      expect(catalog).not.toHaveProperty('customBenefits');
      expect(catalog).not.toHaveProperty('entitlements');
    }
    const ordered = await mutate(buyer, '/billing/orders', {
      planId: original.id,
      planRevision: original.revision,
      idempotencyKey: 'before_benefits_edit',
      acceptBillingRules: true,
    });
    expect(
      adminPlan((await update({ expectedRevision: 1, customBenefits: initialBenefits })).body)
        .revision,
    ).toBe(1);

    const reordered = [...initialBenefits].reverse();
    const changed = adminPlan(
      (await update({ expectedRevision: 1, customBenefits: reordered })).body,
    );
    expect(changed).toMatchObject({
      revision: 2,
      priceMinor: fields.priceMinor,
      periodCredits: fields.periodCredits,
      benefits: reordered,
    });
    expect(changed.id).toBe(original.id);
    await update({ expectedRevision: 1, customBenefits: null }, 409);
    expect((await readPlans(agent(), 'public/billing')).benefits).toEqual(reordered);
    await mutate(
      buyer,
      '/billing/orders',
      {
        planId: original.id,
        planRevision: original.revision,
        idempotencyKey: 'stale_benefits_version',
        acceptBillingRules: true,
      },
      409,
    );
    const confirmed = await mutate(
      admin,
      `/admin/billing/orders/${ordered.body.id}/confirm`,
      manual(fields.priceMinor),
    );
    expect(confirmed.body).toMatchObject({ status: 'PAID', planId: original.id });
    const period = await f.database.subscriptionPeriod.findFirstOrThrow({
      where: { order: { id: ordered.body.id } },
    });
    expect(period.entitlements).toEqual({
      schemaVersion: 1,
      displayBenefits: initialBenefits,
    });

    const legacyEdit = adminPlan((await update({ expectedRevision: 2, priceMinor: '20900' })).body);
    expect(legacyEdit).toMatchObject({ revision: 3, benefits: reordered });
    const restored = adminPlan(
      (
        await update({
          expectedRevision: 3,
          priceMinor: '20900',
          customBenefits: null,
        })
      ).body,
    );
    expect(restored).toMatchObject({
      revision: 4,
      customBenefits: null,
      benefits: DEFAULT_PLAN_BENEFITS,
    });
    expect((await readPlans(agent(), 'public/billing')).benefits).toEqual(DEFAULT_PLAN_BENEFITS);
    expect(
      await f.database.auditLog.findMany({
        where: { targetId: original.id, action: 'billing.plan-update' },
      }),
    ).toContainEqual(
      expect.objectContaining({
        detail: expect.objectContaining({ previousBenefits: reordered, customBenefits: null }),
      }),
    );
  });
  it('管理员发布和提前结束正式套餐优惠，已确认的订单金额按原快照履约', async () => {
    const buyer = agent();
    await mutate(buyer, '/auth/register', {
      username: 'plan_sale_buyer',
      password: fixturePassword,
    });
    const now = Date.now();
    const sale = {
      priceMinor: '7900',
      startsAt: new Date(now - 60000).toISOString(),
      endsAt: new Date(now + 3600000).toISOString(),
      showCompareAtPrice: true,
    };
    const code = 'plan_sale';
    const fields = {
      name: '限时优惠套餐',
      enabled: true,
      periodCredits: '3000.00',
      priceMinor: '9900',
    };
    const post = (extras: object, status = 400) =>
      mutate(admin, '/admin/billing/plans', { code, ...fields, ...extras }, status);
    await post({ sale: { ...sale, priceMinor: '9900' } });
    await post({ sale: { ...sale, priceMinor: '0' } });
    await post({ sale: { ...sale, endsAt: sale.startsAt } });
    await post({ kind: 'GIFT_ONLY', enabled: false, priceMinor: '0', sale });
    const find = (list: PlanView[]) => list.find((plan) => plan.code === code)!;
    const plan = find((await post({ sale }, 201)).body);
    const original = plan;
    expect(original).toMatchObject({ sale, priceMinor: '9900', revision: 1 });
    const path = `/admin/billing/plans/${plan.id}`;
    const update = (data: object) => mutate(admin, path, { ...fields, ...data }, 200, 'patch');
    expect(find((await update({ expectedRevision: 1 })).body).revision).toBe(1);
    for (const [client, route] of [
      [agent(), 'public/billing'],
      [buyer, 'billing'],
    ] as const) {
      const response = await client.get(`/api/v1/${route}/plans`).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(find(response.body)).toMatchObject({
        serverTime: expect.any(Number),
        sale,
      });
    }
    const order = {
      planId: original.id,
      planRevision: original.revision,
      idempotencyKey: 'sale_checkout',
      acceptBillingRules: true,
    };
    await mutate(buyer, '/billing/orders', order, 409);
    await mutate(buyer, '/billing/orders', { ...order, expectedPriceMinor: '9900' }, 409);
    const locked = (
      await mutate(buyer, '/billing/orders', { ...order, expectedPriceMinor: '7900' })
    ).body;
    expect(locked).toMatchObject({ amountMinor: '7900', status: 'PENDING' });
    const stopped = find((await update({ expectedRevision: 1, sale: null })).body);
    expect(stopped).toMatchObject({ revision: 2, sale: null });
    expect(stopped.id).toBe(original.id);
    await mutate(
      buyer,
      '/billing/orders',
      { ...order, idempotencyKey: 'stale_sale_window', expectedPriceMinor: '7900' },
      409,
    );
    const retry = (await mutate(buyer, '/billing/orders', { ...order, expectedPriceMinor: '7900' }))
      .body;
    expect(retry).toMatchObject({ id: locked.id, amountMinor: '7900' });
    await mutate(admin, `/admin/billing/orders/${locked.id}/confirm`, manual('9900'), 409);
    await mutate(admin, `/admin/billing/orders/${locked.id}/confirm`, manual('7900'));
    expect(
      (await buyer.get('/api/v1/billing/summary').expect(200)).body.subscription,
    ).toMatchObject({
      priceMinor: '9900',
      orderAmountMinor: '7900',
    });
  });
  it('活动开始时立即切换价格，截止时按平时价下单，活动订单仍可按锁定金额付款', async () => {
    const buyer = agent();
    const userId = (
      await mutate(buyer, '/auth/register', {
        username: 'sale_boundary_buyer',
        password: fixturePassword,
      })
    ).body.user.id as string;
    const begins = new Date('2026-12-01T00:00:00Z');
    const ends = new Date('2026-12-01T00:10:00Z');
    const plan = await f.database.plan.create({
      data: {
        code: 'sale_boundary',
        name: '限时优惠边界套餐',
        enabled: true,
        priceMinor: 9900n,
        periodCredits: 300000n,
        salePriceMinor: 7900n,
        saleStartsAt: begins,
        saleEndsAt: ends,
        entitlements: {},
      },
    });
    const submit = (time: Date, price: string, key: string = randomUUID()) =>
      tx((t) =>
        createOrder(
          t,
          userId,
          { planId: plan.id, planRevision: plan.revision, expectedPriceMinor: price },
          key,
          time,
        ),
      );
    const before = new Date(begins.getTime() - 1);
    await expect(submit(before, '7900')).rejects.toThrow('套餐价格已变化');
    const regular = await submit(before, '9900');
    expect(regular.amountMinor).toBe(9900n);
    await f.database.order.update({ where: { id: regular.id }, data: { status: 'CANCELED' } });
    await expect(submit(begins, '9900')).rejects.toThrow('套餐价格已变化');
    const saleOrder = await submit(begins, '7900');
    expect(saleOrder.amountMinor).toBe(7900n);
    expect(saleOrder.expiresAt.getTime() - begins.getTime()).toBe(1800000);
    await expect(submit(ends, '7900')).rejects.toThrow('套餐价格已变化');
    expect((await submit(ends, '7900', saleOrder.idempotencyKey)).id).toBe(saleOrder.id);
    const paid = await tx((t) => confirmOrder(t, saleOrder.id, adminId, '核对活动订单到账', ends));
    expect(paid).toMatchObject({ status: 'PAID', amountMinor: 7900n });
    expect(await submit(ends, '9900')).toMatchObject({ kind: 'RENEW', amountMinor: 9900n });
  });
  it('批量与视频权益可独立编辑，订单和待生效续订按购买时的配置生效', async () => {
    const buyer = agent();
    await mutate(buyer, '/auth/register', { username: 'feature_buyer', password: fixturePassword });
    const fields = {
      code: 'plan_features',
      name: '功能权益套餐',
      enabled: true,
      periodCredits: '600.00',
      priceMinor: '1500',
    };
    const pick = (plans: AdminPlanView[]) => plans.find(({ code }) => code === fields.code)!;
    const originalFeatures = { batchRetouchLimit: 3, videoEnabled: false };
    const original = pick(
      (
        await mutate(admin, '/admin/billing/plans', {
          ...fields,
          features: originalFeatures,
          customBenefits: ['使用酒店模板'],
        })
      ).body,
    );
    expect(original.features).toEqual(originalFeatures);
    const path = '/admin/billing/plans/' + original.id;
    const { name, enabled, periodCredits, priceMinor } = fields;
    const patch = async (data: object, status = 200) =>
      mutate(admin, path, { name, enabled, periodCredits, priceMinor, ...data }, status, 'patch');
    for (const bad of [-1, 1.5, 31, '3']) {
      await patch(
        {
          expectedRevision: 1,
          features: { batchRetouchLimit: bad, videoEnabled: false },
        },
        400,
      );
    }
    await patch(
      { expectedRevision: 1, features: { ...originalFeatures, videoEnabled: 'false' } },
      400,
    );
    const buy = async (plan: PlanView) =>
      (
        await mutate(buyer, '/billing/orders', {
          planId: plan.id,
          planRevision: plan.revision,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        })
      ).body.id as string;
    const confirm = async (id: string) =>
      mutate(admin, `/admin/billing/orders/${id}/confirm`, manual());
    const pending = await buy(original);
    const offBatch = { batchRetouchLimit: 0, videoEnabled: true };
    const edited = pick((await patch({ expectedRevision: 1, features: offBatch })).body);
    expect(edited).toMatchObject({
      revision: 2,
      customBenefits: ['使用酒店模板'],
      features: offBatch,
    });
    const textChanged = pick(
      (await patch({ expectedRevision: 2, customBenefits: ['酒店场景模板'] })).body,
    );
    expect(textChanged).toMatchObject({ revision: 3, features: offBatch });
    expect(pick((await patch({ expectedRevision: 3, features: offBatch })).body).revision).toBe(3);
    const listed = (await agent().get('/api/v1/public/billing/plans').expect(200)).body;
    expect(pick(listed)).toMatchObject({ features: offBatch, benefits: ['酒店场景模板'] });

    await confirm(pending);
    await confirm(await buy(textChanged));
    const current = (await buyer.get('/api/v1/billing/summary').expect(200)).body.subscription;
    expect(current.features).toEqual(originalFeatures);
    expect(current.nextPeriod).toBeTruthy();
    const restored = pick(
      (await patch({ expectedRevision: 3, features: DEFAULT_PLAN_FEATURES })).body,
    );
    expect(restored).toMatchObject({ revision: 4, features: DEFAULT_PLAN_FEATURES });
    const future = await f.database.subscriptionPeriod.findFirstOrThrow({
      where: { subscriptionId: current.id, startsAt: new Date(current.nextPeriod.startsAt) },
    });
    expect(future.entitlements).toMatchObject({ features: offBatch });
  });

  it('套餐容量随锁定周期生效，购买、续订、升级和退款共用素材配额', async () => {
    const bytes = (gb: number) => String(gb * BYTES_PER_GIB);
    const gb = BigInt(BYTES_PER_GIB);
    const buyer = agent();
    const username = 'plan_quota_buyer';
    const { body: registered } = await mutate(buyer, '/auth/register', {
      username,
      password: fixturePassword,
    });
    const buyerId = registered.user.id as string;
    const materials = f.app.get(GenerationService).engine.materials;
    const fields = {
      name: '素材容量套餐',
      enabled: true,
      priceMinor: '9900',
      periodCredits: '3000',
    };
    const code = 'material_quota';
    const pick = (plans: AdminPlanView[], planCode = code) =>
      plans.find((p) => p.code === planCode)!;
    const readQuota = async () => (await buyer.get('/api/v1/materials/summary').expect(200)).body;
    const order = async (plan: PlanView) =>
      (
        await mutate(buyer, '/billing/orders', {
          planId: plan.id,
          planRevision: plan.revision,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        })
      ).body;
    const confirm = async (id: string, amount = fields.priceMinor) =>
      (await mutate(admin, `/admin/billing/orders/${id}/confirm`, manual(amount))).body;
    const fullUsage = async () =>
      (await admin.get(`/api/v1/admin/materials/usage?filter=full&search=${username}`).expect(200))
        .body;

    const created = pick(
      (
        await mutate(admin, '/admin/billing/plans', {
          ...fields,
          code,
          materialQuotaBytes: bytes(5),
        })
      ).body,
    );
    const path = `/admin/billing/plans/${created.id}`;
    for (const invalid of ['0', bytes(1.5), bytes(1025), 5 * BYTES_PER_GIB]) {
      await mutate(
        admin,
        path,
        { ...fields, expectedRevision: 1, materialQuotaBytes: invalid },
        400,
        'patch',
      );
    }
    await expect(
      f.database.plan.update({ where: { id: created.id }, data: { materialQuotaBytes: gb + 1n } }),
    ).rejects.toThrow();

    const pending = await order(created);
    await expect(
      f.database.order.update({ where: { id: pending.id }, data: { materialQuotaBytes: gb } }),
    ).rejects.toThrow('immutable');
    const changed = pick(
      (
        await mutate(
          admin,
          path,
          {
            ...fields,
            expectedRevision: 1,
            materialQuotaBytes: bytes(8),
          },
          200,
          'patch',
        )
      ).body,
    );
    expect(changed).toMatchObject({ revision: 2, materialQuotaBytes: bytes(8) });
    expect(changed.id).toBe(created.id);
    const publicPlans = (await agent().get('/api/v1/public/billing/plans').expect(200)).body;
    expect(pick(publicPlans).materialQuotaBytes).toBe(bytes(8));
    expect(await readQuota()).toMatchObject({
      quotaBytes: bytes(1),
      quotaSource: 'PLATFORM_DEFAULT',
    });
    await confirm(pending.id);
    expect(await readQuota()).toMatchObject({ quotaBytes: bytes(5), quotaSource: 'PLAN' });

    const personalQuota = async (quotaBytes: string | null) => {
      const { revision } = await readQuota();
      return (
        await mutate(admin, `/admin/materials/users/${buyerId}/quota`, { quotaBytes, revision })
      ).body;
    };
    expect(await personalQuota(bytes(2))).toMatchObject({
      quotaBytes: bytes(5),
      quotaSource: 'PLAN',
    });
    expect(await personalQuota(bytes(7))).toMatchObject({
      quotaBytes: bytes(7),
      quotaSource: 'PERSONAL',
    });
    expect(await personalQuota(null)).toMatchObject({ quotaBytes: bytes(5), quotaSource: 'PLAN' });

    const renewal = await confirm((await order(changed)).id);
    expect(await readQuota()).toMatchObject({ quotaBytes: bytes(5), quotaSource: 'PLAN' });
    const higher = pick(
      (
        await mutate(admin, '/admin/billing/plans', {
          ...fields,
          name: '高容量套餐',
          code: 'higher_quota',
          priceMinor: '19900',
          periodCredits: '6000',
          materialQuotaBytes: bytes(15),
        })
      ).body,
      'higher_quota',
    );
    const upgrade = await confirm((await order(higher)).id, '19900');
    expect(await readQuota()).toMatchObject({ quotaBytes: bytes(15), quotaSource: 'PLAN' });
    expect(await materials.summary(buyerId, new Date(renewal.startsAt))).toMatchObject({
      quotaBytes: bytes(15),
    });
    expect(await materials.summary(buyerId, new Date(upgrade.endsAt))).toMatchObject({
      quotaBytes: bytes(8),
    });
    expect(await materials.summary(buyerId, periodEnd(new Date(upgrade.endsAt)))).toMatchObject({
      quotaBytes: bytes(1),
      quotaSource: 'PLATFORM_DEFAULT',
    });

    await f.database.storageAccount.update({
      where: { userId: buyerId },
      data: { usedBytes: 3n * gb },
    });
    await tx((t) => materials.reserve(t, buyerId, 'quota-test:held', gb));
    expect((await fullUsage()).items).toHaveLength(0);
    await mutate(admin, `/admin/billing/orders/${renewal.id}/refund`, manual(fields.priceMinor));
    await mutate(admin, `/admin/billing/orders/${upgrade.id}/refund`, manual('19900'));
    expect(await readQuota()).toMatchObject({
      quotaBytes: bytes(1),
      usedBytes: bytes(3),
      availableBytes: '0',
    });
    expect((await fullUsage()).items).toEqual([
      expect.objectContaining({ userId: buyerId, quotaBytes: bytes(1) }),
    ]);
    await expect(
      tx((t) => materials.reserve(t, buyerId, 'quota-test:over', 1n)),
    ).rejects.toMatchObject({ status: 413 });
    await tx((t) => materials.resolve(t, 'quota-test:held', gb));
    expect(await readQuota()).toMatchObject({ usedBytes: bytes(4), reservedBytes: '0' });
  });
  it('请求守卫之后被撤销的管理员不能提交账务变更，事务内复核会话', async () => {
    const actor = await f.database.user.findUniqueOrThrow({ where: { id: adminId } });
    const session = await f.database.session.findFirstOrThrow({
      where: { userId: adminId, revokedAt: null },
    });
    await f.database.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    const snapshot = { identity: { user: actor, session } } as AuthRequest;
    await expect(
      f.app.get(BillingService).savePlan(snapshot, null, {
        code: 'revoked_plan',
        name: '撤销测试',
        enabled: true,
        periodCredits: '100.00',
        priceMinor: '1500',
      }),
    ).rejects.toThrow('会话已变化');
    expect(await f.database.plan.count({ where: { code: 'revoked_plan' } })).toBe(0);
  });
});
