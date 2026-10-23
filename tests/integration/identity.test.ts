import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
type TestAgent = ReturnType<typeof request.agent>;
import { fixturePassword, setupToken, testApplication } from '../support/application';

describe('账号、SMTP 策略和多酒店授权（真实 API + 数据库 + SMTP）', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let owner: TestAgent;
  let member: TestAgent;
  let outsider: TestAgent;
  let ownerId: string;
  let memberId: string;
  let outsiderId: string;
  let workspaceId: string;
  let hotelA: string;
  let hotelB: string;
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
  it('未初始化只允许受安装码保护的网页创建首位管理员', async () => {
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
    await post(
      owner,
      '/auth/setup',
      { username: 'owner', password: fixturePassword, setupToken: '0'.repeat(64) },
      'post',
      401,
    );
    const initialized = await post(owner, '/auth/setup', {
      username: 'owner',
      password: fixturePassword,
      setupToken,
    });
    ownerId = initialized.body.user.id;
    expect(initialized.body.user.platformRole).toBe('ADMIN');
    await post(
      owner,
      '/auth/setup',
      { username: 'second_admin', password: fixturePassword, setupToken },
      'post',
      409,
    );
    expect(await fixture.database.user.count({ where: { platformRole: 'ADMIN' } })).toBe(1);
  });
  it('默认仅用户名密码注册，自动创建隔离的工作空间与零积分账户', async () => {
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
      include: { memberships: true },
    });
    expect(record.passwordHash).toMatch(/^\$argon2id/);
    expect(record.memberships[0]?.role).toBe('OWNER');
    expect(
      await fixture.database.creditAccount.count({
        where: { workspaceId: record.memberships[0]!.workspaceId },
      }),
    ).toBe(1);
    expect(await fixture.database.creditGrant.count()).toBe(0);
    workspaceId = (await owner.get('/api/v1/workspaces').expect(200)).body[0].id;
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
    await device.post('/api/v1/workspaces').send({ name: 'csrf' }).expect(403);
    const csrf = (await device.get('/api/v1/auth/csrf')).body.csrfToken;
    await device
      .post('/api/v1/workspaces')
      .set('Origin', 'https://evil.example')
      .set('x-csrf-token', csrf)
      .send({ name: 'csrf' })
      .expect(403);
    await device
      .post('/api/v1/workspaces')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', `${csrf}x`)
      .send({ name: 'csrf' })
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
  it('普通用户及其他酒店所有者均不能访问平台后台', async () => {
    await member.get('/api/v1/admin/users').expect(403);
    await outsider.get('/api/v1/admin/smtp').expect(403);
    await agent().get('/api/v1/admin/workspaces').expect(401);
    await owner.get('/api/v1/admin/users').expect(200);
  });
  it('工作空间与酒店 ID 必须同时匹配租户，平台角色也不绕过租户权限', async () => {
    hotelA = (await post(owner, `/workspaces/${workspaceId}/hotels`, { name: 'A 酒店' })).body.id;
    hotelB = (await post(owner, `/workspaces/${workspaceId}/hotels`, { name: 'B 酒店' })).body.id;
    await outsider.get(`/api/v1/workspaces/${workspaceId}/hotels`).expect(404);
    await post(outsider, `/workspaces/${workspaceId}/hotels`, { name: '越权' }, 'post', 404);
    const otherSpace = (await outsider.get('/api/v1/workspaces')).body[0].id;
    await owner.get(`/api/v1/workspaces/${otherSpace}/members`).expect(404);
    await post(
      owner,
      `/workspaces/${workspaceId}/hotels/${otherSpace}`,
      { name: '混用 ID' },
      'patch',
      404,
    );
  });
  it('站内邀请只能由目标账号接受，接受前没有权限', async () => {
    const invite = (
      await post(owner, `/workspaces/${workspaceId}/invitations`, { identifier: 'member_one' })
    ).body;
    await post(outsider, `/invitations/${invite.id}/accept`, {}, 'post', 403);
    await member.get(`/api/v1/workspaces/${workspaceId}/members`).expect(404);
    await post(member, `/invitations/${invite.id}/accept`);
    await post(member, `/invitations/${invite.id}/accept`, {}, 'post', 400);
    expect((await member.get(`/api/v1/workspaces/${workspaceId}/members`)).body).toHaveLength(1);
  });
  it('普通成员仅看到被分配酒店；只读成员与酒店管理员均不能提升工作空间权限', async () => {
    expect((await member.get(`/api/v1/workspaces/${workspaceId}/hotels`)).body).toHaveLength(0);
    await post(owner, `/workspaces/${workspaceId}/hotels/${hotelA}/members/${memberId}`, {
      role: 'VIEWER',
    });
    expect(
      (await member.get(`/api/v1/workspaces/${workspaceId}/hotels`)).body.map(
        (h: { id: string }) => h.id,
      ),
    ).toEqual([hotelA]);
    await member.get(`/api/v1/workspaces/${workspaceId}/hotels/${hotelB}/members`).expect(403);
    await post(
      member,
      `/workspaces/${workspaceId}/hotels/${hotelA}`,
      { name: '不能修改' },
      'patch',
      403,
    );
    await post(
      member,
      `/workspaces/${workspaceId}/members/${memberId}`,
      { role: 'ADMIN' },
      'patch',
      403,
    );
    await post(owner, `/workspaces/${workspaceId}/hotels/${hotelA}/members/${memberId}`, {
      role: 'ADMIN',
    });
    await post(
      member,
      `/workspaces/${workspaceId}/hotels/${hotelA}`,
      { name: 'A 酒店更新' },
      'patch',
      200,
    );
    await post(
      member,
      `/workspaces/${workspaceId}/hotels/${hotelA}/members/${memberId}`,
      { role: 'ADMIN' },
      'post',
      403,
    );
    await post(
      member,
      `/workspaces/${workspaceId}/invitations`,
      { identifier: 'other_hotel', role: 'ADMIN' },
      'post',
      403,
    );
  });
  it('同一工作空间不能有第二个所有者，所有者不可被移除或直接降级', async () => {
    await expect(
      fixture.database.membership.update({
        where: { workspaceId_userId: { workspaceId, userId: memberId } },
        data: { role: 'OWNER' },
      }),
    ).rejects.toThrow();
    await post(owner, `/workspaces/${workspaceId}/members/${ownerId}`, {}, 'delete', 400);
    await post(
      owner,
      `/workspaces/${workspaceId}/members/${ownerId}`,
      { role: 'MEMBER' },
      'patch',
      400,
    );
    await post(member, `/workspaces/${workspaceId}/transfer`, { userId: memberId }, 'post', 403);
  });
  it('并发移交序列化，始终只存在一个所有者且旧所有者降为管理员', async () => {
    const invite = (
      await post(owner, `/workspaces/${workspaceId}/invitations`, { identifier: 'other_hotel' })
    ).body;
    await post(outsider, `/invitations/${invite.id}/accept`);
    const csrf = (await owner.get('/api/v1/auth/csrf')).body.csrfToken;
    const send = (id: string) =>
      owner
        .post(`/api/v1/workspaces/${workspaceId}/transfer`)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send({ userId: id });
    const results = await Promise.all([send(memberId), send(outsiderId)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
    const nextOwner = await fixture.database.membership.findFirstOrThrow({
      where: { workspaceId, role: 'OWNER' },
    });
    await post(
      nextOwner.userId === memberId ? member : outsider,
      `/workspaces/${workspaceId}/transfer`,
      { userId: ownerId },
    );
    expect(await fixture.database.membership.count({ where: { workspaceId, role: 'OWNER' } })).toBe(
      1,
    );
  });
  it('降级或移除成员会使旧邀请失效，酒店权限同时回收', async () => {
    await post(
      owner,
      `/workspaces/${workspaceId}/members/${memberId}`,
      { role: 'ADMIN' },
      'patch',
      200,
    );
    const extra = agent();
    await post(extra, '/auth/register', { username: 'new_colleague', password: fixturePassword });
    const invite = (
      await post(member, `/workspaces/${workspaceId}/invitations`, { identifier: 'new_colleague' })
    ).body;
    await post(
      owner,
      `/workspaces/${workspaceId}/members/${memberId}`,
      { role: 'MEMBER' },
      'patch',
      200,
    );
    await post(extra, `/invitations/${invite.id}/accept`, {}, 'post', 400);
    await post(owner, `/workspaces/${workspaceId}/members/${memberId}`, {}, 'delete', 200);
    expect(
      await fixture.database.hotelMembership.count({ where: { workspaceId, userId: memberId } }),
    ).toBe(0);
    await member.get(`/api/v1/workspaces/${workspaceId}/hotels`).expect(404);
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
  it('数据库拒绝跨组织酒店成员关联，API 拒绝未加入组织的目标成员', async () => {
    const otherSpace = await outsider.get('/api/v1/workspaces').expect(401);
    expect(otherSpace.status).toBe(401); // SMTP 开关已吊销此前设备，不能复用旧会话。
    await post(
      outsider,
      '/auth/login',
      { identifier: 'other_hotel', password: fixturePassword },
      'post',
      200,
    );
    const separate = (await outsider.get('/api/v1/workspaces')).body.find(
      (w: { id: string }) => w.id !== workspaceId,
    ).id;
    await expect(
      fixture.database.hotelMembership.create({
        data: { hotelId: hotelA, workspaceId: separate, userId: outsiderId, role: 'MEMBER' },
      }),
    ).rejects.toThrow();
    const colleague = await fixture.database.user.findUniqueOrThrow({
      where: { username: 'new_colleague' },
    });
    await post(
      owner,
      `/workspaces/${workspaceId}/hotels/${hotelA}/members/${colleague.id}`,
      { role: 'ADMIN' },
      'post',
      404,
    );
    await post(
      owner,
      `/workspaces/${workspaceId}/invitations`,
      { identifier: 'new_colleague', role: 'OWNER' },
      'post',
      400,
    );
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
