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
