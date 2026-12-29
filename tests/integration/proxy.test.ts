import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';

describe('生产配置下的反代入口、Cookie 与无安装码初始化', () => {
  const webOrigin = 'http://192.168.200.200:1000';
  const adminOrigin = 'https://admin.hotel.example';
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let username = '';
  beforeAll(async () => {
    fixture = await testApplication({ production: true, webOrigin, adminOrigin });
  });
  afterAll(async () => {
    await fixture?.close();
  });
  const api = () => request(fixture.app.getHttpServer());
  async function csrf(client: 'web' | 'admin') {
    const result = await api().get('/api/v1/auth/csrf').set('x-hotel-client', client).expect(200);
    const cookies = result.headers['set-cookie'] as unknown as string[];
    return {
      token: result.body.csrfToken as string,
      cookies,
      header: cookies.map((value) => value.split(';')[0]).join(';'),
    };
  }
  it('内网 HTTP + 自定义端口无需安装码，反代后的生产 API 不强制 Secure；并发只能创建一位管理员', async () => {
    const proofs = await Promise.all([csrf('web'), csrf('web')]);
    for (const proof of proofs)
      expect(proof.cookies.every((v) => !/;\s*secure(?:;|$)/i.test(v))).toBe(true);
    const results = await Promise.all(
      proofs.map((proof, index) =>
        api()
          .post('/api/v1/auth/setup')
          .set('Origin', webOrigin)
          .set('Cookie', proof.header)
          .set('x-csrf-token', proof.token)
          .send({ username: `proxy_owner_${index}`, password: fixturePassword }),
      ),
    );
    expect(results.map((value) => value.status).sort()).toEqual([201, 409]);
    const created = results.find((value) => value.status === 201)!;
    username = created.body.user.username;
    expect(created.body.user.platformRole).toBe('ADMIN');
    expect(
      (created.headers['set-cookie'] as unknown as string[]).some(
        (v) => v.startsWith('hotel_session=') && !/;\s*secure(?:;|$)/i.test(v),
      ),
    ).toBe(true);
    expect(await fixture.database.user.count({ where: { platformRole: 'ADMIN' } })).toBe(1);
  });
  it('HTTPS 终止于外部反代，内部 HTTP 请求的 CSRF 与登录 Cookie 仍标记 Secure', async () => {
    const proof = await csrf('admin');
    expect(proof.cookies.find((value) => value.startsWith('hotel_csrf='))).toMatch(
      /;\s*secure(?:;|$)/i,
    );
    const login = await api()
      .post('/api/v1/auth/login')
      .set('Origin', adminOrigin)
      .set('x-hotel-client', 'admin')
      .set('Cookie', proof.header)
      .set('x-csrf-token', proof.token)
      .send({ identifier: username, password: fixturePassword })
      .expect(200);
    expect(
      (login.headers['set-cookie'] as unknown as string[]).find((v) =>
        v.startsWith('hotel_session='),
      ),
    ).toMatch(/;\s*secure(?:;|$)/i);
  });
  it('来源严格比较协议和端口，伪造转发头与客户端标记均不能扩大白名单', async () => {
    const proof = await csrf('web');
    for (const origin of [
      'http://192.168.200.200:1001',
      'https://192.168.200.200:1000',
      'https://admin.hotel.example.attacker.example',
    ]) {
      await api()
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .set('x-hotel-client', 'admin')
        .set('X-Forwarded-Host', 'admin.hotel.example')
        .set('X-Forwarded-Proto', 'https')
        .set('Cookie', proof.header)
        .set('x-csrf-token', proof.token)
        .send({})
        .expect(403);
    }
  });
  it('管理员可使用一次性凭证跨域进入后台，兑换要求用户端来源并签发长期会话', async () => {
    const proof = await csrf('web');
    const login = await api()
      .post('/api/v1/auth/login')
      .set('Origin', webOrigin)
      .set('Cookie', proof.header)
      .set('x-csrf-token', proof.token)
      .send({ identifier: username, password: fixturePassword })
      .expect(200);
    const loginCookie = (login.headers['set-cookie'] as unknown as string[]).find((v) =>
      v.startsWith('hotel_session='),
    )!;
    const sourceCookie = loginCookie.split(';')[0]!;
    const sessionProof = await api()
      .get('/api/v1/auth/csrf')
      .set('Cookie', sourceCookie)
      .expect(200);
    const csrfCookie = (sessionProof.headers['set-cookie'] as unknown as string[])[0]!.split(
      ';',
    )[0];
    const issue = () =>
      api()
        .post('/api/v1/auth/admin-console')
        .set('Origin', webOrigin)
        .set('Cookie', sourceCookie + '; ' + csrfCookie)
        .set('x-csrf-token', sessionProof.body.csrfToken)
        .send({})
        .expect(200);
    const accept = (code: string, origin = webOrigin, client = 'admin') =>
      api()
        .post('/api/v1/auth/admin-console/redeem')
        .set('Origin', origin)
        .set('x-hotel-client', client)
        .type('form')
        .send({ code });
    const { body } = await issue();
    expect(body.action).toBe(adminOrigin + '/api/v1/auth/admin-console/redeem');
    await accept(body.code, adminOrigin).expect(403);
    await accept(body.code, webOrigin, 'web').expect(403);
    const redeem = async (code: string, session?: string) => {
      const accepted = await accept(code).expect(303);
      expect(accepted.headers.location).toBe('/api/v1/auth/admin-console/redeem');
      const cookie = (accepted.headers['set-cookie'] as unknown as string[])[0]!;
      expect(cookie).toMatch(/;\s*secure(?:;|$)/i);
      return api()
        .get('/api/v1/auth/admin-console/redeem')
        .set('x-hotel-client', 'admin')
        .set('Cookie', [cookie.split(';')[0], session].filter(Boolean).join('; '));
    };
    const results = await Promise.all([redeem(body.code), redeem(body.code)]);
    expect(results.map((response) => response.status).sort()).toEqual([303, 401]);
    const success = results.find((response) => response.status === 303)!;
    expect(success.headers.location).toBe('/');
    const adminCookie = (success.headers['set-cookie'] as unknown as string[]).find((v) =>
      v.startsWith('hotel_session='),
    )!;
    expect(adminCookie).toMatch(/;\s*secure(?:;|$)/i);
    expect(loginCookie).toContain('Max-Age=34560000');
    expect(adminCookie).toContain('Max-Age=34560000');
    expect(await fixture.database.session.count({ where: { expiresAt: { not: null } } })).toBe(0);
    expect(adminCookie).not.toContain(sourceCookie);
    const adminSession = adminCookie.split(';')[0]!;
    await api().get('/api/v1/admin/users').set('Cookie', adminSession).expect(200);
    const reused = await redeem((await issue()).body.code, adminSession);
    expect(reused.status).toBe(303);
    expect(
      (reused.headers['set-cookie'] as unknown as string[]).some((v) =>
        v.startsWith('hotel_session='),
      ),
    ).toBe(false);

    const expired = (await issue()).body.code;
    await fixture.database.session.updateMany({
      where: { adminHandoffHash: { not: null } },
      data: { adminHandoffExpiresAt: new Date(0) },
    });
    expect((await redeem(expired)).status).toBe(401);
    const revoked = (await issue()).body.code;
    await api()
      .post('/api/v1/auth/logout')
      .set('Origin', webOrigin)
      .set('Cookie', sourceCookie + '; ' + csrfCookie)
      .set('x-csrf-token', sessionProof.body.csrfToken)
      .send({})
      .expect(200);
    expect((await redeem(revoked)).status).toBe(401);
  });
  it('允许的反代来源仍须正确 CSRF，错误信息区分入口配置和 Cookie 问题', async () => {
    const denied = await api()
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3000')
      .send({})
      .expect(403);
    expect(JSON.stringify(denied.body)).toContain('访问地址未获允许');
    const missing = await api()
      .post('/api/v1/auth/login')
      .set('Origin', webOrigin)
      .send({})
      .expect(403);
    expect(JSON.stringify(missing.body)).toContain('CSRF Cookie');
  });
});
