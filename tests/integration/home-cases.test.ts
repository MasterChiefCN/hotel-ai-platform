import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { fixturePassword, testApplication } from '../support/application';

describe('公开首页案例及管理员维护', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let manager: ReturnType<typeof request.agent>;
  const origin = 'http://localhost:3000';
  const adminPath = '/api/v1/admin/home-cases';
  const publicPath = '/api/v1/public/home-cases';
  const client = () => request.agent(fixture.app.getHttpServer());

  beforeAll(async () => {
    fixture = await testApplication();
    manager = client();
    const { body } = await manager.get('/api/v1/auth/csrf').expect(200);
    await manager
      .post('/api/v1/auth/setup')
      .set('Origin', origin)
      .set('x-csrf-token', body.csrfToken)
      .send({ username: 'homepage_admin', password: fixturePassword })
      .expect(201);
  });

  afterAll(async () => {
    await fixture?.close();
  });

  it('游客可浏览示例，管理端要求有效管理员会话与 CSRF', async () => {
    const { body } = await client().get(publicPath).expect(200);
    expect(body.map((item: { title: string }) => item.title)).toEqual([
      '客房精修',
      '菜品合成',
      'OTA 长图',
      '营销海报',
      '种草文案',
    ]);
    expect(body[0]).not.toHaveProperty('revision');
    await client().get(adminPath).expect(401);
    await manager.post(adminPath).set('Origin', origin).field('title', '无凭据').expect(403);
    const member = client();
    const csrf = (await member.get('/api/v1/auth/csrf').expect(200)).body.csrfToken;
    await member
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .set('x-csrf-token', csrf)
      .send({ username: 'homepage_member', password: fixturePassword })
      .expect(201);
    await member.get(adminPath).expect(403);
  });

  it('上传图片、调整文案、版本冲突和删除在公开首页生效', async () => {
    const csrf = (await manager.get('/api/v1/auth/csrf').expect(200)).body.csrfToken;
    const png = await sharp({ create: { width: 45, height: 60, channels: 3, background: '#ccc' } })
      .png()
      .toBuffer();
    const save = () => manager.post(adminPath).set('Origin', origin).set('x-csrf-token', csrf);
    await save().field('title', '无图片').field('sortOrder', '0').expect(400);
    await save()
      .field('title', '无效图片')
      .field('sortOrder', '0')
      .attach('file', Buffer.from('invalid'), 'fake.png')
      .expect(400);
    const { body: created } = await save()
      .field('title', '本地图片')
      .field('description', '示例说明')
      .field('sortOrder', '0')
      .attach('file', png, 'demo.png')
      .expect(201);
    const { body: list } = await client().get(publicPath).expect(200);
    expect(list[0]).toMatchObject({
      id: created.id,
      title: '本地图片',
      imageUrl: created.imageUrl,
    });
    await client()
      .get(created.imageUrl)
      .expect('Content-Type', /image\/webp/)
      .expect(200);
    const edit = () =>
      save()
        .field('title', '已更新')
        .field('sortOrder', '80')
        .field('id', created.id)
        .field('revision', String(created.revision));
    const { body: edited } = await edit().expect(201);
    await edit().expect(409);
    expect((await client().get(publicPath).expect(200)).body.at(-1)).toMatchObject({
      title: '已更新',
    });
    await manager
      .delete(adminPath + '/' + created.id + '?revision=' + edited.revision)
      .set('Origin', origin)
      .set('x-csrf-token', csrf)
      .send({})
      .expect(200);
    await client().get(created.imageUrl).expect(404);
  });
});
