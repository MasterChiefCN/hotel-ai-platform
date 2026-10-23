import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
type TestAgent = ReturnType<typeof request.agent>;
import { fixturePassword, testApplication } from '../support/application';

describe('账号、SMTP 策略和两级用户权限（真实 API + 数据库 + SMTP）', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let owner: TestAgent;
  let member: TestAgent;
  let outsider: TestAgent;
  let ownerId: string;
  let memberId: string;
  let outsiderId: string;
  const agent = () => request.agent(fixture.app.getHttpServer());
  async function post(
    client: TestAgent,
    path: string,
    body: object = {},
    method: 'post' | 'patch' | 'delete' = 'post',
    expected = 201,
  ) {
    const csrf = await client.get('/api/v1/auth/csrf').expect(200);
    return client[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf.body.csrfToken)
      .send(body)
      .expect(expected);
  }
  beforeAll(async () => {
    fixture = await testApplication();
    owner = agent();
    member = agent();
    outsider = agent();
  });
  afterAll(async () => {
    await fixture?.close();
  });
  it('网页仅凭用户名密码创建首位管理员，初始化后拒绝再次创建', async () => {
    expect((await owner.get('/api/v1/auth/options')).body).toMatchObject({
      setupRequired: true,
      emailVerificationRequired: false,
    });
    await post(
      owner,
      '/auth/register',
      { username: 'blocked', password: fixturePassword },
      'post',
      400,
    );
    const initialized = await post(owner, '/auth/setup', {
      username: 'owner',
      password: fixturePassword,
    });
    ownerId = initialized.body.user.id;
    expect(initialized.body.user.platformRole).toBe('ADMIN');
    await post(
      owner,
      '/auth/setup',
      { username: 'second_admin', password: fixturePassword },
      'post',
      409,
    );
    expect(await fixture.database.user.count({ where: { platformRole: 'ADMIN' } })).toBe(1);
  });
  it('默认用户名密码注册，只有普通用户角色及个人零积分账户', async () => {
    const registered = await post(member, '/auth/register', {
      username: 'Member_One',
      password: fixturePassword,
    });
    memberId = registered.body.user.id;
    outsiderId = (
      await post(outsider, '/auth/register', { username: 'other_hotel', password: fixturePassword })
    ).body.user.id;
    expect(registered.body.user).toMatchObject({
      username: 'member_one',
      email: null,
      platformRole: 'USER',
    });
    expect(registered.body.user.passwordHash).toBeUndefined();
    const record = await fixture.database.user.findUniqueOrThrow({
      where: { id: memberId },
      include: { account: true },
    });
    expect(record.passwordHash).toMatch(/^\$argon2id/);
    expect(record.account?.userId).toBe(memberId);
    expect(
      await fixture.database.creditAccount.count({
        where: { userId: memberId },
      }),
    ).toBe(1);
    expect(await fixture.database.creditGrant.count()).toBe(0);
  });
  it('拒绝重复用户名、弱密码与注册时伪造平台角色', async () => {
    await post(
      agent(),
      '/auth/register',
      { username: 'MEMBER_ONE', password: fixturePassword },
      'post',
      409,
    );
    await post(agent(), '/auth/register', { username: 'weak', password: 'short' }, 'post', 400);
    await post(
      agent(),
      '/auth/register',
      { username: 'forged', password: fixturePassword, platformRole: 'ADMIN' },
      'post',
      400,
    );
  });
  it('用户名大小写归一化登录，凭证无效拒绝并拒绝缺失或伪造 CSRF', async () => {
    const device = agent();
    await post(
      device,
      '/auth/login',
      { identifier: ' MEMBER_ONE ', password: fixturePassword },
      'post',
      200,
    );
    await post(
      agent(),
      '/auth/login',
      { identifier: 'member_one', password: 'incorrect' },
      'post',
      401,
    );
    await device.post('/api/v1/auth/logout').send({}).expect(403);
    const csrf = (await device.get('/api/v1/auth/csrf')).body.csrfToken;
    await device
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example')
      .set('x-csrf-token', csrf)
      .send({})
      .expect(403);
    await device
      .post('/api/v1/auth/logout')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', `${csrf}x`)
      .send({})
      .expect(403);
  });
  it('会话仅保存哈希，支持设备吊销、过期和退出', async () => {
    const device = agent();
    await post(
      device,
      '/auth/login',
      { identifier: 'member_one', password: fixturePassword },
      'post',
      200,
    );
    const sessions = (await device.get('/api/v1/auth/sessions').expect(200)).body as {
      id: string;
      current: boolean;
      tokenHash?: string;
    }[];
    expect(sessions.length).toBeGreaterThan(1);
    expect(sessions[0]?.tokenHash).toBeUndefined();
    const current = sessions.find((s) => s.current)!;
    const stored = await fixture.database.session.findUniqueOrThrow({ where: { id: current.id } });
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    await post(member, `/auth/sessions/${current.id}`, {}, 'delete', 200);
    await device.get('/api/v1/auth/me').expect(401);
    await post(
      device,
      '/auth/login',
      { identifier: 'member_one', password: fixturePassword },
      'post',
      200,
    );
    const active = (await device.get('/api/v1/auth/sessions')).body.find(
      (s: { current: boolean }) => s.current,
    );
    await fixture.database.session.update({
      where: { id: active.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await device.get('/api/v1/auth/me').expect(401);
    await post(
      device,
      '/auth/login',
      { identifier: 'member_one', password: fixturePassword },
      'post',
      200,
    );
    await post(device, '/auth/logout', {}, 'post', 200);
    await device.get('/api/v1/auth/me').expect(401);
  });
  it('普通用户不能访问后台，管理员可管理用户', async () => {
    await member.get('/api/v1/admin/users').expect(403);
    await outsider.get('/api/v1/admin/smtp').expect(403);
    await agent().get('/api/v1/admin/users').expect(401);
    await owner.get('/api/v1/admin/users').expect(200);
  });
  it('工作空间、酒店与邀请接口已移除，管理员也不能再调用', async () => {
    for (const client of [owner, member]) {
      for (const path of ['/workspaces', '/invitations', '/admin/workspaces']) {
        await client.get(`/api/v1${path}`).expect(404);
        await post(client, path, {}, 'post', 404);
      }
    }
  });
  it('只能授予普通用户或管理员角色，变更后旧会话立即失效', async () => {
    const path = `/admin/users/${outsiderId}`;
    await post(
      member,
      path,
      { platformRole: 'ADMIN', currentPassword: fixturePassword },
      'patch',
      403,
    );
    await post(
      owner,
      path,
      { platformRole: 'OWNER', currentPassword: fixturePassword },
      'patch',
      400,
    );
    await post(
      owner,
      path,
      { platformRole: 'ADMIN', currentPassword: 'wrong-password' },
      'patch',
      400,
    );
    await post(
      owner,
      path,
      { platformRole: 'ADMIN', currentPassword: fixturePassword },
      'patch',
      200,
    );
    await outsider.get('/api/v1/admin/users').expect(401);
    await post(
      outsider,
      '/auth/login',
      { identifier: 'other_hotel', password: fixturePassword },
      'post',
      200,
    );
    await outsider.get('/api/v1/admin/users').expect(200);
    await post(
      owner,
      path,
      { platformRole: 'USER', currentPassword: fixturePassword },
      'patch',
      200,
    );
    await outsider.get('/api/v1/admin/users').expect(401);
    await post(
      outsider,
      '/auth/login',
      { identifier: 'other_hotel', password: fixturePassword },
      'post',
      200,
    );
    await outsider.get('/api/v1/admin/users').expect(403);
  });
  it('SMTP 配置需平台权限，密码加密且不会回显；未验证管理员邮箱不能开启验证', async () => {
    await post(member, '/admin/smtp', fixture.smtpConfig, 'post', 403);
    await post(owner, '/admin/smtp', fixture.smtpConfig);
    const config = (await owner.get('/api/v1/admin/smtp')).body;
    expect(config.hasPassword).toBe(true);
    expect(JSON.stringify(config)).not.toContain(fixture.smtpConfig.password);
    expect(config.encryptedPassword).toBeUndefined();
    expect(
      (await fixture.database.smtpSettings.findUniqueOrThrow({ where: { id: 'default' } }))
        .encryptedPassword,
    ).not.toContain(fixture.smtpConfig.password);
    await post(owner, '/admin/smtp', { ...fixture.smtpConfig, enabled: true }, 'post', 400);
    await post(owner, '/admin/smtp/test', { email: 'test-delivery@example.test' });
    expect(fixture.messages.some((m) => m.to === 'test-delivery@example.test')).toBe(true);
  });
  it('邮件失败明确报错，无伪成功；绑定邮箱要求密码和一次性验证码', async () => {
    await post(
      owner,
      '/auth/email/code',
      { email: 'wrong@example.test', password: 'wrong' },
      'post',
      401,
    );
    fixture.rejectMail(true);
    await post(
      owner,
      '/auth/email/code',
      { email: 'fail@example.test', password: fixturePassword },
      'post',
      503,
    );
    fixture.rejectMail(false);
    const proof = (
      await post(
        owner,
        '/auth/email/code',
        { email: 'admin@example.test', password: fixturePassword },
        'post',
        200,
      )
    ).body;
    const code = fixture.code('admin@example.test');
    await post(
      owner,
      '/auth/email/verify',
      { verificationToken: proof.verificationToken, code },
      'post',
      200,
    );
    await post(
      owner,
      '/auth/email/verify',
      { verificationToken: proof.verificationToken, code },
      'post',
      400,
    );
    expect((await owner.get('/api/v1/auth/me')).body.emailVerifiedAt).toBeTruthy();
  });
  it('开启 SMTP 后旧会话吊销，密码校验完成也不能跳过邮件登录；原无邮箱账号可补绑', async () => {
    await post(owner, '/admin/smtp', { ...fixture.smtpConfig, enabled: true });
    await member.get('/api/v1/auth/me').expect(401);
    await owner.get('/api/v1/auth/me').expect(200);
    const needs = (
      await post(
        member,
        '/auth/login',
        { identifier: 'member_one', password: fixturePassword },
        'post',
        200,
      )
    ).body;
    expect(needs.requiresEmail).toBe(true);
    const proof = (
      await post(
        member,
        '/auth/login',
        { identifier: 'member_one', password: fixturePassword, email: 'member@example.test' },
        'post',
        200,
      )
    ).body;
    expect(proof.requiresEmailVerification).toBe(true);
    await member.get('/api/v1/auth/me').expect(401);
    await post(
      member,
      '/auth/login/verify',
      { verificationToken: proof.verificationToken, code: fixture.code('member@example.test') },
      'post',
      200,
    );
    await member.get('/api/v1/auth/me').expect(200);
  });
  it('开启 SMTP 后邮箱注册强制验证码，验证码次数、重放和重复邮箱均受保护', async () => {
    const newcomer = agent();
    await post(
      newcomer,
      '/auth/register',
      { username: 'email_required', password: fixturePassword },
      'post',
      400,
    );
    const bad = (
      await post(newcomer, '/auth/register-code', { email: 'brute@example.test' }, 'post', 200)
    ).body;
    for (let n = 0; n < 5; n++)
      await post(
        newcomer,
        '/auth/register',
        {
          username: 'brute',
          password: fixturePassword,
          email: 'brute@example.test',
          verificationToken: bad.verificationToken,
          code: '000000',
        },
        'post',
        n === 4 ? 429 : 400,
      );
    await post(
      newcomer,
      '/auth/register',
      {
        username: 'brute',
        password: fixturePassword,
        email: 'brute@example.test',
        verificationToken: bad.verificationToken,
        code: fixture.code('brute@example.test'),
      },
      'post',
      400,
    );
    const proof = (
      await post(newcomer, '/auth/register-code', { email: 'new@example.test' }, 'post', 200)
    ).body;
    await post(newcomer, '/auth/register-code', { email: 'new@example.test' }, 'post', 429);
    const payload = {
      username: 'email_user',
      password: fixturePassword,
      email: 'new@example.test',
      verificationToken: proof.verificationToken,
      code: fixture.code('new@example.test'),
    };
    await post(newcomer, '/auth/register', payload);
    await post(newcomer, '/auth/register', payload, 'post', 400);
    await post(newcomer, '/auth/register-code', { email: 'NEW@example.test' }, 'post', 409);
  });
  it('邮箱登录仍要求密码和新验证码；退出及修改密码不可复用旧挑战', async () => {
    await fixture.database.authRateLimit.deleteMany({});
    const device = agent();
    const proof = (
      await post(
        device,
        '/auth/login',
        { identifier: 'MEMBER@EXAMPLE.TEST', password: fixturePassword },
        'post',
        200,
      )
    ).body;
    await post(
      device,
      '/auth/login/verify',
      { verificationToken: proof.verificationToken, code: fixture.code('member@example.test') },
      'post',
      200,
    );
    await post(
      member,
      '/auth/password',
      { currentPassword: fixturePassword, newPassword: 'changed-secure-password-2026' },
      'post',
      200,
    );
    await device.get('/api/v1/auth/me').expect(401);
    await post(
      device,
      '/auth/login/verify',
      { verificationToken: proof.verificationToken, code: fixture.code('member@example.test') },
      'post',
      400,
    );
    await post(
      device,
      '/auth/login',
      { identifier: 'member_one', password: fixturePassword },
      'post',
      401,
    );
  });
  it('平台禁用账号立即吊销会话；不能修改自己的平台角色，关闭 SMTP 恢复密码登录', async () => {
    await post(
      owner,
      `/admin/users/${memberId}`,
      { status: 'DISABLED', currentPassword: fixturePassword },
      'patch',
      200,
    );
    await member.get('/api/v1/auth/me').expect(401);
    await post(
      member,
      '/auth/login',
      { identifier: 'member_one', password: 'changed-secure-password-2026' },
      'post',
      401,
    );
    await post(
      owner,
      `/admin/users/${ownerId}`,
      { platformRole: 'USER', currentPassword: fixturePassword },
      'patch',
      400,
    );
    await post(owner, '/admin/smtp', fixture.smtpConfig);
    const device = agent();
    await post(
      device,
      '/auth/login',
      { identifier: 'other_hotel', password: fixturePassword },
      'post',
      200,
    );
    await device.get('/api/v1/auth/me').expect(200);
  });
  it('密码变化后即使验证码记录重新出现，也不能使用旧密码签发的登录凭证', async () => {
    await fixture.database.authRateLimit.deleteMany({});
    await post(owner, '/admin/smtp', { ...fixture.smtpConfig, enabled: true });
    const device = agent();
    const proof = (
      await post(
        device,
        '/auth/login',
        { identifier: 'other_hotel', password: fixturePassword, email: 'other@example.test' },
        'post',
        200,
      )
    ).body;
    const user = await fixture.database.user.findUniqueOrThrow({ where: { id: outsiderId } });
    const { hashPassword } = await import('../../packages/security/src');
    await fixture.database.user.update({
      where: { id: outsiderId },
      data: { passwordHash: await hashPassword('new-strong-password-for-race') },
    });
    await post(
      device,
      '/auth/login/verify',
      { verificationToken: proof.verificationToken, code: fixture.code('other@example.test') },
      'post',
      401,
    );
    await device.get('/api/v1/auth/me').expect(401);
    await fixture.database.user.update({
      where: { id: outsiderId },
      data: { passwordHash: user.passwordHash },
    });
    await post(owner, '/admin/smtp', fixture.smtpConfig);
  });
});
