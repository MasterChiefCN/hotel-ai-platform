import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';
import { encryptSecret } from '../../packages/security/src';
import { testWechatLogin } from '../support/wechat-login';

type Agent = ReturnType<typeof request.agent>;

describe('大陆手机号和注册开关', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let member: Agent;
  let legacyMember: Agent;
  let memberId: string;
  const changes = [] as { phone: string; code: string; purpose: string }[];
  const wechat = testWechatLogin();
  const password = 'NewHotel2026!';
  const primary = '13800138000';
  const secondary = '13900139000';
  const adminActivity = '/api/v1/admin/auth/activity';
  const loginMethodsPath = '/admin/auth/login-methods';
  const agent = () => request.agent(fixture.app.getHttpServer());

  async function write(
    client: Agent,
    path: string,
    data: object,
    status = 200,
    method: 'put' | 'post' = 'post',
  ) {
    const csrf = (await client.get('/api/v1/auth/csrf').expect(200)).body.csrfToken;
    const response = await client[method]('/api/v1' + path)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(data);
    expect(response.status, response.body?.message).toBe(status);
    return response;
  }

  async function policy(
    settings: Partial<{
      enabled: boolean;
      phoneEnabled: boolean;
      emailEnabled: boolean;
      wechatEnabled: boolean;
      requireBoth: boolean;
      wechatVerification: 'PHONE' | 'EMAIL' | 'LEGACY';
      emailDomains: string[];
    }> = {},
  ) {
    const current = (await admin.get('/api/v1/admin/auth/registration').expect(200)).body;
    delete current.id;
    return write(admin, '/admin/auth/registration', { ...current, ...settings }, 200, 'put');
  }

  async function loginMethods(phoneLoginEnabled: boolean, emailLoginEnabled: boolean) {
    const { revision } = (await admin.get('/api/v1' + loginMethodsPath).expect(200)).body;
    return write(
      admin,
      loginMethodsPath,
      { revision, phoneLoginEnabled, emailLoginEnabled },
      200,
      'put',
    );
  }

  beforeAll(async () => {
    fixture = await testApplication({
      wechatLoginTransport: wechat.transport,
      smsTransport: {
        async send(_config, _secret, phone, purpose, code) {
          changes.push({ phone, purpose, code });
        },
      },
    });
    admin = agent();
    member = agent();
    legacyMember = agent();
    await write(admin, '/auth/setup', { username: 'phone_owner', password: fixturePassword }, 201);
    const legacy = await write(
      legacyMember,
      '/auth/register',
      { username: 'legacy_user', password: fixturePassword },
      201,
    );
    const { password: smtpSecret, ...smtp } = fixture.smtpConfig;
    await fixture.database.smtpSettings.create({
      data: {
        ...smtp,
        enabled: true,
        encryptedPassword: encryptSecret(smtpSecret, '1'.repeat(64), 'smtp-password'),
      },
    });
    await fixture.database.user.update({
      where: { id: legacy.body.user.id },
      data: { email: 'legacy@example.test', emailVerifiedAt: new Date() },
    });
    await write(
      admin,
      '/admin/auth/sms',
      {
        revision: 0,
        enabled: true,
        recoveryEnabled: true,
        secretId: 'test-only',
        secret: 'test-only',
        appId: '140001',
        signName: '智宿AI',
        registrationTemplate: '101',
        bindingTemplate: '102',
        recoveryTemplate: '103',
      },
      200,
      'put',
    );
    await loginMethods(true, true);
    await policy({ phoneEnabled: true, emailEnabled: false, wechatEnabled: false });
  });

  afterAll(async () => {
    await fixture?.close();
  });

  it('注册按服务端开关执行，手机号验证码一次性且账号无需邮箱', async () => {
    const options = (await member.get('/api/v1/auth/options').expect(200)).body;
    expect(options.registration.PHONE).toEqual({ enabled: true, phone: true, email: false });
    expect(options.registration.EMAIL.enabled).toBe(false);
    await write(member, '/auth/register-code', { email: 'blocked@example.test' }, 400);
    await write(member, '/auth/register-code', { method: 'PHONE', phone: '+12025550123' }, 400);
    const sent = await write(member, '/auth/register-code', { method: 'PHONE', phone: primary });
    const proof = {
      phoneVerificationToken: sent.body.verificationToken,
      phoneCode: changes.at(-1)!.code,
    };
    const base = { method: 'PHONE', phone: primary, password: fixturePassword, ...proof };
    await write(
      member,
      '/auth/register',
      { ...base, username: 'wrong_phone', phone: secondary },
      400,
    );
    const result = await write(
      member,
      '/auth/register',
      { ...base, username: 'phone_member' },
      201,
    );
    expect(result.body.user).toMatchObject({ email: null, phone: '+86' + primary });
    memberId = result.body.user.id;
    await write(agent(), '/auth/register', { ...base, username: 'duplicate_user' }, 400);
    expect(await fixture.database.creditAccount.count({ where: { userId: memberId } })).toBe(1);
  });

  it('手机号改绑和短信密码重置保留原账号，关闭注册不影响账号使用', async () => {
    await policy({ phoneEnabled: false });
    await write(member, '/auth/register-code', { method: 'PHONE', phone: secondary }, 400);
    await write(member, '/auth/phone/code', { phone: secondary, password: 'wrong' }, 401);
    const issued = await write(member, '/auth/phone/code', {
      phone: secondary,
      password: fixturePassword,
    });
    const code = changes.at(-1)!.code;
    await write(
      legacyMember,
      '/auth/phone/verify',
      { verificationToken: issued.body.verificationToken, code },
      400,
    );
    await write(member, '/auth/phone/verify', {
      verificationToken: issued.body.verificationToken,
      code,
    });
    const client = agent();
    expect(
      (await write(client, '/auth/login', { identifier: secondary, password: fixturePassword }))
        .body.user.id,
    ).toBe(memberId);
    const legacy = await write(legacyMember, '/auth/login', {
      identifier: 'legacy@example.test',
      password: fixturePassword,
    });
    expect(legacy.body.user.username).toBe('legacy_user');
    await write(legacyMember, '/auth/password/recovery', { email: 'legacy@example.test' });
    await expect
      .poll(async () => {
        await fixture.recoveryMailer.tick();
        return fixture.messages.some((email) => email.to === 'legacy@example.test');
      })
      .toBe(true);
    await fixture.database.authRateLimit.deleteMany();
    const recovery = await write(agent(), '/auth/password/recovery', { phone: secondary });
    const resetCode = changes.at(-1)!.code;
    await write(agent(), '/auth/password/reset', {
      method: 'SMS',
      verificationToken: recovery.body.verificationToken,
      code: resetCode,
      newPassword: password,
      confirmPassword: password,
    });
    await client.get('/api/v1/auth/me').expect(401);
    await write(agent(), '/auth/login', { identifier: secondary, password: fixturePassword }, 401);
    await write(agent(), '/auth/login', { identifier: secondary, password });
  });

  it('手机号和邮箱登录分别控制，关闭登录会暂停对应注册而保留用户名和已有会话', async () => {
    await fixture.database.authRateLimit.deleteMany();
    await policy({ phoneEnabled: true, emailEnabled: true });
    await loginMethods(false, true);
    const options = async () => (await agent().get('/api/v1/auth/options').expect(200)).body;
    expect((await options()).loginMethods).toEqual({ PHONE: false, EMAIL: true });
    expect((await options()).registration.PHONE.enabled).toBe(false);
    expect((await options()).registration.EMAIL.enabled).toBe(true);
    await write(agent(), '/auth/register-code', { method: 'PHONE', phone: primary }, 400);
    const phoneCredentials = { identifier: secondary, password };
    const emailCredentials = { identifier: 'legacy@example.test', password: fixturePassword };
    const phoneError = await write(agent(), '/auth/login', phoneCredentials, 401);
    await write(agent(), '/auth/login', { ...emailCredentials, method: 'EMAIL' });

    const saved = await loginMethods(true, false);
    await legacyMember.get('/api/v1' + loginMethodsPath).expect(403);
    await write(admin, loginMethodsPath, { ...saved.body, revision: 0 }, 409, 'put');
    expect((await options()).loginMethods).toEqual({ PHONE: true, EMAIL: false });
    expect((await options()).registration.EMAIL.enabled).toBe(false);
    expect((await options()).registration.PHONE.enabled).toBe(true);
    await write(agent(), '/auth/register-code', { email: 'blocked@example.test' }, 400);
    await write(agent(), '/auth/login', { ...phoneCredentials, method: 'PHONE' });
    const emailError = await write(agent(), '/auth/login', emailCredentials, 401);
    expect(emailError.body.message).toBe(phoneError.body.message);
    await write(agent(), '/auth/login', { ...phoneCredentials, method: 'EMAIL' }, 401);
    await write(legacyMember, '/auth/login', {
      identifier: 'legacy_user',
      password: fixturePassword,
      method: 'PHONE',
    });
    await loginMethods(false, false);
    await legacyMember.get('/api/v1/auth/me').expect(200);
    await write(agent(), '/auth/login', {
      identifier: 'legacy_user',
      password: fixturePassword,
      method: 'USERNAME',
    });
    await loginMethods(true, true);
    expect((await options()).registration.EMAIL.enabled).toBe(true);
  });

  it('只有管理员可查脱敏日志，投递和登录结果可筛选', async () => {
    await member.get(adminActivity + '?category=LOGIN').expect(401);
    await legacyMember.get(adminActivity + '?category=LOGIN').expect(403);
    for (const category of ['LOGIN', 'SMS', 'EMAIL']) {
      const log = await admin.get(adminActivity + '?category=' + category).expect(200);
      expect(log.body.total).toBeGreaterThan(0);
      const output = JSON.stringify(log.body);
      expect(output).not.toContain(primary);
      expect(output).not.toContain(secondary);
      expect(output).not.toContain('legacy@example.test');
    }
    const login = await admin.get(adminActivity + '?category=LOGIN&outcome=FAILED').expect(200);
    expect(login.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outcome: 'FAILED',
          reason: 'INVALID_CREDENTIALS',
        }),
      ]),
    );
  });

  it('邮箱和短信同时验证时，两份凭证都必须完成', async () => {
    await fixture.database.authRateLimit.deleteMany();
    await policy({
      phoneEnabled: true,
      emailEnabled: true,
      requireBoth: true,
      emailDomains: ['example.test'],
    });
    const email = 'dual@example.test';
    const phone = '13700137000';
    const user = agent();
    await write(user, '/auth/register-code', { method: 'EMAIL', email: 'blocked@other.test' }, 400);
    const mail = await write(user, '/auth/register-code', { method: 'EMAIL', email });
    const mailCode = fixture.messages
      .find((message) => message.to === email)
      ?.text.match(/\b\d{6}\b/)?.[0];
    expect(mailCode).toMatch(/^\d{6}$/);
    const form = {
      method: 'EMAIL',
      username: 'dual_user',
      password: fixturePassword,
      email,
      verificationToken: mail.body.verificationToken,
      code: mailCode,
    };
    await write(user, '/auth/register', form, 400);
    const challenge = await write(user, '/auth/register-code', { method: 'EMAIL', phone });
    const result = await write(
      user,
      '/auth/register',
      {
        ...form,
        phone,
        phoneVerificationToken: challenge.body.verificationToken,
        phoneCode: changes.at(-1)!.code,
      },
      201,
    );
    expect(result.body.user).toMatchObject({ email, phone: '+86' + phone });
  });

  it('微信用短信创建账号，随后关闭微信新注册仍能扫码登录', async () => {
    await fixture.database.authRateLimit.deleteMany();
    await policy({
      phoneEnabled: true,
      wechatEnabled: true,
      requireBoth: false,
      wechatVerification: 'PHONE',
    });
    await fixture.database.socialLoginSettings.update({
      where: { id: 'wechat' },
      data: {
        enabled: true,
        testedAt: new Date(),
        appId: wechat.fields.appId,
        encryptedSecret: encryptSecret(
          wechat.fields.appSecret,
          '1'.repeat(64),
          'social:wechat:' + wechat.fields.appId,
        ),
      },
    });
    const openid = 'phone-wechat-fixture';
    async function scan(client: Agent) {
      const qr = await write(client, '/auth/wechat/start', {}, 201);
      return client
        .get('/api/v1/auth/wechat/callback')
        .query({
          state: qr.body.state,
          code: wechat.issue(openid),
        })
        .expect(303);
    }
    const client = agent();
    expect((await scan(client)).headers.location).toBe('/login/wechat/link');
    expect((await client.get('/api/v1/auth/wechat/flow').expect(200)).body).toMatchObject({
      registrationAvailable: true,
      phoneRequired: true,
      emailRequired: false,
    });
    const phone = '13600136000';
    const challenge = await write(client, '/auth/wechat/register-phone-code', { phone }, 201);
    const result = await write(
      client,
      '/auth/wechat/register',
      {
        username: 'phone_wechat',
        password: fixturePassword,
        phone,
        phoneVerificationToken: challenge.body.verificationToken,
        phoneCode: changes.at(-1)!.code,
      },
      201,
    );
    await policy({ wechatEnabled: false });
    const existing = agent();
    expect((await scan(existing)).headers.location).toBe('/dashboard');
    expect((await existing.get('/api/v1/auth/me').expect(200)).body.id).toBe(result.body.user.id);
  });
});
