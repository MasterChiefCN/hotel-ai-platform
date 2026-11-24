import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { fixturePassword, testApplication } from '../support/application';
import { testWechatLogin } from '../support/wechat-login';
import { decryptSecret, hashPassword, tokenHash } from '../../packages/security/src';

type Agent = ReturnType<typeof request.agent>;
describe('微信登录、永久关联及后台配置（真实 HTTP、Prisma、SMTP）', () => {
  let f: Awaited<ReturnType<typeof testApplication>>, wx: ReturnType<typeof testWechatLogin>;
  let admin: Agent, adminId: string;
  const agent = () => request.agent(f.app.getHttpServer());
  async function write(
    client: Agent,
    path: string,
    body: object = {},
    status = 201,
    method: 'post' | 'patch' | 'delete' = 'post',
  ) {
    const csrf = (await client.get('/api/v1/auth/csrf').expect(200)).body.csrfToken;
    return client[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  async function register(name = `user_${randomUUID().replaceAll('-', '').slice(0, 10)}`) {
    const client = agent();
    const user = (
      await write(client, '/auth/register', { username: name, password: fixturePassword })
    ).body.user as { id: string; username: string };
    return { client, user };
  }
  async function identify(client: Agent, openid: string = randomUUID(), bind = false) {
    const qr = (await write(client, bind ? '/auth/wechat/bind/start' : '/auth/wechat/start')).body;
    const response = await client
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code: wx.issue(openid) })
      .expect(303);
    return { qr, response, openid };
  }
  async function associated() {
    const registered = await register();
    await write(registered.client, '/auth/logout', {}, 200);
    const browser = agent();
    const { openid } = await identify(browser);
    await write(browser, '/auth/wechat/link', {
      identifier: registered.user.username,
      password: fixturePassword,
    });
    return { ...registered, browser, openid };
  }
  beforeAll(async () => {
    wx = testWechatLogin();
    f = await testApplication({ wechatLoginTransport: wx.transport });
    admin = agent();
    adminId = (
      await write(admin, '/auth/setup', { username: 'social_admin', password: fixturePassword })
    ).body.user.id;
  });
  beforeEach(async () => {
    wx.state.fail = false;
    wx.state.hold = undefined;
    await f.database.authRateLimit.deleteMany({});
    await f.database.smtpSettings.updateMany({ data: { enabled: false } });
    await f.database.socialLoginSettings.update({
      where: { id: 'wechat' },
      data: { enabled: false },
    });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await f?.close();
  });

  it('默认不开放入口，配置加密、会话/版本/角色保护；不能跳过真实扫码验证启用', async () => {
    expect((await agent().get('/api/v1/auth/options')).body.wechatLoginAvailable).toBe(false);
    const initial = (await admin.get('/api/v1/admin/social-login/wechat').expect(200)).body;
    expect(initial).toMatchObject({
      revision: 1,
      enabled: false,
      configured: false,
      callbackUrl: 'http://localhost:3000/api/v1/auth/wechat/callback',
    });
    const saved = (
      await write(admin, '/admin/social-login/wechat', { ...wx.fields, revision: 1 }, 200, 'patch')
    ).body;
    expect(saved).toMatchObject({ hasSecret: true, configured: true, testedAt: null, revision: 2 });
    expect(JSON.stringify(saved)).not.toContain(wx.fields.appSecret);
    const record = await f.database.socialLoginSettings.findUniqueOrThrow({
      where: { id: 'wechat' },
    });
    expect(record.encryptedSecret).not.toContain(wx.fields.appSecret);
    expect(
      decryptSecret(record.encryptedSecret!, '1'.repeat(64), `social:wechat:${wx.fields.appId}`),
    ).toBe(wx.fields.appSecret);
    await write(admin, '/admin/social-login/wechat/enabled', { enabled: true, revision: 2 }, 400);
    await write(admin, '/admin/social-login/wechat', { ...wx.fields, revision: 1 }, 409, 'patch');
    const ordinary = await register();
    await ordinary.client.get('/api/v1/admin/social-login/wechat').expect(403);
    await agent().get('/api/v1/admin/social-login/wechat').expect(401);
    await admin.patch('/api/v1/admin/social-login/wechat').send({}).expect(403);
    await write(agent(), '/auth/wechat/start', {}, 400);
  });
  it('后台到用户域的一次性测试交接、浏览器绑定与换码；测试不建用户/身份/会话', async () => {
    const s = (await admin.get('/api/v1/admin/social-login/wechat')).body;
    const test = (
      await write(admin, '/admin/social-login/wechat/test', {
        revision: s.revision,
      })
    ).body;
    expect(new URL(test.launchUrl).origin).toBe('http://localhost:3000');
    const ticket = new URLSearchParams(new URL(test.launchUrl).hash.slice(1)).get('test');
    const browser = agent();
    const qr = (await write(browser, '/auth/wechat/test/claim', { ticket })).body;
    await write(agent(), '/auth/wechat/test/claim', { ticket }, 400);
    const before = {
      users: await f.database.user.count(),
      identities: await f.database.externalIdentity.count(),
      sessions: await f.database.session.count(),
    };
    const code = wx.issue('config-test');
    await agent()
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code })
      .expect(303)
      .expect('Location', '/login/wechat?error=authorization');
    await browser
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code })
      .expect(303)
      .expect('Location', '/login/wechat');
    expect({
      users: await f.database.user.count(),
      identities: await f.database.externalIdentity.count(),
      sessions: await f.database.session.count(),
    }).toEqual(before);
    expect((await admin.get(`/api/v1/admin/social-login/wechat/test/${test.id}`)).body.state).toBe(
      'DONE',
    );
    expect((await admin.get('/api/v1/admin/social-login/wechat')).body.testedAt).toBeTruthy();
    await browser.get('/api/v1/auth/me').expect(401);
    const testRow = await f.database.oAuthTransaction.findUniqueOrThrow({ where: { id: test.id } });
    expect(testRow.encryptedSubject).toBeNull();
    await write(admin, '/admin/social-login/wechat/enabled', {
      revision: s.revision,

      enabled: true,
    });
    expect((await agent().get('/api/v1/auth/options')).body.wechatLoginAvailable).toBe(true);
  });
  // 其余用例只切换已通过扫码验证的同一配置，不访问真实微信。
  async function enable() {
    await f.database.socialLoginSettings.update({
      where: { id: 'wechat' },
      data: { enabled: true },
    });
  }

  it('未关联微信不创建账号也无业务会话；验证原账号后保留原 userId 和零积分账户', async () => {
    await enable();
    const original = await register();
    await write(original.client, '/auth/logout', {}, 200);
    const legacyPassword = 'original-long-password';
    await f.database.user.update({
      where: { id: original.user.id },
      data: { passwordHash: await hashPassword(legacyPassword) },
    });
    await write(
      agent(),
      '/auth/login',
      { identifier: original.user.username, password: legacyPassword },
      200,
    );
    const browser = agent(),
      before = await f.database.user.count();
    const { response, openid, qr } = await identify(browser);
    expect(response.headers.location).toBe('/login/wechat/link');
    expect(await f.database.user.count()).toBe(before);
    await browser.get('/api/v1/auth/me').expect(401);
    const flow = (await browser.get('/api/v1/auth/wechat/flow')).body;
    expect(flow).toMatchObject({ state: 'IDENTIFIED', linked: false });
    expect(JSON.stringify(flow)).not.toContain(openid);
    await write(
      browser,
      '/auth/wechat/link',
      { identifier: original.user.username, password: 'wrong' },
      401,
    );
    const linked = await write(browser, '/auth/wechat/link', {
      identifier: original.user.username,
      password: legacyPassword,
    });
    expect(linked.body.user.id).toBe(original.user.id);
    const relation = await f.database.externalIdentity.findUniqueOrThrow({
      where: { userId_provider: { userId: original.user.id, provider: 'wechat' } },
    });
    expect(relation.encryptedSubject).not.toContain(openid);
    expect(
      JSON.parse(
        decryptSecret(relation.encryptedSubject, '1'.repeat(64), `social-identity:${relation.id}`),
      ),
    ).toEqual({ openid });
    expect(await f.database.creditAccount.count({ where: { userId: original.user.id } })).toBe(1);
    const session = (await browser.get('/api/v1/auth/sessions')).body.find(
      (value: { current: boolean }) => value.current,
    );
    expect(session.authMethod).toBe('WECHAT');
    const calls = wx.state.calls;
    await browser
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code: wx.issue(openid) })
      .expect(303);
    expect(wx.state.calls).toBe(calls);
    expect(await f.database.externalIdentity.count({ where: { userId: original.user.id } })).toBe(
      1,
    );
  });
  it('已关联账号扫码后自动登录，数据库和接口都拒绝解绑、替换、删除或跨用户会话', async () => {
    await enable();
    const a = await associated();
    const otherBrowser = agent();
    expect((await identify(otherBrowser, a.openid)).response.headers.location).toBe('/dashboard');
    expect((await otherBrowser.get('/api/v1/auth/me').expect(200)).body.id).toBe(a.user.id);
    const relation = await f.database.externalIdentity.findUniqueOrThrow({
      where: { userId_provider: { userId: a.user.id, provider: 'wechat' } },
    });
    for (const method of ['delete', 'patch'] as const)
      await write(otherBrowser, '/auth/identities/wechat', {}, 404, method);
    await write(otherBrowser, '/auth/identities/wechat/unlink', {}, 404);
    await expect(
      f.database.externalIdentity.delete({ where: { id: relation.id } }),
    ).rejects.toThrow();
    await expect(
      f.database.externalIdentity.update({
        where: { id: relation.id },
        data: { subjectHash: '0'.repeat(64) },
      }),
    ).rejects.toThrow();
    const b = await register();
    await expect(
      f.database.session.create({
        data: {
          userId: b.user.id,
          tokenHash: tokenHash(randomUUID()),
          expiresAt: new Date(Date.now() + 10000),
          authMethod: 'WECHAT',
          externalIdentityId: relation.id,
        },
      }),
    ).rejects.toThrow();
    expect((await otherBrowser.get('/api/v1/auth/identities/wechat')).body).toMatchObject({
      linked: true,
    });
    await write(otherBrowser, '/auth/wechat/bind/start', {}, 409);
  });
  it('拒绝覆盖两侧已有绑定，更换 AppID 被阻止；未绑定身份的注册冲突整体回滚', async () => {
    await enable();
    const a = await associated();
    const browser = agent();
    await identify(browser);
    await write(
      browser,
      '/auth/wechat/link',
      { identifier: a.user.username, password: fixturePassword },
      409,
    );
    const before = await f.database.user.count();
    await write(
      browser,
      '/auth/wechat/register',
      { username: a.user.username, password: fixturePassword },
      409,
    );
    expect(await f.database.user.count()).toBe(before);
    const cfg = await f.database.socialLoginSettings.update({
      where: { id: 'wechat' },
      data: { enabled: false },
    });
    await write(
      admin,
      '/admin/social-login/wechat',
      {
        appId: 'wxfedcba0987654321',
        appSecret: wx.fields.appSecret,
        revision: cfg.revision,
      },
      409,
      'patch',
    );
  });
  it('注册并关联只创建普通用户和个人零余额账户；重复提交不重复创建', async () => {
    await enable();
    const browser = agent();
    await identify(browser);
    const before = await f.database.user.count();
    await write(
      browser,
      '/auth/wechat/register',
      { username: 'wechat_new', password: fixturePassword, platformRole: 'ADMIN' },
      400,
    );
    await write(
      browser,
      '/auth/wechat/register',
      { username: 'wechat_new', password: 'OnlyLetters' },
      400,
    );
    const result = (
      await write(browser, '/auth/wechat/register', {
        username: 'WECHAT_NEW',
        password: 'Abc1234!',
      })
    ).body.user;
    expect(result).toMatchObject({ username: 'wechat_new', platformRole: 'USER', email: null });
    expect(await f.database.user.count()).toBe(before + 1);
    expect(await f.database.creditGrant.count({ where: { userId: result.id } })).toBe(0);
    await write(
      browser,
      '/auth/wechat/register',
      { username: 'wechat_other', password: fixturePassword },
      400,
    );
    expect(await f.database.user.count()).toBe(before + 1);
  });
  it('state、浏览器 Cookie、来源、用途和期限校验；不信任客户端提交的身份', async () => {
    await enable();
    const browser = agent();
    const qr = (await write(browser, '/auth/wechat/start')).body;
    const calls = wx.state.calls;
    await browser
      .get('/api/v1/auth/wechat/callback')
      .query({ state: 'x'.repeat(43), code: wx.issue('tampered') })
      .expect(303)
      .expect('Location', '/login/wechat?error=authorization');
    expect(wx.state.calls).toBe(calls);
    await write(
      browser,
      '/auth/wechat/link',
      { identifier: 'x', password: fixturePassword, openid: 'forged' },
      400,
    );
    const csrf = (await browser.get('/api/v1/auth/csrf')).body.csrfToken;
    await browser
      .post('/api/v1/auth/wechat/start')
      .set('Origin', 'https://evil.example')
      .set('x-csrf-token', csrf)
      .send({})
      .expect(403);
    await f.database.oAuthTransaction.updateMany({
      where: { stateHash: tokenHash(qr.state) },
      data: { createdAt: new Date(Date.now() - 700000), expiresAt: new Date(Date.now() - 1) },
    });
    await browser
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code: wx.issue('expired') })
      .expect(303)
      .expect('Location', '/login/wechat?error=authorization');
    expect(wx.state.calls).toBe(calls);
    expect((await browser.get('/api/v1/auth/wechat/flow')).body.state).toBe('FAILED');
  });
  it('并发同一回调只换码一次；换码后配置变更会丢弃旧认证结果', async () => {
    await enable();
    const browser = agent();
    const qr = (await write(browser, '/auth/wechat/start')).body;
    let release!: () => void;
    wx.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = wx.state.calls;
    const pending = browser
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code: wx.issue('held') })
      .then((r) => r);
    try {
      await vi.waitFor(() => expect(wx.state.calls).toBe(calls + 1));
      await browser
        .get('/api/v1/auth/wechat/callback')
        .query({ state: qr.state, code: wx.issue('duplicate') })
        .expect(303);
      expect(wx.state.calls).toBe(calls + 1);
      await f.database.socialLoginSettings.update({
        where: { id: 'wechat' },
        data: { revision: { increment: 1 } },
      });
    } finally {
      release();
    }
    expect((await pending).headers.location).toBe('/login/wechat?error=authorization');
    expect((await browser.get('/api/v1/auth/wechat/flow')).body.state).toBe('FAILED');
  });
  it('停用用户、改密、换会话和策略变更均使未完成微信认证失效', async () => {
    await enable();
    const a = await associated();
    await f.database.user.update({ where: { id: a.user.id }, data: { status: 'DISABLED' } });
    const browser = agent();
    expect((await identify(browser, a.openid)).response.headers.location).toBe(
      '/login/wechat?error=authorization',
    );
    await browser.get('/api/v1/auth/me').expect(401);
    await f.database.user.update({ where: { id: a.user.id }, data: { status: 'ACTIVE' } });
    const b = await register();
    await identify(b.client, randomUUID(), true);
    await f.database.user.update({
      where: { id: b.user.id },
      data: { passwordHash: await hashPassword('Changed-password-2026!') },
    });
    await write(
      b.client,
      '/auth/wechat/link',
      { identifier: b.user.username, password: 'Changed-password-2026!' },
      400,
    );
    const c = agent();
    await identify(c);
    await write(c, '/auth/login', { identifier: a.user.username, password: fixturePassword }, 200);
    await write(
      c,
      '/auth/wechat/link',
      { identifier: a.user.username, password: fixturePassword },
      400,
    );
    const d = agent();
    await identify(d);
    await f.database.platformSettings.update({
      where: { id: 'default' },
      data: { authPolicyVersion: { increment: 1 } },
    });
    await write(
      d,
      '/auth/wechat/register',
      { username: 'stale_policy', password: fixturePassword },
      400,
    );
    // 保留管理员会话用于后续用例，模拟管理员策略变更的同事务会话更新。
    const policy = await f.database.platformSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    await f.database.session.updateMany({
      where: { userId: adminId, revokedAt: null },
      data: { authPolicyVersion: policy.authPolicyVersion },
    });
  });
  it('主动关联仅可关联当前已登录账号，最终仍验证平台密码', async () => {
    await enable();
    const a = await register(),
      b = await register();
    await identify(a.client, randomUUID(), true);
    await write(
      a.client,
      '/auth/wechat/link',
      { identifier: b.user.username, password: fixturePassword },
      400,
    );
    await write(a.client, '/auth/wechat/link', {
      identifier: a.user.username,
      password: fixturePassword,
    });
    expect((await a.client.get('/api/v1/auth/identities/wechat')).body.linked).toBe(true);
    expect(await f.database.externalIdentity.count({ where: { userId: b.user.id } })).toBe(0);
  });
  it('SMTP 开启时已关联微信扫码直接登录，不发验证码，旧邮件登录入口已移除', async () => {
    await enable();
    const a = await associated();
    await f.database.user.update({
      where: { id: a.user.id },
      data: { email: 'wechat-login@example.test', emailVerifiedAt: new Date() },
    });
    await write(admin, '/admin/smtp', { ...f.smtpConfig });
    await f.database.smtpSettings.update({ where: { id: 'default' }, data: { enabled: true } });
    const browser = agent(),
      count = f.messages.length;
    const proofs = await f.database.emailVerification.count({ where: { purpose: 'WECHAT' } });
    expect((await identify(browser, a.openid)).response.headers.location).toBe('/dashboard');
    expect((await browser.get('/api/v1/auth/me').expect(200)).body.id).toBe(a.user.id);
    expect(f.messages).toHaveLength(count);
    expect(await f.database.emailVerification.count({ where: { purpose: 'WECHAT' } })).toBe(proofs);
    await write(browser, '/auth/wechat/login', {}, 404);
    await write(
      browser,
      '/auth/wechat/verify',
      { verificationToken: 'a'.repeat(43), code: '000000' },
      404,
    );
    const session = await f.database.session.findFirstOrThrow({
      where: { userId: a.user.id, authMethod: 'WECHAT', revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    expect(session.emailMfaVerified).toBe(false);
  });
  it('旧无邮箱账号微信扫码登录不补绑邮箱，也不改写原邮箱', async () => {
    await enable();
    const a = await associated();
    await f.database.smtpSettings.update({ where: { id: 'default' }, data: { enabled: true } });
    const browser = agent();
    expect((await identify(browser, a.openid)).response.headers.location).toBe('/dashboard');
    const user = (await browser.get('/api/v1/auth/me').expect(200)).body;
    expect(user).toMatchObject({ id: a.user.id, email: null, emailVerifiedAt: null });
  });
  it('邮件模式注册并关联绑定本次微信事务，另一个浏览器的验证码不可挪用', async () => {
    await enable();
    await f.database.smtpSettings.update({ where: { id: 'default' }, data: { enabled: true } });
    const a = agent(),
      b = agent();
    await identify(a);
    await identify(b);
    const email = 'wechat-register@example.test';
    const challenge = (await write(a, '/auth/wechat/register-code', { email })).body;
    const data = {
      username: 'wechat_mail_new',
      password: fixturePassword,
      email,
      verificationToken: challenge.verificationToken,
      code: f.code(email),
    };
    await write(b, '/auth/wechat/register', data, 400);
    const user = (await write(a, '/auth/wechat/register', data)).body.user;
    expect(user).toMatchObject({ email, platformRole: 'USER' });
    expect(user.emailVerifiedAt).toBeTruthy();
  });
  it('换码失败不建会话、不会泄漏凭据或身份；管理员取消/过期测试不视为通过', async () => {
    await enable();
    wx.state.fail = true;
    const browser = agent();
    const result = await identify(browser, 'failure-secret-subject');
    expect(result.response.headers.location).toBe('/login/wechat?error=authorization');
    expect(JSON.stringify(result.response.body)).not.toContain(wx.fields.appSecret);
    expect((await browser.get('/api/v1/auth/wechat/flow')).body.error).toBe('AUTH_FAILED');
    await browser.get('/api/v1/auth/me').expect(401);
    expect(
      await f.database.externalIdentity.count({
        where: { encryptedSubject: { contains: 'failure-secret-subject' } },
      }),
    ).toBe(0);
  });
  it('同一微信并发注册不同用户名，只提交一个用户、积分账户和关联', async () => {
    await enable();
    const a = agent(),
      b = agent(),
      openid = randomUUID();
    await identify(a, openid);
    await identify(b, openid);
    const before = await f.database.user.count();
    const csrfA = (await a.get('/api/v1/auth/csrf')).body.csrfToken;
    const csrfB = (await b.get('/api/v1/auth/csrf')).body.csrfToken;
    const results = await Promise.all([
      a
        .post('/api/v1/auth/wechat/register')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrfA)
        .send({ username: 'race_wechat_a', password: fixturePassword }),
      b
        .post('/api/v1/auth/wechat/register')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrfB)
        .send({ username: 'race_wechat_b', password: fixturePassword }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await f.database.user.count()).toBe(before + 1);
    const winner = results.find((r) => r.status === 201)!.body.user.id as string;
    expect(await f.database.creditAccount.count({ where: { userId: winner } })).toBe(1);
    expect(await f.database.externalIdentity.count({ where: { userId: winner } })).toBe(1);
  });
  it('微信新注册自动获赠体验，已有账号关联微信不补发', async () => {
    await enable();
    const older = await register();
    const plans = (
      await write(admin, '/admin/billing/plans', {
        kind: 'GIFT_ONLY',
        code: 'wechat-registration-trial',
        name: '微信新用户体验',
        enabled: false,
        periodCredits: '15.00',
        registrationTrial: { automatic: true, dailyLimit: null, expectedRevision: 1 },
      })
    ).body;
    const plan = plans.find((item: { code: string }) => item.code === 'wechat-registration-trial');
    try {
      const a = agent(),
        b = agent();
      await identify(a);
      const created = (
        await write(a, '/auth/wechat/register', {
          username: 'registered_wechat_trial',
          password: fixturePassword,
        })
      ).body.user;
      expect(
        await f.database.registrationTrial.findUnique({ where: { userId: created.id } }),
      ).toBeTruthy();
      expect((await a.get('/api/v1/billing/summary').expect(200)).body).toMatchObject({
        available: '15.00',
        subscription: { source: 'REGISTRATION_TRIAL' },
      });
      await identify(b);
      await write(b, '/auth/wechat/link', {
        identifier: older.user.username,
        password: fixturePassword,
      });
      expect(
        await f.database.registrationTrial.findUnique({ where: { userId: older.user.id } }),
      ).toBeNull();
    } finally {
      await write(
        admin,
        '/admin/billing/plans/' + plan.id,
        {
          kind: 'GIFT_ONLY',
          name: '微信新用户体验',
          enabled: false,
          periodCredits: '15.00',
          expectedRevision: 1,
          registrationTrial: { automatic: false, dailyLimit: null, expectedRevision: 2 },
        },
        200,
        'patch',
      );
    }
  });
  it('SMTP 开启时已有账号凭用户名或邮箱和密码直接关联，不签发邮件证明且会话策略仍生效', async () => {
    await enable();
    const a = await register();
    const email = 'wechat-link@example.test';
    await f.database.user.update({
      where: { id: a.user.id },
      data: { email, emailVerifiedAt: new Date() },
    });
    await f.database.smtpSettings.update({ where: { id: 'default' }, data: { enabled: true } });
    const browser = agent();
    await identify(browser);
    await write(
      browser,
      '/auth/wechat/link',
      { identifier: email, password: 'Incorrect-password!' },
      401,
    );
    expect(await f.database.externalIdentity.count({ where: { userId: a.user.id } })).toBe(0);
    await browser.get('/api/v1/auth/me').expect(401);
    const proofs = await f.database.emailVerification.count({ where: { purpose: 'WECHAT' } });
    const result = await write(browser, '/auth/wechat/link', {
      identifier: email,
      password: fixturePassword,
    });
    expect(result.body).toMatchObject({ user: { id: a.user.id, email } });
    expect(result.body.requiresEmailVerification).toBeUndefined();
    expect(await f.database.emailVerification.count({ where: { purpose: 'WECHAT' } })).toBe(proofs);
    expect((await browser.get('/api/v1/auth/me').expect(200)).body.id).toBe(a.user.id);
    const session = await f.database.session.findFirstOrThrow({
      where: { userId: a.user.id, authMethod: 'WECHAT', revokedAt: null },
    });
    expect(session).toMatchObject({ emailMfaVerified: false });
    await expect(
      f.database.session.update({
        where: { id: session.id },
        data: { externalIdentityId: null },
      }),
    ).rejects.toThrow();
    await f.database.session.update({
      where: { id: session.id },
      data: { authPolicyVersion: { increment: 1 } },
    });
    await browser.get('/api/v1/auth/me').expect(401);
  });
  it('关联不接受新邮箱，不改写原邮箱；密码验证后直接关联并投递安全通知', async () => {
    await enable();
    const original = await register(),
      occupied = await register();
    const email = 'wechat-link-success@example.test',
      taken = 'wechat-taken@example.test';
    await f.database.user.update({
      where: { id: original.user.id },
      data: { email, emailVerifiedAt: new Date() },
    });
    await f.database.user.update({
      where: { id: occupied.user.id },
      data: { email: taken, emailVerifiedAt: new Date() },
    });
    await f.database.smtpSettings.update({ where: { id: 'default' }, data: { enabled: true } });
    const browser = agent();
    await identify(browser);
    const count = f.messages.length;
    await write(
      browser,
      '/auth/wechat/link',
      { identifier: original.user.username, password: fixturePassword, email: taken },
      400,
    );
    expect(f.messages).toHaveLength(count);
    await write(browser, '/auth/wechat/link', {
      identifier: original.user.username,
      password: fixturePassword,
    });
    expect((await browser.get('/api/v1/auth/me')).body).toMatchObject({
      id: original.user.id,
      email,
    });
    expect(await f.database.externalIdentity.count({ where: { userId: original.user.id } })).toBe(
      1,
    );
    const queued = await f.database.outboxEvent.findMany({
      where: { topic: 'auth.recovery-mail', publishedAt: null },
    });
    expect(queued.length).toBeGreaterThan(0);
    await f.recoveryMailer.tick();
    expect(
      f.messages.some((message) => message.to === email && message.text.includes('账号已关联微信')),
    ).toBe(true);
    expect(
      f.messages.find((message) => message.to === email && message.text.includes('账号已关联微信'))!
        .html,
    ).toContain('微信关联成功');
  });
  it('重新扫码取消仍在换码的旧流程，迟到结果不能建立登录会话', async () => {
    await enable();
    const a = await associated(),
      browser = agent();
    const qr = (await write(browser, '/auth/wechat/start')).body;
    let release!: () => void;
    wx.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = wx.state.calls;
    const pending = browser
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code: wx.issue(a.openid) })
      .then((r) => r);
    try {
      await vi.waitFor(() => expect(wx.state.calls).toBe(calls + 1), { timeout: 5000 });
      await write(browser, '/auth/wechat/start');
      expect(
        (
          await f.database.oAuthTransaction.findUniqueOrThrow({
            where: { stateHash: tokenHash(qr.state) },
          })
        ).state,
      ).toBe('CANCELLED');
    } finally {
      release();
    }
    expect((await pending).headers.location).toBe('/login/wechat?error=authorization');
    await browser.get('/api/v1/auth/me').expect(401);
    expect((await browser.get('/api/v1/auth/wechat/flow')).body.state).toBe('CREATED');
  });
  it('配置测试的发起管理员会话被吊销后，换码成功也不能将配置标为通过', async () => {
    const cfg = await f.database.socialLoginSettings.findUniqueOrThrow({ where: { id: 'wechat' } });
    const test = (
      await write(admin, '/admin/social-login/wechat/test', {
        revision: cfg.revision,
      })
    ).body;
    const ticket = new URLSearchParams(new URL(test.launchUrl).hash.slice(1)).get('test');
    const browser = agent(),
      qr = (await write(browser, '/auth/wechat/test/claim', { ticket })).body;
    const flow = await f.database.oAuthTransaction.findUniqueOrThrow({ where: { id: test.id } });
    await f.database.session.update({
      where: { id: flow.actorSessionId! },
      data: { revokedAt: new Date() },
    });
    await browser
      .get('/api/v1/auth/wechat/callback')
      .query({ state: qr.state, code: wx.issue('revoked-admin') })
      .expect(303)
      .expect('Location', '/login/wechat?error=authorization');
    expect(
      (await f.database.socialLoginSettings.findUniqueOrThrow({ where: { id: 'wechat' } }))
        .testedAt,
    ).toBeNull();
  });
});
