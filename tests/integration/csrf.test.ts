import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';
import { keyedHash, randomToken, tokenHash } from '../../packages/security/src';

describe('并发请求的会话 CSRF Cookie', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let sessionCookie = '';
  const api = () => request(f.app.getHttpServer());
  const cookieOf = (response: request.Response, name: string) =>
    (response.headers['set-cookie'] as unknown as string[])
      .find((value) => value.startsWith(`${name}=`))!
      .split(';')[0]!;
  async function login(initial = false) {
    const proof = await api().get('/api/v1/auth/csrf').expect(200);
    const response = await api()
      .post(`/api/v1/auth/${initial ? 'setup' : 'login'}`)
      .set('Cookie', cookieOf(proof, 'hotel_csrf'))
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', proof.body.csrfToken)
      .send(
        initial
          ? { username: 'csrf_admin', password: fixturePassword }
          : { identifier: 'csrf_admin', password: fixturePassword },
      )
      .expect(initial ? 201 : 200);
    return cookieOf(response, 'hotel_session');
  }
  const proofFor = (cookie: string) => api().get('/api/v1/auth/csrf').set('Cookie', cookie);
  function write(cookie: string, token: string) {
    return api()
      .post('/api/v1/auth/sessions/revoke-others')
      .set('Cookie', cookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', token)
      .send({});
  }
  beforeAll(async () => {
    f = await testApplication();
    sessionCookie = await login(true);
  });
  afterAll(async () => {
    await f?.close();
  });

  it('同一会话并发获取不轮换有效 Cookie，旧请求头与最终 Cookie 均可继续提交', async () => {
    const first = await proofFor(sessionCookie).expect(200);
    const header = `${sessionCookie}; ${cookieOf(first, 'hotel_csrf')}`;
    const concurrent = await Promise.all([
      proofFor(header).expect(200),
      proofFor(header).expect(200),
    ]);
    for (const response of concurrent) {
      expect(response.body.csrfToken).toBe(first.body.csrfToken);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
    }
    await Promise.all(
      concurrent.map((response) => write(header, response.body.csrfToken).expect(200)),
    );
    await api().get('/api/v1/auth/me').set('Cookie', header).expect(200);
  });

  it('过期、未来时间、签名篡改、多余字段与不同会话的 Cookie 不复用且写入被拒绝', async () => {
    const otherSession = await login();
    const other = await proofFor(otherSession).expect(200);
    const valid = (await proofFor(sessionCookie).expect(200)).body.csrfToken as string;
    function signed(when: number) {
      const payload = `${randomToken()}.${when}`;
      return `${payload}.${keyedHash('1'.repeat(64), 'csrf', `${tokenHash(sessionCookie.slice('hotel_session='.length))}.${payload}`)}`;
    }
    for (const token of [
      signed(Date.now() - 3600001),
      signed(Date.now() + 60000),
      `${valid}x`,
      `${valid}.extra`,
      other.body.csrfToken,
    ]) {
      const header = `${sessionCookie}; hotel_csrf=${token}`;
      await write(header, token).expect(403);
      const refreshed = await proofFor(header).expect(200);
      expect(refreshed.body.csrfToken).not.toBe(token);
      expect(cookieOf(refreshed, 'hotel_csrf')).toContain(refreshed.body.csrfToken);
      await write(
        `${sessionCookie}; ${cookieOf(refreshed, 'hotel_csrf')}`,
        refreshed.body.csrfToken,
      ).expect(200);
    }
  });

  it('换登录会话后旧凭证无效，新凭证仍检查 Cookie、来源及 JSON', async () => {
    const before = (await proofFor(sessionCookie).expect(200)).body.csrfToken;
    const nextSession = await login();
    const oldHeader = `${nextSession}; hotel_csrf=${before}`;
    await write(oldHeader, before).expect(403);
    const fresh = await proofFor(oldHeader).expect(200);
    expect(fresh.body.csrfToken).not.toBe(before);
    const header = `${nextSession}; ${cookieOf(fresh, 'hotel_csrf')}`;
    await write(header, fresh.body.csrfToken).expect(200);
    await api()
      .post('/api/v1/auth/sessions/revoke-others')
      .set('Cookie', header)
      .set('Origin', 'https://evil.example')
      .set('x-csrf-token', fresh.body.csrfToken)
      .send({})
      .expect(403);
    await write(nextSession, fresh.body.csrfToken).expect(403);
    await api()
      .post('/api/v1/auth/sessions/revoke-others')
      .set('Cookie', header)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', fresh.body.csrfToken)
      .type('form')
      .send('value=1')
      .expect(403);
  });
});
