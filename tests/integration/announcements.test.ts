import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';

describe('系统公告（真实数据库与身份保护）', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: ReturnType<typeof request.agent>;
  let user: ReturnType<typeof request.agent>;
  const body = {
    title: '平台通知',
    content: '服务将在今晚维护。',
    published: true,
    pinned: false,
    startsAt: null,
    endsAt: null,
  };
  async function write(
    client: typeof admin,
    method: 'post' | 'patch' | 'delete',
    path: string,
    value: object = {},
    status = method === 'post' ? 201 : 200,
  ) {
    const csrf = await client.get('/api/v1/auth/csrf').expect(200);
    return client[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf.body.csrfToken)
      .send(value)
      .expect(status);
  }
  beforeAll(async () => {
    fixture = await testApplication();
    admin = request.agent(fixture.app.getHttpServer());
    user = request.agent(fixture.app.getHttpServer());
    await write(admin, 'post', '/auth/setup', {
      username: 'announcement_admin',
      password: fixturePassword,
    });
    await write(user, 'post', '/auth/register', {
      username: 'announcement_user',
      password: fixturePassword,
    });
  });
  afterAll(async () => {
    await fixture?.close();
  });

  it('公告管理要求管理员身份和 CSRF，普通用户仅能读取已生效内容', async () => {
    await request(fixture.app.getHttpServer()).get('/api/v1/announcements').expect(401);
    await user.get('/api/v1/admin/announcements').expect(403);
    await write(user, 'post', '/admin/announcements', body, 403);
    await admin.post('/api/v1/admin/announcements').send(body).expect(403);
    const created = await write(admin, 'post', '/admin/announcements', body);
    const id = created.body.id as string;
    const visible = await user.get('/api/v1/announcements').expect(200);
    expect(visible.body.items).toMatchObject([{ id, title: body.title, content: body.content }]);
    expect(visible.body.total).toBe(1);
    expect(
      (await admin.get('/api/v1/admin/announcements?search=平台').expect(200)).body.total,
    ).toBe(1);

    await write(admin, 'patch', `/admin/announcements/${id}`, { ...body, published: false });
    expect((await user.get('/api/v1/announcements').expect(200)).body.total).toBe(0);
    expect(
      (await admin.get('/api/v1/admin/announcements?status=draft').expect(200)).body.total,
    ).toBe(1);
    await write(admin, 'delete', `/admin/announcements/${id}`);
    expect((await admin.get('/api/v1/admin/announcements').expect(200)).body.total).toBe(0);
    expect(await fixture.database.auditLog.count({ where: { targetId: id } })).toBe(3);
  });

  it('未来、过期与草稿不展示，时间窗口和空标题同时由 API 与数据库约束', async () => {
    await write(admin, 'post', '/admin/announcements', {
      ...body,
      title: '未来',
      startsAt: '2100-01-01T00:00:00+08:00',
    });
    await write(admin, 'post', '/admin/announcements', {
      ...body,
      title: '过期',
      endsAt: '2000-01-01T00:00:00+08:00',
    });
    await write(admin, 'post', '/admin/announcements', {
      ...body,
      title: '草稿',
      published: false,
    });
    expect((await user.get('/api/v1/announcements').expect(200)).body.total).toBe(0);
    await write(
      admin,
      'post',
      '/admin/announcements',
      { ...body, startsAt: '2100-01-01T00:00:00+08:00', endsAt: '2099-01-01T00:00:00+08:00' },
      400,
    );
    await write(admin, 'post', '/admin/announcements', { ...body, title: '   ' }, 400);
    await expect(
      fixture.database.announcement.create({ data: { title: '   ', content: '有效正文' } }),
    ).rejects.toThrow();
  });
});
