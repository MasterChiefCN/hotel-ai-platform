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

  it('OTA信息与系统公告独立发布，普通用户无需订阅即可阅读，撤下后详情同步隐藏', async () => {
    const system = (
      await write(admin, 'post', '/admin/announcements', { ...body, title: '全站系统通知' })
    ).body;
    const otaBody = {
      ...body,
      channel: 'OTA',
      platform: 'ctrip',
      sourceName: '平台商家公告',
      sourceUrl: 'https://example.com/ota-information',
      title: '携程功能动态',
      content: '由管理员整理并发布给酒店用户的信息。',
    };
    await write(user, 'post', '/admin/announcements', otaBody, 403);
    const created = (await write(admin, 'post', '/admin/announcements', otaBody)).body;
    expect(await fixture.database.subscription.count()).toBe(0);
    const allSystem = (await user.get('/api/v1/announcements').expect(200)).body;
    expect(allSystem.items.map((item: { id: string }) => item.id)).toEqual([system.id]);
    const ota = (await user.get('/api/v1/announcements?channel=OTA').expect(200)).body;
    expect(ota.items).toMatchObject([
      { id: created.id, platform: 'ctrip', sourceName: otaBody.sourceName },
    ]);
    expect(
      (await admin.get('/api/v1/admin/announcements?channel=OTA').expect(200)).body.total,
    ).toBe(1);
    await user.get(`/api/v1/announcements/${created.id}`).expect(404);
    await user.get(`/api/v1/announcements/${system.id}?channel=OTA`).expect(404);
    await request(fixture.app.getHttpServer())
      .get(`/api/v1/announcements/${created.id}?channel=OTA`)
      .expect(401);
    const detail = (await user.get(`/api/v1/announcements/${created.id}?channel=OTA`).expect(200))
      .body;
    expect(detail).toMatchObject(otaBody);
    await write(admin, 'patch', `/admin/announcements/${created.id}`, { published: false });
    await user.get(`/api/v1/announcements/${created.id}?channel=OTA`).expect(404);
    expect(
      (await user.get('/api/v1/announcements?channel=OTA&status=draft').expect(200)).body.total,
    ).toBe(0);
    expect(
      await fixture.database.announcement.findUnique({ where: { id: created.id } }),
    ).toMatchObject({ title: otaBody.title, content: otaBody.content, published: false });
    await write(admin, 'delete', `/admin/announcements/${system.id}`);
  });

  it('OTA草稿、未来与过期内容不能通过详情绕过展示窗口，置顶和分页只读取OTA信息', async () => {
    const ota = { ...body, channel: 'OTA', platform: 'all' };
    for (const hidden of [
      { title: 'OTA草稿', published: false },
      { title: 'OTA未来', startsAt: '2100-01-01T00:00:00Z' },
      { title: 'OTA过期', endsAt: '2000-01-01T00:00:00Z' },
    ]) {
      const item = (await write(admin, 'post', '/admin/announcements', { ...ota, ...hidden })).body;
      await user.get(`/api/v1/announcements/${item.id}?channel=OTA`).expect(404);
    }
    for (let i = 0; i < 11; i++)
      await write(admin, 'post', '/admin/announcements', {
        ...ota,
        title: `平台信息${i}`,
        pinned: i === 0,
      });
    const page = (await user.get('/api/v1/announcements?channel=OTA').expect(200)).body;
    expect(page.total).toBe(11);
    expect(page.items).toHaveLength(10);
    expect(page.items[0]).toMatchObject({ title: '平台信息0', pinned: true });
    const next = (await user.get('/api/v1/announcements?channel=OTA&page=2').expect(200)).body;
    expect(next.items).toHaveLength(1);
    expect(
      new Set([...page.items, ...next.items].map((item: { id: string }) => item.id)).size,
    ).toBe(11);
  });

  it('API与数据库约束OTA平台和来源，更新不能将内容改到其他栏目', async () => {
    const ota = { ...body, channel: 'OTA', platform: 'feizhu' };
    for (const invalid of [
      { platform: null },
      { platform: 'unknown' },
      { sourceUrl: 'javascript:alert(1)' },
      { sourceUrl: 'data:text/html,test' },
      { sourceName: '  ' },
      { startsAt: '2100-01-01T00:00:00Z', endsAt: '2099-01-01T00:00:00Z' },
    ])
      await write(admin, 'post', '/admin/announcements', { ...ota, ...invalid }, 400);
    await write(admin, 'post', '/admin/announcements', { ...body, platform: 'ctrip' }, 400);
    const created = (await write(admin, 'post', '/admin/announcements', ota)).body;
    await write(
      admin,
      'patch',
      `/admin/announcements/${created.id}`,
      { channel: 'SYSTEM', platform: null },
      400,
    );
    await user.get('/api/v1/announcements?channel=invalid').expect(400);
    for (const invalid of [
      { channel: 'OTA', platform: null },
      { channel: 'OTA', platform: 'invalid' },
      { channel: 'SYSTEM', platform: 'ctrip' },
      { channel: 'OTHER' },
      { channel: 'OTA', platform: 'ctrip', sourceUrl: 'javascript:alert(1)' },
      { channel: 'OTA', platform: 'ctrip', sourceName: '  ' },
    ]) {
      await expect(
        fixture.database.announcement.create({
          data: { title: '约束验证', content: '正文', ...invalid },
        }),
      ).rejects.toThrow();
    }
  });
});
