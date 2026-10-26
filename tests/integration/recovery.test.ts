import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';
import { hashPassword, tokenHash, verifyPassword } from '../../packages/security/src';
import { VerificationService } from '../../apps/api/src/modules/identity/verification.service';
import { encryptSecret } from '../../packages/security/src';
import { randomUUID } from 'node:crypto';

type Agent = ReturnType<typeof request.agent>;
const newPassword = 'Recovered-password-2026!';
describe('邮箱找回密码（真实 API、数据库、异步 SMTP）', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  const agent = () => request.agent(f.app.getHttpServer());
  async function post(client: Agent, path: string, data: object, status = 200) {
    const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
    return client
      .post(`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(data)
      .expect(status);
  }
  async function account(name: string, verified = true, disabled = false) {
    const client = agent();
    const result = await post(
      client,
      '/auth/register',
      { username: name, password: fixturePassword },
      201,
    );
    const email = `${name}@example.test`;
    await f.database.user.update({
      where: { id: result.body.user.id },
      data: {
        email,
        emailVerifiedAt: verified ? new Date() : null,
        status: disabled ? 'DISABLED' : 'ACTIVE',
      },
    });
    return { client, email, id: result.body.user.id as string };
  }
  async function tickQueue() {
    // 模拟已经排队并到达投递时间的事件。DB 默认 now() 会四舍五入到毫秒，
    // 单连接内存库可能在应用 Date 的下一毫秒；不等待、不改变重试的将来时间。
    await f.database.outboxEvent.updateMany({
      where: { topic: 'auth.recovery-mail', publishedAt: null, attempts: 0 },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    return f.recoveryMailer.tick();
  }
  const requestCode = async (email: string) =>
    (await post(agent(), '/auth/password/recovery', { email })).body as {
      verificationToken: string;
      expiresIn: number;
      email: string;
      message: string;
    };
  const resetBody = (token: string, code: string) => ({
    verificationToken: token,
    code,
    newPassword,
    confirmPassword: newPassword,
  });
  beforeAll(async () => {
    f = await testApplication();
    const admin = agent();
    await post(
      admin,
      '/auth/setup',
      { username: 'recovery_admin', password: fixturePassword },
      201,
    );
    expect((await admin.get('/api/v1/auth/options')).body.passwordResetAvailable).toBe(false);
    await post(admin, '/auth/password/recovery', { email: 'absent@example.test' }, 400);
    await post(admin, '/admin/smtp', f.smtpConfig, 201);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    f.rejectMail(false);
  });
  afterAll(async () => {
    await f?.close();
  });

  it('已配置 SMTP 但未开启登录邮件验证也可找回；写接口仍校验来源和 CSRF', async () => {
    expect((await agent().get('/api/v1/auth/options')).body).toMatchObject({
      emailVerificationRequired: false,
      passwordResetAvailable: true,
    });
    const a = agent();
    await a.post('/api/v1/auth/password/recovery').send({ email: 'csrf@example.test' }).expect(403);
    await a
      .post('/api/v1/auth/password/reset')
      .send(resetBody('a'.repeat(43), '000000'))
      .expect(403);
    const csrf = (await a.get('/api/v1/auth/csrf')).body.csrfToken;
    await a
      .post('/api/v1/auth/password/recovery')
      .set('Origin', 'https://evil.example')
      .set('x-csrf-token', csrf)
      .send({ email: 'csrf@example.test' })
      .expect(403);
  });

  it('未知、停用、未验证及正常邮箱响应一致，错误验证码也不能枚举账号；申请不直接发送邮件', async () => {
    const good = await account('reset_known');
    const unverified = await account('reset_unverified', false);
    const disabled = await account('reset_disabled', true, true);
    const emails = [good.email, unverified.email, disabled.email, 'reset_missing@example.test'];
    const count = f.messages.length;
    const responses = [];
    for (const email of emails) responses.push(await requestCode(email));
    expect(new Set(responses.map((r) => r.message)).size).toBe(1);
    expect(responses.every((r) => r.verificationToken.length === 43 && r.expiresIn === 600)).toBe(
      true,
    );
    expect(f.messages).toHaveLength(count);
    const errors = [];
    for (const r of responses)
      errors.push(
        (await post(agent(), '/auth/password/reset', resetBody(r.verificationToken, '000000'), 400))
          .body.message,
      );
    expect(new Set(errors).size).toBe(1);
    for (const email of emails) await post(agent(), '/auth/password/recovery', { email }, 429);
    const event = await f.database.outboxEvent.findFirstOrThrow({
      where: { topic: 'auth.recovery-mail', publishedAt: null },
    });
    expect(JSON.stringify(event.payload)).not.toContain(good.email);
    expect((await tickQueue()).sent).toBe(1);
    expect(f.messages).toHaveLength(count + 1);
    expect(f.messages.at(-1)?.to).toBe(good.email);
    expect(f.messages.at(-1)?.html).toContain(`>${f.code(good.email)}</td>`);
    expect(JSON.stringify(event.payload)).not.toContain(f.code(good.email));
  });

  it('重置成功后哈希更新、全部会话和挑战失效，不自动登录；通知不含密码', async () => {
    const user = await account('reset_complete');
    const otherDevice = agent();
    await post(otherDevice, '/auth/login', {
      identifier: 'reset_complete',
      password: fixturePassword,
    });
    const challenge = await requestCode(` ${user.email.toUpperCase()} `);
    await tickQueue();
    const code = f.code(user.email);
    const client = agent();
    await post(
      client,
      '/auth/password/reset',
      { ...resetBody(challenge.verificationToken, code), confirmPassword: 'Different-password!' },
      400,
    );
    await post(
      client,
      '/auth/password/reset',
      {
        ...resetBody(challenge.verificationToken, code),
        newPassword: 'short',
        confirmPassword: 'short',
      },
      400,
    );
    const response = await post(
      client,
      '/auth/password/reset',
      resetBody(challenge.verificationToken, code),
    );
    expect(response.body.user).toBeUndefined();
    for (const device of [client, user.client, otherDevice])
      await device.get('/api/v1/auth/me').expect(401);
    const saved = await f.database.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(await verifyPassword(saved.passwordHash, newPassword)).toBe(true);
    expect(await verifyPassword(saved.passwordHash, fixturePassword)).toBe(false);
    expect(saved.platformRole).toBe('USER');
    expect(await f.database.emailVerification.count({ where: { userId: user.id } })).toBe(0);
    await post(agent(), '/auth/password/reset', resetBody(challenge.verificationToken, code), 400);
    await post(agent(), '/auth/login', { identifier: user.email, password: fixturePassword }, 401);
    await post(client, '/auth/login', { identifier: user.email, password: newPassword });
    await client.get('/api/v1/auth/me').expect(200);
    await tickQueue();
    const notification = f.messages.filter((m) => m.to === user.email).at(-1)!;
    expect(notification.text).toContain('密码已重置');
    expect(notification.text).not.toContain(newPassword);
    expect(notification.html).toContain('所有设备已退出登录');
    expect(notification.html).toContain('href="http://localhost:3000/login"');
    expect(notification.html).not.toContain(newPassword);
    expect(notification.html).not.toContain(`>${code}</td>`);
    expect(
      await f.database.auditLog.count({
        where: { action: 'user.reset-password', targetId: user.id },
      }),
    ).toBe(1);
  });

  it('验证码只可重置密码，五次错误后失效且不能锁定正常登录', async () => {
    const user = await account('reset_attempts');
    const challenge = await requestCode(user.email);
    await tickQueue();
    const code = f.code(user.email);
    await post(
      agent(),
      '/auth/login/verify',
      { verificationToken: challenge.verificationToken, code },
      404,
    );
    for (let n = 0; n < 5; n++)
      await post(
        agent(),
        '/auth/password/reset',
        resetBody(challenge.verificationToken, '000000'),
        400,
      );
    await post(agent(), '/auth/password/reset', resetBody(challenge.verificationToken, code), 400);
    await post(agent(), '/auth/login', { identifier: user.email, password: fixturePassword });
  });

  it('过期验证码拒绝；未发送前账号变更也会取消邮件并清除密文', async () => {
    const user = await account('reset_expired');
    const challenge = await requestCode(user.email);
    await f.database.emailVerification.update({
      where: { id: tokenHash(challenge.verificationToken) },
      data: {
        sentAt: new Date(Date.now() - 1200000),
        expiresAt: new Date(Date.now() - 600000),
      },
    });
    expect((await tickQueue()).skipped).toBe(1);
    const event = await f.database.outboxEvent.findFirstOrThrow({
      where: { topic: 'auth.recovery-mail', lastError: 'MAIL_PROOF_INVALID' },
    });
    expect(event.payload).toEqual({});
    await post(
      agent(),
      '/auth/password/reset',
      resetBody(challenge.verificationToken, '123456'),
      400,
    );
    const disabled = await account('reset_changed');
    await requestCode(disabled.email);
    await f.database.user.update({ where: { id: disabled.id }, data: { status: 'DISABLED' } });
    expect((await tickQueue()).skipped).toBe(1);
    expect(f.messages.some((m) => m.to === disabled.email)).toBe(false);
  });

  it('并发消费同一验证码只成功一次，只有一次审计与通知', async () => {
    const user = await account('reset_concurrent');
    const challenge = await requestCode(user.email);
    await tickQueue();
    const body = resetBody(challenge.verificationToken, f.code(user.email));
    const requests = await Promise.all(
      [200, 400].map(async () => {
        const client = agent();
        const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
        return client
          .post('/api/v1/auth/password/reset')
          .set('Origin', 'http://localhost:3000')
          .set('x-csrf-token', csrf)
          .send(body);
      }),
    );
    expect(requests.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(
      await f.database.auditLog.count({
        where: { action: 'user.reset-password', targetId: user.id },
      }),
    ).toBe(1);
    await tickQueue();
    expect(
      f.messages.filter((m) => m.to === user.email && m.text.includes('密码已重置')),
    ).toHaveLength(1);
  });

  it('多 Worker 原子认领，SMTP 失败记录固定错误码并有限重试；恢复后清除邮件密文', async () => {
    const user = await account('reset_retry');
    await requestCode(user.email);
    f.rejectMail(true);
    const attempts = await Promise.all([tickQueue(), tickQueue()]);
    expect(attempts.reduce((total, r) => total + r.failed, 0)).toBe(1);
    const failed = await f.database.outboxEvent.findFirstOrThrow({
      where: { topic: 'auth.recovery-mail', publishedAt: null },
    });
    expect(failed.attempts).toBe(1);
    expect(failed.lastError).toBe('MAIL_DELIVERY_FAILED');
    expect((await tickQueue()).sent).toBe(0);
    f.rejectMail(false);
    await f.database.outboxEvent.update({
      where: { id: failed.id },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    expect((await tickQueue()).sent).toBe(1);
    expect(
      (await f.database.outboxEvent.findUniqueOrThrow({ where: { id: failed.id } })).payload,
    ).toEqual({});
    expect((await tickQueue()).sent).toBe(0);
  });

  it('邮件发送持续失败最多三次；过期租约可恢复，最终失败不标记投递成功', async () => {
    const user = await account('reset_exhausted');
    await requestCode(user.email);
    const event = await f.database.outboxEvent.findFirstOrThrow({
      where: { topic: 'auth.recovery-mail', publishedAt: null },
    });
    await f.database.outboxEvent.update({
      where: { id: event.id },
      data: { leaseExpiresAt: new Date(Date.now() - 1000) },
    });
    f.rejectMail(true);
    for (let n = 0; n < 3; n++) {
      await f.database.outboxEvent.update({
        where: { id: event.id },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
      expect((await tickQueue()).failed).toBe(1);
    }
    const saved = await f.database.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(saved.attempts).toBe(3);
    expect(saved.lastError).toBe('MAIL_DELIVERY_FAILED');
    expect(saved.payload).toEqual({});
    expect(f.messages.some((m) => m.to === user.email)).toBe(false);
    expect((await tickQueue()).failed).toBe(0);
  });

  it('升级前已排队的纯文本邮件仍可投递，正文不解释为 HTML，投递后清除密文', async () => {
    const id = randomUUID();
    const legacy = {
      to: 'legacy@example.test',
      subject: '旧版通知',
      text: '旧版通知 <script>不是 HTML</script>',
    };
    await f.database.outboxEvent.create({
      data: {
        id,
        topic: 'auth.recovery-mail',
        dedupeKey: `recovery:${id}`,
        // 此用例模拟已排队旧邮件，避免数据库 now() 毫秒舍入使其暂时落在未来。
        nextAttemptAt: new Date(Date.now() - 1000),
        payload: {
          encryptedMessage: encryptSecret(
            JSON.stringify(legacy),
            '1'.repeat(64),
            `recovery-mail:${id}`,
          ),
        },
      },
    });
    expect((await tickQueue()).sent).toBe(1);
    const sent = f.messages.find((m) => m.to === legacy.to)!;
    expect(sent.text).toBe(legacy.text);
    expect(sent.html).toBe('');
    expect(sent.images).toHaveLength(0);
    expect((await f.database.outboxEvent.findUniqueOrThrow({ where: { id } })).payload).toEqual({});
  });

  it('验证完成后密码或认证策略变化也不能覆盖新密码或恢复旧挑战', async () => {
    const user = await account('reset_password_race');
    const challenge = await requestCode(user.email);
    await tickQueue();
    const verifier = f.app.get(VerificationService);
    const original = verifier.check.bind(verifier);
    const changedHash = await hashPassword('Newer-password-from-another-device!');
    vi.spyOn(verifier, 'check').mockImplementationOnce(async (...args) => {
      const proof = await original(...args);
      await f.database.user.update({ where: { id: user.id }, data: { passwordHash: changedHash } });
      return proof;
    });
    await post(
      agent(),
      '/auth/password/reset',
      resetBody(challenge.verificationToken, f.code(user.email)),
      400,
    );
    expect((await f.database.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash).toBe(
      changedHash,
    );
    const policyUser = await account('reset_policy_race');
    const other = await requestCode(policyUser.email);
    await tickQueue();
    await f.database.platformSettings.update({
      where: { id: 'default' },
      data: { authPolicyVersion: { increment: 1 } },
    });
    await post(
      agent(),
      '/auth/password/reset',
      resetBody(other.verificationToken, f.code(policyUser.email)),
      400,
    );
  });
});
