import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { fixturePassword, testApplication } from '../support/application';
import { testWechat } from '../support/wechat';
import { testWechatLogin } from '../support/wechat-login';
import { encryptSecret } from '../../packages/security/src';
import { confirmOrder, createOrder } from '../../packages/billing/src/subscriptions';
import { settleDuePromotions } from '../../packages/promotion/src/ledger';
import { PaymentsService } from '../../apps/api/src/modules/payments/payments.service';
import type { PromotionRules } from '../../packages/contracts/src/promotion';

type Agent = ReturnType<typeof request.agent>;

describe('推广中心', () => {
  const wx = testWechat();
  const oauth = testWechatLogin();
  let f: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let adminId: string;
  let planId: string;
  let alice: { id: string; client: Agent };
  let bob: typeof alice;
  let chen: typeof alice;
  let ding: typeof alice;
  const agent = () => request.agent(f.app.getHttpServer());

  async function write(
    client: Agent,
    path: string,
    body: object = {},
    status = 201,
    method: 'post' | 'patch' = 'post',
  ) {
    const csrf = (await client.get('/api/v1/auth/csrf').expect(200)).body.csrfToken;
    return client[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }

  async function rules(patch: Partial<PromotionRules>) {
    const { revision, enabled, directBps, manualEnabled, holdHours } = (
      await admin.get('/api/v1/admin/promotion').expect(200)
    ).body as PromotionRules;
    return write(
      admin,
      '/admin/promotion',
      { revision, enabled, directBps, manualEnabled, holdHours, ...patch },
      200,
      'patch',
    );
  }

  async function register(username: string, client = agent()) {
    const { body } = await write(client, '/auth/register', { username, password: fixturePassword });
    return { id: body.user.id as string, client };
  }

  async function poster(client: Agent) {
    const { body } = await write(client, '/promotion/poster', {}, 200);
    return { path: new URL(body.url as string).pathname, png: body.png as string };
  }

  async function refer(client: Agent, path: string) {
    return client.get(path).expect(303).expect('Location', '/register');
  }

  async function manualOrder(buyer: Agent, idempotencyKey = randomUUID()) {
    const { body } = await write(buyer, '/billing/orders', {
      planId,
      planRevision: 1,
      idempotencyKey,
      acceptBillingRules: true,
    });
    return body.id as string;
  }

  const receive = { amountMinor: '10000', reason: '已核对线下实收款' };
  const balance = async (client: Agent) =>
    (await client.get('/api/v1/promotion').expect(200)).body.balance;

  beforeAll(async () => {
    f = await testApplication({
      wechatTransport: wx.transport,
      wechatLoginTransport: oauth.transport,
    });
    admin = agent();
    adminId = (
      await write(admin, '/auth/setup', { username: 'promo_admin', password: fixturePassword })
    ).body.user.id;
    await rules({
      enabled: true,
      directBps: 1000,
      manualEnabled: true,
      holdHours: 0,
    });
    planId = (
      await write(admin, '/admin/billing/plans', {
        code: 'promo_plan',
        name: '推广测试套餐',
        enabled: true,
        priceMinor: '10000',
        periodCredits: '100.00',
      })
    ).body[0].id;
  });
  afterAll(async () => {
    await f?.close();
  });

  it('海报可重复生成，首次有效来源无感绑定，每人只归因给直接邀请人', async () => {
    alice = await register('promoter_alice');
    const a = await poster(alice.client);
    expect((await poster(alice.client)).path).toBe(a.path);
    const png = await sharp(Buffer.from(a.png.split(',')[1]!, 'base64')).metadata();
    expect(png).toMatchObject({ width: 720, height: 980, format: 'png' });
    const bBrowser = agent();
    const captured = await refer(bBrowser, a.path);
    expect(captured.headers['set-cookie']?.[0]).toMatch(/hotel_promo=.*HttpOnly/);
    await refer(bBrowser, (await poster(admin)).path);
    bob = await register('promoter_bob', bBrowser);
    const cBrowser = agent();
    await refer(cBrowser, (await poster(bob.client)).path);
    chen = await register('promoter_chen', cBrowser);
    const dBrowser = agent();
    await refer(dBrowser, (await poster(chen.client)).path);
    ding = await register('promoter_ding', dBrowser);
    expect(
      await f.database.promotionReferral.findUnique({ where: { buyerId: bob.id } }),
    ).toMatchObject({ directId: alice.id, indirectId: null });
    expect(
      await f.database.promotionReferral.findUnique({ where: { buyerId: ding.id } }),
    ).toMatchObject({ directId: chen.id, indirectId: null });
    const summary = (await alice.client.get('/api/v1/promotion').expect(200)).body;
    expect(summary.direct).toEqual({ registered: 1, paid: 0 });
    expect(summary).not.toHaveProperty('indirect');
    await expect(
      f.database.promotionReferral.update({
        where: { buyerId: bob.id },
        data: { directId: adminId },
      }),
    ).rejects.toThrow();
    const existing = agent();
    await refer(existing, a.path);
    await write(
      existing,
      '/auth/login',
      { identifier: 'promoter_ding', password: fixturePassword },
      200,
    );
    expect(
      await f.database.promotionReferral.findUnique({ where: { buyerId: ding.id } }),
    ).toMatchObject({ directId: chen.id });
    const invalid = agent();
    await refer(invalid, '/api/v1/promotion/r/invalid');
    const organic = await register('promo_organic', invalid);
    expect(
      await f.database.promotionReferral.findUnique({ where: { buyerId: organic.id } }),
    ).toBeNull();
    await bBrowser.get('/api/v1/admin/promotion').expect(403);
  });

  it('后台只保存当前一级推广规则，并拒绝过期编辑', async () => {
    const current = (await admin.get('/api/v1/admin/promotion').expect(200)).body as PromotionRules;
    expect(current).not.toHaveProperty('indirectBps');
    await write(admin, '/admin/promotion', { ...current, indirectBps: 100 }, 400, 'patch');
    const saved = (await rules({ holdHours: 2 })).body;
    expect(saved).toEqual({ ...current, revision: current.revision + 1, holdHours: 2 });
    await write(admin, '/admin/promotion', { ...current, holdHours: 8 }, 409, 'patch');
    expect((await admin.get('/api/v1/admin/promotion').expect(200)).body).toEqual(saved);
    expect(await f.database.promotionRule.count()).toBe(1);
    await rules({ holdHours: 0 });
  });

  it('新订单只给直接邀请人发放下单时锁定的奖励，并按原账本冲正退款', async () => {
    const orderId = await manualOrder(ding.client);
    expect(await f.database.promotionReward.findMany({ where: { orderId } })).toMatchObject([
      { userId: chen.id, level: 1, rateBps: 1000 },
    ]);
    await rules({ directBps: 900, manualEnabled: false, holdHours: 24 });
    await write(admin, `/admin/billing/orders/${orderId}/confirm`, receive);
    await write(admin, `/admin/billing/orders/${orderId}/confirm`, receive);
    const orders = (await admin.get('/api/v1/admin/promotion/orders').expect(200)).body.items;
    expect(orders).toHaveLength(1);
    expect(orders[0]).not.toHaveProperty('ruleRevision');
    expect((await chen.client.get('/api/v1/promotion').expect(200)).body.pending).toBe('10.00');
    expect(await settleDuePromotions(f.database)).toBe(1);
    expect(await settleDuePromotions(f.database)).toBe(0);
    expect(await balance(alice.client)).toBe('0.00');
    expect(await balance(bob.client)).toBe('0.00');
    expect(await balance(chen.client)).toBe('10.00');
    const adjustment = {
      username: 'promoter_chen',
      amount: '7.00',
      reason: '测试推广扣减',
      requestId: 'a'.repeat(32),
    };
    expect((await write(admin, '/admin/promotion/adjust', adjustment, 200)).body.balance).toBe(
      '3.00',
    );
    expect((await write(admin, '/admin/promotion/adjust', adjustment, 200)).body.balance).toBe(
      '3.00',
    );
    await write(admin, `/admin/billing/orders/${orderId}/refund`, receive);
    await write(admin, `/admin/billing/orders/${orderId}/refund`, receive);
    expect(await balance(chen.client)).toBe('-7.00');
    expect(await balance(bob.client)).toBe('0.00');
    await rules({ manualEnabled: true, holdHours: 1 });
    const later = new Date(Date.now() + 366 * 86400000);
    const next = await f.database.$transaction((tx) =>
      createOrder(tx, ding.id, { planId, planRevision: 1 }, 'lifetime-order', later),
    );
    await f.database.$transaction((tx) =>
      confirmOrder(tx, next.id, adminId, receive.reason, later),
    );
    expect(await settleDuePromotions(f.database, later)).toBe(0);
    expect(await settleDuePromotions(f.database, new Date(later.getTime() + 3600000))).toBe(1);
    expect(await balance(chen.client)).toBe('2.00');
    expect(await balance(bob.client)).toBe('0.00');
    await rules({ holdHours: 0 });
    expect(
      await f.database.creditGrant.count({
        where: { userId: { in: [alice.id, bob.id, chen.id] } },
      }),
    ).toBe(0);
    const row = await f.database.promotionLedger.findFirstOrThrow({
      where: { orderId, userId: chen.id, kind: 'REFUND' },
    });
    expect(row.delta).toBe(-1000n);
    await expect(f.database.promotionLedger.delete({ where: { id: row.id } })).rejects.toThrow();
  });

  it('微信收款按现金实付计奖，发放前验签查单，部分及重复退款仅冲正对应差额', async () => {
    const saved = (
      await write(
        admin,
        '/admin/billing/payments/wechat',
        { revision: 1, enabled: false, configuration: wx.fields, credentials: wx.credentials },
        200,
        'patch',
      )
    ).body;
    await write(admin, '/admin/billing/payments/wechat/test', { revision: saved.revision }, 200);
    const current = (await admin.get('/api/v1/admin/billing/payments/wechat').expect(200)).body;
    await write(
      admin,
      '/admin/billing/payments/wechat',
      { revision: current.revision, enabled: true },
      200,
      'patch',
    );
    const orderId = await manualOrder(chen.client);
    await write(chen.client, `/billing/orders/${orderId}/wechat`);
    const payment = await f.database.wechatPayment.findUniqueOrThrow({ where: { orderId } });
    const actual = wx.paid(payment.outTradeNo, {
      amount: { total: 10000, payer_total: 8000, currency: 'CNY' },
    });
    const notify = wx.notification(actual);
    for (let i = 0; i < 2; i++)
      await agent()
        .post(`/api/v1/payments/wechat/notify/${payment.configurationId}`)
        .set(notify.headers)
        .set('Content-Type', 'application/json')
        .send(notify.body)
        .expect(204);
    expect(await settleDuePromotions(f.database)).toBe(0);
    await f.app.get(PaymentsService).engine.checkDuePromotions();
    expect(await settleDuePromotions(f.database)).toBe(1);
    expect(await balance(bob.client)).toBe('7.20');
    expect(await balance(alice.client)).toBe('0.00');
    wx.orders.set(payment.outTradeNo, { ...actual, trade_state: 'REFUND' });
    await f.app.get(PaymentsService).engine.refresh(payment.id);
    expect((await f.database.promotionOrder.findUnique({ where: { orderId } }))?.reviewReason).toBe(
      'WECHAT_REFUND',
    );
    wx.refunds.set('refund_promo', {
      refund_id: '83899282',
      out_refund_no: 'refund_promo',
      transaction_id: actual.transaction_id,
      out_trade_no: payment.outTradeNo,
      status: 'SUCCESS',
      amount: {
        total: 10000,
        refund: 5000,
        payer_total: 8000,
        payer_refund: 4000,
        currency: 'CNY',
      },
    });
    const payload = { refundNo: 'refund_promo', completeReview: true };
    wx.state.tamper = true;
    await write(admin, `/admin/promotion/orders/${orderId}/refund`, payload, 409);
    wx.state.tamper = false;
    await write(admin, `/admin/promotion/orders/${orderId}/refund`, payload, 200);
    await write(admin, `/admin/promotion/orders/${orderId}/refund`, payload, 200);
    expect(await balance(bob.client)).toBe('3.60');
    expect(await balance(alice.client)).toBe('0.00');
    expect(await f.database.promotionRefund.count({ where: { orderId } })).toBe(1);
    expect(await f.database.promotionOrder.findUnique({ where: { orderId } })).toMatchObject({
      reviewReason: null,
      refundedMinor: 4000n,
    });
  });

  it('微信授权后新建账号和邮箱验证码注册都保留来源，老账号微信关联不产生推广关系', async () => {
    const a = await poster(alice.client);
    await f.database.socialLoginSettings.update({
      where: { id: 'wechat' },
      data: {
        appId: oauth.fields.appId,
        enabled: true,
        testedAt: new Date(),
        encryptedSecret: encryptSecret(
          oauth.fields.appSecret,
          '1'.repeat(64),
          `social:wechat:${oauth.fields.appId}`,
        ),
      },
    });
    async function identify(browser: Agent, id: string) {
      await refer(browser, a.path);
      const qr = (await write(browser, '/auth/wechat/start')).body;
      await browser
        .get('/api/v1/auth/wechat/callback')
        .query({ state: qr.state, code: oauth.issue(id) })
        .expect(303)
        .expect('Location', '/login/wechat/link');
    }
    const wechat = agent();
    await identify(wechat, 'promoted_wechat');
    const { body } = await write(wechat, '/auth/wechat/register', {
      username: 'promo_wechat_new',
      password: fixturePassword,
    });
    expect(
      await f.database.promotionReferral.findUnique({ where: { buyerId: body.user.id } }),
    ).toMatchObject({ directId: alice.id });
    const original = await register('promo_wechat_existing');
    const link = agent();
    await identify(link, 'existing_wechat');
    await write(link, '/auth/wechat/link', {
      identifier: 'promo_wechat_existing',
      password: fixturePassword,
    });
    expect(
      await f.database.promotionReferral.findUnique({ where: { buyerId: original.id } }),
    ).toBeNull();
    const ownerEmail = 'promo-admin@example.test';
    await write(admin, '/admin/smtp', f.smtpConfig);
    const challenge = (await write(admin, '/admin/email/code', { email: ownerEmail }, 200)).body;
    await write(
      admin,
      '/auth/email/verify',
      { verificationToken: challenge.verificationToken, code: f.code(ownerEmail) },
      200,
    );
    await write(admin, '/admin/smtp', { ...f.smtpConfig, enabled: true });
    const mail = agent();
    await refer(mail, a.path);
    const email = 'promoted@example.test';
    const proof = (await write(mail, '/auth/register-code', { email }, 200)).body;
    const created = (
      await write(mail, '/auth/register', {
        username: 'promo_email_new',
        password: fixturePassword,
        email,
        verificationToken: proof.verificationToken,
        code: f.code(email),
      })
    ).body.user;
    expect(created.email).toBe(email);
    expect(
      await f.database.promotionReferral.findUnique({ where: { buyerId: created.id } }),
    ).toMatchObject({ directId: alice.id });
  });

  it('汇总接口返回公开规则、免海报分享链接及流水筛选，关闭活动与后台查账不生成新推广码', async () => {
    async function registerVerified(username: string, email: string) {
      const client = agent();
      const proof = (await write(client, '/auth/register-code', { email }, 200)).body;
      const res = await write(client, '/auth/register', {
        username,
        password: fixturePassword,
        email,
        verificationToken: proof.verificationToken,
        code: f.code(email),
      });
      return { id: res.body.user.id as string, client };
    }

    const fresh = await registerVerified('promo_summary_user', 'promo-summary@example.test');
    const summaryRes = await fresh.client.get('/api/v1/promotion').expect(200);
    expect(summaryRes.body.enabled).toBe(true);
    expect(summaryRes.body.rules).toEqual({
      directBps: 900,
      holdHours: 0,
    });
    expect(summaryRes.body.shareUrl).toMatch(/\/api\/v1\/promotion\/r\/[A-Za-z0-9_-]{43}$/);
    const generated = await write(fresh.client, '/promotion/poster', {}, 200);
    expect(generated.body.url).toBe(summaryRes.body.shareUrl);

    const chenSession = agent();
    await write(
      chenSession,
      '/auth/login',
      { identifier: 'promoter_chen', password: fixturePassword },
      200,
    );
    const allEntries = await chenSession.get('/api/v1/promotion').expect(200);
    const grantsOnly = await chenSession.get('/api/v1/promotion?kind=GRANT').expect(200);
    const adjustments = await chenSession.get('/api/v1/promotion?kind=REFUND,ADJUST').expect(200);
    expect(grantsOnly.body.total).toBeGreaterThan(0);
    expect(grantsOnly.body.entries.every((entry: { kind: string }) => entry.kind === 'GRANT')).toBe(
      true,
    );
    expect(adjustments.body.total).toBeGreaterThan(0);
    expect(
      adjustments.body.entries.every(
        (entry: { kind: string }) => entry.kind === 'REFUND' || entry.kind === 'ADJUST',
      ),
    ).toBe(true);
    expect(grantsOnly.body.total + adjustments.body.total).toBe(allEntries.body.total);
    await chenSession.get('/api/v1/promotion?kind=INVALID').expect(400);

    const untouched = await registerVerified(
      'promo_untouched_user',
      'promo-untouched@example.test',
    );
    const adminAccount = await admin
      .get('/api/v1/admin/promotion/account')
      .query({ username: 'promo_untouched_user' })
      .expect(200);
    expect(adminAccount.body.shareUrl).toBeNull();
    expect(
      await f.database.promotionCode.findUnique({ where: { userId: untouched.id } }),
    ).toBeNull();

    await rules({ enabled: false });
    const disabledSummary = await fresh.client.get('/api/v1/promotion').expect(200);
    expect(disabledSummary.body.enabled).toBe(false);
    expect(disabledSummary.body.shareUrl).toBeNull();
    await rules({ enabled: true });
  });
});
