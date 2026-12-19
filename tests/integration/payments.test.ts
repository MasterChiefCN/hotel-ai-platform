import { periodEnd } from '../../packages/contracts/src/subscription-policy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { testApplication, fixturePassword } from '../support/application';
import { testWechat, tradeBill } from '../support/wechat';
import { PaymentsService } from '../../apps/api/src/modules/payments/payments.service';
import { createOrder } from '../../packages/billing/src/subscriptions';
import type { AuthRequest } from '../../apps/api/src/modules/identity/security.service';
type Agent = ReturnType<typeof request.agent>;
describe('微信 Native 支付、配置、幂等开通及交易账单对账', () => {
  const wx = testWechat();
  let f: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let user: Agent;
  let stranger: Agent;
  let userId: string;
  let starterPlanId: string;
  let orderId: string;
  let configId: string;
  let payments: PaymentsService;
  const agent = () => request.agent(f.app.getHttpServer());
  async function mutate(
    client: Agent,
    path: string,
    data: object = {},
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
  const settings = async () =>
    (await admin.get('/api/v1/admin/billing/payments/wechat').expect(200)).body;
  const patch = async (data: object, status = 200) =>
    mutate(
      admin,
      '/admin/billing/payments/wechat',
      { revision: (await settings()).revision, ...data },
      status,
      'patch',
    );
  async function newUser() {
    const client = agent();
    const r = await mutate(client, '/auth/register', {
      username: `wx_${randomUUID().slice(0, 8)}`,
      password: fixturePassword,
    });
    return { client, id: r.body.user.id as string };
  }
  async function order(client: Agent) {
    return (
      await mutate(client, '/billing/orders', {
        planId: starterPlanId,
        planRevision: 1,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;
  }
  async function native(client: Agent, id: string) {
    return mutate(client, `/billing/orders/${id}/wechat`);
  }
  async function callback(value: unknown, status = 204, change?: Record<string, string>) {
    const n = wx.notification(value);
    return request(f.app.getHttpServer())
      .post(`/api/v1/payments/wechat/notify/${configId}`)
      .set(n.headers)
      .set(change ?? {})
      .set('Content-Type', 'application/json')
      .send(n.body)
      .expect(status);
  }
  beforeAll(async () => {
    f = await testApplication({ wechatTransport: wx.transport });
    payments = f.app.get(PaymentsService);
    admin = agent();
    user = agent();
    stranger = agent();
    await mutate(admin, '/auth/setup', { username: 'wechat_admin', password: fixturePassword });
    userId = (
      await mutate(user, '/auth/register', { username: 'wechat_user', password: fixturePassword })
    ).body.user.id;
    await mutate(stranger, '/auth/register', {
      username: 'wechat_other',
      password: fixturePassword,
    });
    const plans = (
      await mutate(admin, '/admin/billing/plans', {
        code: 'wechat_plan',
        name: '微信套餐',
        enabled: true,
        priceMinor: '1500',
        periodCredits: '100.00',
      })
    ).body;
    starterPlanId = plans[0].id;
    orderId = (await order(user)).id;
  });
  afterAll(async () => {
    vi.useRealTimers();
    await f?.close();
  });
  it('配置需管理员会话、CSRF 和版本，无需重复密码；未启用不能创建微信单，伪造通知不能发积分', async () => {
    await user.get('/api/v1/admin/billing/payments/wechat').expect(403);
    await agent().get('/api/v1/billing/payments').expect(401);
    await admin.patch('/api/v1/admin/billing/payments/wechat').send({ enabled: true }).expect(403);
    await mutate(user, `/billing/orders/${orderId}/wechat`, {}, 409);
    await request(f.app.getHttpServer())
      .post('/api/v1/payments/wechat/notify')
      .send({ trade_state: 'SUCCESS' })
      .expect(400);
    await patch({ enabled: true }, 400);
    await patch(
      {
        enabled: false,
        configuration: wx.fields,
        credentials: { ...wx.credentials, privateKey: 'not-a-key' },
      },
      400,
    );
    await patch(
      {
        enabled: false,
        configuration: {
          ...wx.fields,
          notifyUrl: 'http://127.0.0.1/api/v1/payments/wechat/notify',
        },
        credentials: wx.credentials,
      },
      400,
    );
    expect(await f.database.creditGrant.count()).toBe(0);
  });
  it('商户配置加密存储且不回显，先检查商户连接再启用；签名错误不能标记测试成功', async () => {
    const saved = (
      await patch({ enabled: false, configuration: wx.fields, credentials: wx.credentials })
    ).body;
    configId = saved.configuration.id;
    expect(JSON.stringify(saved)).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(saved)).not.toContain(wx.credentials.apiV3Key);
    const row = await f.database.wechatConfiguration.findUniqueOrThrow({ where: { id: configId } });
    expect(row.encryptedCredentials).not.toContain('PRIVATE KEY');
    await mutate(
      admin,
      '/admin/billing/payments/wechat',
      { revision: 1, enabled: false },
      409,
      'patch',
    );
    await patch({ enabled: true }, 400);
    wx.state.tamper = true;
    await mutate(
      admin,
      '/admin/billing/payments/wechat/test',
      { revision: saved.revision, ...{} },
      502,
    );
    wx.state.tamper = false;
    const tested = await mutate(
      admin,
      '/admin/billing/payments/wechat/test',
      { revision: (await settings()).revision, ...{} },
      200,
    );
    expect(tested.body.responseVerified).toBe(true);
    expect(wx.state.created).toBe(0);
    await patch({ enabled: true });
    await patch({ enabled: true, configuration: wx.fields, credentials: wx.credentials }, 400);
    expect((await user.get('/api/v1/billing/payments')).body.wechat).toMatchObject({
      enabled: true,
      mode: 'NATIVE',
    });
  });
  it('同一订单并发创建只有一次上游调用，二维码仅本人可见，微信单不能人工确认收款', async () => {
    let release!: () => void;
    wx.state.nativeHook = () =>
      new Promise<void>((r) => {
        release = r;
      });
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    const first = user
      .post(`/api/v1/billing/orders/${orderId}/wechat`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({})
      .then((r) => r);
    await vi.waitFor(() => expect(wx.state.created).toBe(1));
    const second = await native(user, orderId);
    expect(second.body.paymentStatus).toBe('CREATING');
    release();
    expect((await first).status).toBe(201);
    wx.state.nativeHook = undefined;
    const value = (await native(user, orderId)).body;
    expect(value.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(wx.state.created).toBe(1);
    await stranger.get(`/api/v1/billing/orders/${orderId}/wechat`).expect(404);
    await mutate(stranger, `/billing/orders/${orderId}/wechat`, {}, 404);
    await mutate(
      admin,
      `/admin/billing/orders/${orderId}/confirm`,
      { amountMinor: '1500', reason: '不能重复收取微信订单' },
      409,
    );
  });
  it('通知篡改、未知公钥、过期时间戳、金额及商户/AppID 不符均不能开通', async () => {
    const p = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId } });
    const paid = wx.paid(p.outTradeNo);
    await callback(paid, 400, { 'wechatpay-signature': 'WECHATPAY/SIGNTEST/invalid' });
    await callback(paid, 400, { 'wechatpay-serial': 'PUB_KEY_ID_UNKNOWN' });
    wx.state.oldTimestamp = true;
    await callback(paid, 400);
    wx.state.oldTimestamp = false;
    for (const value of [
      { ...paid, amount: { total: 1, currency: 'CNY' } },
      { ...paid, mchid: '9999999999' },
      { ...paid, appid: 'wx0000000000000000' },
      { ...paid, trade_type: 'JSAPI' },
      { ...paid, amount: undefined },
      { ...paid, amount: { total: 1500 } },
      { ...paid, trade_type: undefined },
    ])
      await callback(value, 400);
    expect(await f.database.creditGrant.count({ where: { userId } })).toBe(0);
    expect(await f.database.paymentEvent.count({ where: { orderId } })).toBe(0);
  });
  it('重复回调与主动查单并发只有一份支付事件、订阅周期和积分，原文含中文也验签成功', async () => {
    const p = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId } });
    const paid = wx.orders.get(p.outTradeNo)!;
    await Promise.all([
      callback({ ...paid, attach: '酒店订阅' }),
      callback(paid),
      mutate(user, `/billing/orders/${orderId}/wechat/query`, {}, 200),
    ]);
    expect(await f.database.paymentEvent.count({ where: { orderId, provider: 'WECHAT' } })).toBe(1);
    expect(await f.database.creditGrant.count({ where: { userId } })).toBe(1);
    expect(await f.database.creditLedger.count({ where: { userId, kind: 'GRANT' } })).toBe(1);
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('100.00');
    const result = (await user.get(`/api/v1/billing/orders/${orderId}/wechat`)).body;
    expect(result).toMatchObject({
      orderStatus: 'PAID',
      paymentStatus: 'SUCCESS',
      fulfillment: 'FULFILLED',
      qrDataUrl: null,
    });
    const event = await f.database.paymentEvent.findFirstOrThrow({ where: { orderId } });
    expect(JSON.stringify(event.payload)).not.toContain('payer');
    await callback(paid);
    expect(await f.database.creditGrant.count({ where: { userId } })).toBe(1);
  });
  it('活动提前结束后仍可按原订单的活动价创建微信二维码并开通', async () => {
    const buyer = await newUser();
    const fields = {
      name: '微信限时优惠套餐',
      enabled: true,
      priceMinor: '9900',
      periodCredits: '3000.00',
    };
    const now = Date.now();
    const plans = (
      await mutate(admin, '/admin/billing/plans', {
        ...fields,
        code: 'wechat_sale',
        sale: {
          priceMinor: '7900',
          startsAt: new Date(now - 60000).toISOString(),
          endsAt: new Date(now + 3600000).toISOString(),
          showCompareAtPrice: false,
        },
      })
    ).body as { id: string; code: string; revision: number }[];
    const plan = plans.find((item) => item.code === 'wechat_sale')!;
    const order = (
      await mutate(buyer.client, '/billing/orders', {
        planId: plan.id,
        planRevision: plan.revision,
        acceptBillingRules: true,
        expectedPriceMinor: '7900',
        idempotencyKey: randomUUID(),
      })
    ).body;
    await mutate(
      admin,
      `/admin/billing/plans/${plan.id}`,
      { ...fields, expectedRevision: 1, sale: null },
      200,
      'patch',
    );
    await native(buyer.client, order.id);
    const payment = await f.database.wechatPayment.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(wx.orders.get(payment.outTradeNo)).toMatchObject({ amount: { total: 7900 } });
    const paid = wx.paid(payment.outTradeNo);
    await callback({ ...paid, amount: { total: 9900, currency: 'CNY' } }, 400);
    await callback(paid);
    expect(await f.database.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      amountMinor: 7900n,
      status: 'PAID',
      paymentProvider: 'WECHAT',
    });
  });
  it('回调丢失时主动查单补开通；查询或下单网络失败保留原支付单，拒绝伪造成功应答', async () => {
    const u = await newUser();
    const o = await order(u.client);
    wx.state.networkError = true;
    expect((await native(u.client, o.id)).body.paymentStatus).toBe('UNKNOWN');
    wx.state.networkError = false;
    const payment = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o.id } });
    // 使用同一商户单号恢复创建，不产生第二张微信付款单。
    await native(u.client, o.id);
    expect(
      (await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o.id } })).outTradeNo,
    ).toBe(payment.outTradeNo);
    wx.paid(payment.outTradeNo);
    wx.state.tamper = true;
    expect(
      (await mutate(u.client, `/billing/orders/${o.id}/wechat/query`, {}, 200)).body.paymentStatus,
    ).toBe('UNKNOWN');
    expect(await f.database.creditGrant.count({ where: { userId: u.id } })).toBe(0);
    wx.state.tamper = false;
    await mutate(u.client, `/billing/orders/${o.id}/wechat/query`, {}, 200);
    expect((await u.client.get('/api/v1/billing/summary')).body.available).toBe('100.00');
  });
  it('取消前先查单和验签关单，支付与取消竞态不会把已到账单当未支付取消', async () => {
    const u = await newUser();
    const o = await order(u.client);
    await native(u.client, o.id);
    const originalPayment = await f.database.wechatPayment.findUniqueOrThrow({
      where: { orderId: o.id },
    });
    wx.orders.set(originalPayment.outTradeNo, {
      ...wx.orders.get(originalPayment.outTradeNo)!,
      amount: undefined,
      trade_type: undefined,
    });
    await mutate(u.client, `/billing/orders/${o.id}/cancel`);
    expect(wx.state.closed).toBe(1);
    expect((await f.database.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe(
      'CANCELED',
    );
    const o2 = await order(u.client);
    await native(u.client, o2.id);
    const p = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o2.id } });
    wx.paid(p.outTradeNo);
    await mutate(u.client, `/billing/orders/${o2.id}/cancel`, {}, 409);
    expect((await f.database.order.findUniqueOrThrow({ where: { id: o2.id } })).status).toBe(
      'PAID',
    );
    expect(await f.database.creditGrant.count({ where: { userId: u.id } })).toBe(1);
  });
  it('账号停用保留收款待核对，跨月延迟通知按成功开通时计算完整 30 天', async () => {
    const u = await newUser();
    const o = await order(u.client);
    await native(u.client, o.id);
    const p = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o.id } });
    await f.database.user.update({ where: { id: u.id }, data: { status: 'DISABLED' } });
    const paid = wx.paid(p.outTradeNo);
    await callback(paid);
    expect(await f.database.wechatPayment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject(
      { status: 'SUCCESS', fulfillment: 'REVIEW' },
    );
    expect(await f.database.paymentEvent.count({ where: { orderId: o.id } })).toBe(1);
    expect(await f.database.creditGrant.count({ where: { userId: u.id } })).toBe(0);
    const late = await newUser();
    const lateOrder = await order(late.client);
    await native(late.client, lateOrder.id);
    const lp = await f.database.wechatPayment.findUniqueOrThrow({
      where: { orderId: lateOrder.id },
    });
    const lpaid = wx.paid(lp.outTradeNo);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(lateOrder.endsAt));
    try {
      await callback(lpaid);
      expect(
        await f.database.wechatPayment.findUniqueOrThrow({ where: { id: lp.id } }),
      ).toMatchObject({ status: 'SUCCESS', fulfillment: 'FULFILLED' });
      const grant = await f.database.creditGrant.findFirstOrThrow({ where: { userId: late.id } });
      expect(grant.validFrom.toISOString()).toBe(new Date(lateOrder.endsAt).toISOString());
      expect(grant.expiresAt).toEqual(periodEnd(grant.validFrom));
    } finally {
      vi.useRealTimers();
    }
  });
  it('微信升级幂等保留旧余额并发放新额度，已付下期顺延', async () => {
    const u = await newUser();
    async function pay(o: { id: string }) {
      await native(u.client, o.id);
      const p = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o.id } });
      const result = wx.paid(p.outTradeNo);
      await callback(result);
      await callback(result);
      return p;
    }
    await pay(await order(u.client));
    const prepaid = await order(u.client);
    await pay(prepaid);
    const plans = (
      await mutate(admin, '/admin/billing/plans', {
        code: 'wx_upgrade',
        name: '微信高档',
        enabled: true,
        periodCredits: '1000.00',
        priceMinor: '3000',
      })
    ).body;
    const high = plans.find((p: { code: string }) => p.code === 'wx_upgrade');
    const upgrade = (
      await mutate(u.client, '/billing/orders', {
        planId: high.id,
        planRevision: high.revision,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;
    expect(upgrade.kind).toBe('UPGRADE');
    expect((await u.client.get('/api/v1/billing/summary')).body.available).toBe('100.00');
    await pay(upgrade);
    const summary = (await u.client.get('/api/v1/billing/summary')).body;
    expect(summary).toMatchObject({
      available: '1100.00',
      periodUsed: '0.00',
      subscription: {
        planName: '微信高档',
        nextPeriod: { planName: '微信套餐', periodCredits: '100.00' },
      },
    });
    expect(summary.subscription.nextPeriod.startsAt).toBe(summary.subscription.endsAt);
    const orders = (await u.client.get('/api/v1/billing/orders')).body.items;
    expect(orders.find((o: { id: string }) => o.id === prepaid.id).startsAt).toBe(
      summary.subscription.endsAt,
    );
    expect(await f.database.paymentEvent.count({ where: { orderId: upgrade.id } })).toBe(1);
    expect(await f.database.creditGrant.count({ where: { userId: u.id } })).toBe(3);
    await mutate(
      u.client,
      '/billing/orders',
      {
        planId: starterPlanId,
        planRevision: 1,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      },
      409,
    );
  });
  it('配置与到账快照及已完成对账记录不可改写，交易号不能跨订单复用', async () => {
    await expect(
      f.database.wechatConfiguration.update({
        where: { id: configId },
        data: { merchantId: '9999999999' },
      }),
    ).rejects.toThrow();
    const p = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId } });
    await expect(
      f.database.wechatPayment.update({
        where: { id: p.id },
        data: { outTradeNo: 'z'.repeat(32) },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.wechatPayment.update({ where: { id: p.id }, data: { status: 'NOTPAY' } }),
    ).rejects.toThrow();
    await expect(
      f.database.order.update({ where: { id: orderId }, data: { paymentProvider: 'MANUAL' } }),
    ).rejects.toThrow();
    const u = await newUser();
    const o = await order(u.client);
    await native(u.client, o.id);
    const other = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o.id } });
    const duplicate = wx.paid(other.outTradeNo, { transaction_id: p.transactionId! });
    await callback(duplicate, 409);
    expect(await f.database.creditGrant.count({ where: { userId: u.id } })).toBe(0);
  });
  it('下载并校验日账单，记录匹配、金额/交易号差异、单边账及退款，CSV 不直接发积分', async () => {
    const yesterday = new Date(Date.now() + 8 * 3600000 - 86400000).toISOString().slice(0, 10);
    const past = new Date(`${yesterday}T12:00:00+08:00`);
    const paidLocals: { id: string; outTradeNo: string; transactionId: string; orderId: string }[] =
      [];
    for (let i = 0; i < 5; i++) {
      const u = await newUser();
      const o = await f.database.$transaction(async (tx) => {
        const created = await createOrder(
          tx,
          u.id,
          { planId: starterPlanId, planRevision: 1 },
          randomUUID(),
          past,
        );
        await tx.order.update({ where: { id: created.id }, data: { paymentProvider: 'WECHAT' } });
        return created;
      });
      const p = await f.database.wechatPayment.create({
        data: {
          orderId: o.id,
          configurationId: configId,
          description: '历史测试订单',
          outTradeNo: randomUUID().replaceAll('-', ''),
        },
      });
      // 使用历史成功时间重放，确保月末场景也在当时的有效周期内开通。
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(past.getTime() + 1000));
      try {
        await payments.engine.apply(
          p.id,
          {
            ...wx.fields,
            mchid: wx.fields.merchantId,
            appid: wx.fields.appId,
            out_trade_no: p.outTradeNo,
            trade_type: 'NATIVE',
            trade_state: 'SUCCESS',
            transaction_id: `WX${p.outTradeNo}`,
            success_time: new Date().toISOString(),
            amount: { total: 1500, currency: 'CNY' },
          },
          'QUERY',
        );
      } finally {
        vi.useRealTimers();
      }
      paidLocals.push({
        id: p.id,
        outTradeNo: p.outTradeNo,
        transactionId: `WX${p.outTradeNo}`,
        orderId: o.id,
      });
    }
    wx.state.bill = tradeBill([
      { ...paidLocals[0]!, amount: '15.00' },
      { ...paidLocals[1]!, amount: '15.01' },
      { ...paidLocals[2]!, transactionId: 'WRONG_TRANSACTION', amount: '15.00' },
      { ...paidLocals[3]!, amount: '15.00', state: 'REFUND', refund: '15.00' },
      { outTradeNo: 'x'.repeat(32), transactionId: 'WX_EXTERNAL_ORDER', amount: '2.00' },
    ]);
    const grantsBefore = await f.database.creditGrant.count();
    const key = randomUUID();
    const created = (
      await mutate(admin, '/admin/billing/payments/wechat/reconciliations', {
        billDate: yesterday,
        configurationId: configId,
        idempotencyKey: key,
      })
    ).body;
    const duplicate = (
      await mutate(admin, '/admin/billing/payments/wechat/reconciliations', {
        billDate: yesterday,
        configurationId: configId,
        idempotencyKey: key,
      })
    ).body;
    expect(duplicate.id).toBe(created.id);
    await payments.reconciler.tick();
    const result = (
      await admin
        .get(`/api/v1/admin/billing/payments/wechat/reconciliations/${created.id}`)
        .expect(200)
    ).body;
    expect(result.status).toBe('COMPLETED');
    expect(result.totals).toMatchObject({
      matched: 1,
      differenceCount: 5,
      billRows: 5,
      localRows: 5,
    });
    expect(result.items.map((d: { kind: string }) => d.kind).sort()).toEqual(
      [
        'AMOUNT_MISMATCH',
        'TRANSACTION_MISMATCH',
        'REFUND_REVIEW',
        'WECHAT_ONLY',
        'LOCAL_ONLY',
      ].sort(),
    );
    expect(await f.database.creditGrant.count()).toBe(grantsBefore);
    expect(JSON.stringify(result)).not.toContain('用户标识');
    await expect(
      f.database.wechatReconciliation.update({
        where: { id: created.id },
        data: { fileHash: '0'.repeat(40) },
      }),
    ).rejects.toThrow();
  });
  it('账单摘要错误、下载域名不符、截断或旧格式拒绝；无账单与失败可区分，不改变余额', async () => {
    const yesterday = new Date(Date.now() + 8 * 3600000 - 86400000).toISOString().slice(0, 10);
    async function run() {
      const r = (
        await mutate(admin, '/admin/billing/payments/wechat/reconciliations', {
          billDate: yesterday,
          idempotencyKey: randomUUID(),
        })
      ).body;
      await payments.reconciler.tick();
      return f.database.wechatReconciliation.findUniqueOrThrow({ where: { id: r.id } });
    }
    wx.state.hashMismatch = true;
    expect(await run()).toMatchObject({ status: 'FAILED', errorCode: 'BILL_HASH_MISMATCH' });
    wx.state.hashMismatch = false;
    wx.state.downloadUrl = 'https://evil.example/v3/billdownload/file';
    expect(await run()).toMatchObject({ status: 'FAILED', errorCode: 'UNSAFE_BILL_URL' });
    wx.state.downloadUrl = 'https://api.mch.weixin.qq.com/v3/billdownload/file?token=fixture';
    const bill = wx.state.bill;
    wx.state.bill = 'invalid';
    expect(await run()).toMatchObject({ status: 'FAILED', errorCode: 'UNSUPPORTED_BILL_FORMAT' });
    wx.state.bill = bill;
    wx.state.noBill = true;
    expect(await run()).toMatchObject({ status: 'NO_BILL', errorCode: 'NO_STATEMENT_EXIST' });
    wx.state.noBill = false;
    await mutate(
      user,
      '/admin/billing/payments/wechat/reconciliations',
      { billDate: yesterday, idempotencyKey: randomUUID() },
      403,
    );
    await stranger.get('/api/v1/admin/billing/payments/wechat/reconciliations').expect(403);
  });
  it('到期订单由 Worker 查单并关单；待核对账号恢复后可由管理员查单开通且只发一次', async () => {
    const u = await newUser();
    const o = await order(u.client);
    await native(u.client, o.id);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(new Date(o.expiresAt).getTime() + 1000));
    try {
      await payments.engine.tick(100);
      expect(
        await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o.id } }),
      ).toMatchObject({ status: 'CLOSED' });
    } finally {
      vi.useRealTimers();
    }
    const disabled = await f.database.user.findFirstOrThrow({ where: { status: 'DISABLED' } });
    const review = await f.database.wechatPayment.findFirstOrThrow({
      where: { order: { userId: disabled.id }, fulfillment: 'REVIEW' },
    });
    await f.database.user.update({ where: { id: disabled.id }, data: { status: 'ACTIVE' } });
    const adminId = (await admin.get('/api/v1/auth/me').expect(200)).body.id as string;
    await f.fillRateLimit('payment-query', adminId, 300);
    await mutate(admin, `/billing/orders/${review.orderId}/wechat/query`, {}, 429);
    await mutate(admin, `/admin/billing/payments/wechat/orders/${review.orderId}/query`, {}, 200);
    await mutate(admin, `/admin/billing/payments/wechat/orders/${review.orderId}/query`, {}, 200);
    expect(await f.database.creditGrant.count({ where: { userId: disabled.id } })).toBe(1);
    expect(await f.database.paymentEvent.count({ where: { orderId: review.orderId } })).toBe(1);
  });
  it('商户公钥轮换后历史订单仍可用已保存的同商户新公钥验签，停用不丢失原订单到账', async () => {
    const u = await newUser();
    const o = await order(u.client);
    await native(u.client, o.id);
    const p = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId: o.id } });
    const rotated = testWechat();
    rotated.fields.verificationId = 'PUB_KEY_ID_ROTATED0000000000000000001';
    await patch({ enabled: false });
    await patch({
      enabled: false,
      configuration: rotated.fields,
      credentials: rotated.credentials,
    });
    expect(
      (await f.database.wechatPayment.findUniqueOrThrow({ where: { id: p.id } })).configurationId,
    ).toBe(configId);
    const notice = rotated.notification(wx.paid(p.outTradeNo));
    await request(f.app.getHttpServer())
      .post(`/api/v1/payments/wechat/notify/${configId}`)
      .set(notice.headers)
      .set('Content-Type', 'application/json')
      .send(notice.body)
      .expect(204);
    expect(await f.database.wechatPayment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject(
      { status: 'SUCCESS', fulfillment: 'FULFILLED' },
    );
    expect(await f.database.creditGrant.count({ where: { userId: u.id } })).toBe(1);
  });
  it('微信已退款状态不能被迟到的成功通知重新开通套餐', async () => {
    // 原配置仍可验证既有支付单；配置停用不阻止核对原订单。
    const u = await newUser();
    const o = await order(u.client);
    const p = await f.database.$transaction(async (tx) => {
      await tx.order.update({ where: { id: o.id }, data: { paymentProvider: 'WECHAT' } });
      return tx.wechatPayment.create({
        data: {
          orderId: o.id,
          configurationId: configId,
          description: '退款乱序测试',
          outTradeNo: randomUUID().replaceAll('-', ''),
        },
      });
    });
    wx.orders.set(p.outTradeNo, {
      mchid: wx.fields.merchantId,
      appid: wx.fields.appId,
      out_trade_no: p.outTradeNo,
      trade_type: 'NATIVE',
      trade_state: 'NOTPAY',
      amount: { total: 1500, currency: 'CNY' },
    });
    const success = wx.paid(p.outTradeNo);
    wx.orders.set(p.outTradeNo, { ...success, trade_state: 'REFUND' });
    await mutate(admin, `/admin/billing/payments/wechat/orders/${o.id}/query`, {}, 200);
    await callback(success);
    expect(await f.database.wechatPayment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject(
      { status: 'REFUND', fulfillment: 'REVIEW' },
    );
    await expect(
      f.database.wechatPayment.update({ where: { id: p.id }, data: { status: 'SUCCESS' } }),
    ).rejects.toThrow();
    expect(await f.database.creditGrant.count({ where: { userId: u.id } })).toBe(0);
    expect(await f.database.paymentEvent.count({ where: { orderId: o.id } })).toBe(1);
  });
  it('管理员在外部连接检查期间被吊销会话，网络返回后不得写入测试成功状态', async () => {
    // 使用原配置恢复以便模拟微信继续接受这一商户的凭据。
    await patch({ enabled: false, configuration: wx.fields, credentials: wx.credentials });
    const current = await settings();
    const actor = await f.database.user.findUniqueOrThrow({ where: { username: 'wechat_admin' } });
    const session = await f.database.session.findFirstOrThrow({
      where: { userId: actor.id, revokedAt: null },
    });
    let release!: () => void;
    let started = false;
    wx.state.queryHook = () =>
      new Promise<void>((resolve) => {
        started = true;
        release = resolve;
      });
    const pending = payments
      .test({ identity: { user: actor, session } } as AuthRequest, {
        revision: current.revision,
      })
      .then(
        () => null,
        (error) => error,
      );
    await vi.waitFor(() => expect(started).toBe(true));
    await f.database.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    release();
    expect(await pending).toMatchObject({ status: 403 });
    wx.state.queryHook = undefined;
    expect(
      await f.database.wechatSettings.findUniqueOrThrow({ where: { id: 'default' } }),
    ).toMatchObject({ revision: current.revision, testedAt: null });
  });
});
