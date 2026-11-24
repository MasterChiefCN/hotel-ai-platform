import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import COS from 'cos-nodejs-sdk-v5';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';
import { fixturePng } from '../support/upstream';
import { AnnouncementImageCleanup } from '../../packages/announcements/src/cleanup';
import {
  announcementDocument,
  announcementFromText,
  type AnnouncementBody,
} from '../../packages/contracts/src/announcements';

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
  async function upload(client = admin, status = 201, bytes = Buffer.from(fixturePng, 'base64')) {
    const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
    return client
      .post('/api/v1/admin/announcements/assets')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .attach('file', bytes, { filename: 'information.png', contentType: 'image/png' })
      .expect(status);
  }
  beforeAll(async () => {
    fixture = await testApplication();
    admin = request.agent(fixture.app.getHttpServer());
    user = request.agent(fixture.app.getHttpServer());
    const setup = await write(admin, 'post', '/auth/setup', {
      username: 'announcement_admin',
      password: fixturePassword,
    });
    await fixture.fillRateLimit('reference-upload', setup.body.user.id, 60);
    await write(user, 'post', '/auth/register', {
      username: 'announcement_user',
      password: fixturePassword,
    });
  });
  afterAll(async () => {
    await fixture?.close();
  });

  it('图文正文按顺序保存，图片跟随发布窗口授权，重开和撤下不暴露草稿图片', async () => {
    await upload(user, 403);
    await admin
      .post('/api/v1/admin/announcements/assets')
      .attach('file', Buffer.from(fixturePng, 'base64'), 'test.png')
      .expect(403);
    await upload(admin, 400, Buffer.from('<script>alert(1)</script>'));
    const first = (await upload()).body.id as string;
    const second = (await upload()).body.id as string;
    const blocks = [
      { type: 'text', text: '第一段\n<b>只作为文字</b>' },
      { type: 'image', assetId: first, caption: '平台截图' },
      { type: 'text', text: '第二段' },
      { type: 'image', assetId: second, caption: '' },
    ];
    const value = {
      ...body,
      channel: 'OTA',
      platform: 'ctrip',
      content: '由服务端重建摘要',
      body: blocks,
      published: false,
    };
    const created = (await write(admin, 'post', '/admin/announcements', value)).body;
    const imagePath = `/api/v1/announcements/${created.id}/images/${first}`;
    expect(created.body).toEqual(announcementDocument(blocks));
    expect(created.content).toBe('第一段\n<b>只作为文字</b>\n平台截图\n第二段');
    expect(
      await fixture.database.announcementImage.count({ where: { announcementId: created.id } }),
    ).toBe(2);
    await request(fixture.app.getHttpServer()).get(imagePath).expect(401);
    await user.get(`/api/v1/admin/announcements/assets/${first}`).expect(403);
    await admin
      .get(`/api/v1/admin/announcements/assets/${first}`)
      .expect(200)
      .expect('Content-Type', /image\/png/);
    await user.get(imagePath).expect(404);
    const reopened = (
      await admin.get('/api/v1/admin/announcements?channel=OTA').expect(200)
    ).body.items.find((a: { id: string }) => a.id === created.id);
    expect(reopened.body).toEqual(announcementDocument(blocks));
    await write(admin, 'patch', `/admin/announcements/${created.id}`, { published: true });
    expect(
      (await user.get(`/api/v1/announcements/${created.id}?channel=OTA`).expect(200)).body.body,
    ).toEqual(announcementDocument(blocks));
    const image = await user
      .get(imagePath)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(Buffer.isBuffer(image.body) && image.body.length > 0).toBe(true);
    await user.get(`/api/v1/announcements/${randomUUID()}/images/${first}`).expect(404);
    for (const window of [
      { startsAt: '2100-01-01T00:00:00Z', endsAt: null },
      { startsAt: null, endsAt: '2000-01-01T00:00:00Z' },
      { startsAt: null, endsAt: null, published: false },
    ]) {
      await write(admin, 'patch', `/admin/announcements/${created.id}`, window);
      await user.get(imagePath).expect(404);
    }
    await write(admin, 'patch', `/admin/announcements/${created.id}`, {
      body: [blocks[2], blocks[1]],
      published: true,
    });
    await user.get(imagePath).expect(200);
    await user.get(`/api/v1/announcements/${created.id}/images/${second}`).expect(404);
    await write(admin, 'delete', `/admin/announcements/${created.id}`);
    await user.get(imagePath).expect(404);
    expect(
      await fixture.database.announcementImage.count({ where: { announcementId: created.id } }),
    ).toBe(0);
    expect(await fixture.database.material.count()).toBe(0);
    expect(await fixture.database.aiRequest.count()).toBe(0);
  });

  it('图文校验拒绝不存在或失败的图片、外链和HTML节点；20张与5000字边界有效', async () => {
    const image = (await upload()).body.id as string;
    const value = {
      ...body,
      channel: 'OTA',
      platform: 'all',
      body: [{ type: 'image', assetId: image, caption: '' }],
    };
    for (const blocks of [
      [],
      [{ type: 'text', text: '  ' }],
      [{ type: 'html', html: '<img onerror=alert(1)>' }],
      [{ type: 'image', assetId: randomUUID(), caption: '' }],
      [{ type: 'image', assetId: image, caption: '', url: 'https://example.com/image.png' }],
      Array.from({ length: 21 }, () => value.body[0]),
      [{ type: 'text', text: '字'.repeat(5001) }],
    ])
      await write(admin, 'post', '/admin/announcements', { ...value, body: blocks }, 400);
    const system = (
      await write(admin, 'post', '/admin/announcements', {
        ...value,
        channel: 'SYSTEM',
        platform: null,
      })
    ).body;
    await user.get(`/api/v1/announcements/${system.id}/images/${image}`).expect(200);
    await write(admin, 'delete', `/admin/announcements/${system.id}`);
    await fixture.database.announcementAsset.update({
      where: { id: image },
      data: { state: 'FAILED' },
    });
    await write(admin, 'post', '/admin/announcements', value, 400);
    await fixture.database.announcementAsset.update({
      where: { id: image },
      data: { state: 'READY' },
    });
    const valid = [
      { type: 'text', text: '字'.repeat(5000) },
      ...Array.from({ length: 20 }, () => value.body[0]),
    ];
    const created = (await write(admin, 'post', '/admin/announcements', { ...value, body: valid }))
      .body;
    expect(created.body).toEqual(announcementDocument(valid));
    expect(created.content).toHaveLength(5000);
    await write(admin, 'delete', `/admin/announcements/${created.id}`);
    const imageOnly = (
      await write(admin, 'post', '/admin/announcements', {
        ...value,
        body: [{ type: 'text', text: ' \n ' }, value.body[0]],
      })
    ).body;
    expect(imageOnly.content).toBe('图片信息');
    await write(admin, 'delete', `/admin/announcements/${imageOnly.id}`);
  });

  it('两栏目富文本保存与重开保留格式和嵌套图片，摘要由服务端提取，部分更新保护正文', async () => {
    const assetId = (await upload()).body.id as string;
    const document: AnnouncementBody = {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 2, textAlign: 'center' },
            content: [{ type: 'text', text: '图文标题' }],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: '正文重点',
                marks: [
                  { type: 'bold' },
                  { type: 'italic' },
                  { type: 'underline' },
                  { type: 'textStyle', attrs: { color: '#2563eb' } },
                  {
                    type: 'link',
                    attrs: {
                      href: 'https://example.com',
                      title: null,
                      target: '_blank',
                      rel: 'noopener noreferrer nofollow',
                      class: null,
                    },
                  },
                ],
              },
            ],
          },
          {
            type: 'blockquote',
            content: [
              {
                type: 'image',
                attrs: { assetId, width: 75, align: 'right', caption: '插图说明', alt: '替代文字' },
              },
            ],
          },
        ],
      },
    };
    for (const channel of ['SYSTEM', 'OTA']) {
      const created = (
        await write(admin, 'post', '/admin/announcements', {
          ...body,
          channel,
          platform: channel === 'OTA' ? 'all' : null,
          body: document,
          content: '客户端伪造摘要',
        })
      ).body;
      expect(created.body).toEqual(document);
      expect(created.content).toBe('图文标题\n正文重点\n插图说明');
      expect(
        (await user.get(`/api/v1/announcements/${created.id}?channel=${channel}`).expect(200)).body
          .body,
      ).toEqual(document);
      await user.get(`/api/v1/announcements/${created.id}/images/${assetId}`).expect(200);
      await write(admin, 'patch', `/admin/announcements/${created.id}`, {
        title: '只修改标题',
        pinned: true,
      });
      expect(
        (await user.get(`/api/v1/announcements/${created.id}?channel=${channel}`).expect(200)).body
          .body,
      ).toEqual(document);
      await write(admin, 'patch', `/admin/announcements/${created.id}`, { published: false });
      await user.get(`/api/v1/announcements/${created.id}/images/${assetId}`).expect(404);
      await write(admin, 'delete', `/admin/announcements/${created.id}`);
    }
    for (const invalid of [
      { ...document, schemaVersion: 2 },
      {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: '危险链接',
                  marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
                },
              ],
            },
          ],
        },
      },
      {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          content: [
            {
              type: 'image',
              attrs: {
                assetId,
                caption: '',
                alt: '',
                width: 100,
                align: 'center',
                url: 'https://external/image.png',
              },
            },
          ],
        },
      },
    ])
      await write(admin, 'post', '/admin/announcements', { ...body, body: invalid }, 400);
    const plain = (await write(admin, 'post', '/admin/announcements', body)).body;
    expect(plain.body).toEqual(announcementFromText(body.content));
    const legacyEdit = (
      await write(admin, 'patch', `/admin/announcements/${plain.id}`, {
        content: '旧接口修改正文\n保留换行',
      })
    ).body;
    expect(legacyEdit.body).toEqual(announcementFromText('旧接口修改正文\n保留换行'));
    expect(legacyEdit.content).toBe('旧接口修改正文\n保留换行');
    await write(admin, 'delete', `/admin/announcements/${plain.id}`);
  });

  it('Worker 自动清理超24小时无引用图片，重试存储失败并保护正在编辑及已保存的图片', async () => {
    const put = vi
      .spyOn(fixture.storage.local, 'put')
      .mockRejectedValueOnce(new Error('disk unavailable'));
    await upload(admin, 400);
    put.mockRestore();
    expect(
      await fixture.database.announcementAsset.count({ where: { state: 'FAILED' } }),
    ).toBeGreaterThan(0);
    const stale = (await upload()).body.id as string;
    const retained = (await upload()).body.id as string;
    const draftAsset = (await upload()).body.id as string;
    const editing = (await upload()).body.id as string;
    const created = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        channel: 'OTA',
        platform: 'all',
        body: [{ type: 'image', assetId: retained, caption: '' }],
      })
    ).body;
    const draft = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        published: false,
        body: [{ type: 'image', assetId: draftAsset, caption: '' }],
      })
    ).body;
    await fixture.database.announcementAsset.updateMany({
      where: { id: { in: [stale, retained, draftAsset] } },
      data: { createdAt: new Date(Date.now() - 2 * 86400000) },
    });
    const original = await fixture.database.announcementAsset.findUniqueOrThrow({
      where: { id: stale },
    });
    const cleanup = new AnnouncementImageCleanup(fixture.database, fixture.storage);
    const remove = vi
      .spyOn(fixture.storage.local, 'delete')
      .mockRejectedValueOnce(new Error('disk unavailable'));
    try {
      expect(await cleanup.maintain()).toEqual({ failed: 1 });
      expect(remove).toHaveBeenCalledExactlyOnceWith(original.objectKey);
      expect(
        await fixture.database.announcementAsset.findUnique({ where: { id: stale } }),
      ).toMatchObject({ state: 'DELETING', objectKey: original.objectKey });
    } finally {
      remove.mockRestore();
    }
    expect(await cleanup.maintain()).toEqual({ failed: 0 });
    expect(
      await fixture.database.announcementAsset.findUnique({ where: { id: stale } }),
    ).toBeNull();
    await expect(fixture.storage.local.get(original.objectKey, 1024)).rejects.toThrow();
    await user.get(`/api/v1/announcements/${created.id}/images/${retained}`).expect(200);
    await admin.get(`/api/v1/admin/announcements/assets/${draftAsset}`).expect(200);
    await admin.get(`/api/v1/admin/announcements/assets/${editing}`).expect(200);
    await write(admin, 'delete', `/admin/announcements/${created.id}`);
    await write(admin, 'delete', `/admin/announcements/${draft.id}`);
    expect(await cleanup.maintain()).toEqual({ failed: 0 });
    await admin.get(`/api/v1/admin/announcements/assets/${draftAsset}`).expect(404);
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

  it('用户端支持安全关键词检索、置顶/配图筛选、页长校验及有效窗口内上下篇导航', async () => {
    const assetId = (await upload()).body.id as string;
    const pinnedWithImg = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        title: 'Pinned 图文升级指南',
        pinned: true,
        body: [
          { type: 'text', text: '包含关键关键词 AlphaFeature。' },
          { type: 'image', assetId, caption: '配图' },
        ],
      })
    ).body;
    const regularNew = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        title: '常规最新动态 AlphaFeature',
        content: '普通公告正文',
        pinned: false,
      })
    ).body;
    const regularOlder = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        title: '更早历史通知',
        content: '早期记录内容',
        pinned: false,
      })
    ).body;
    const draftSecret = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        title: '机密草稿 AlphaFeature',
        content: '不应出现在用户端检索',
        published: false,
      })
    ).body;
    const expiredSecret = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        title: '已过期 AlphaFeature',
        endsAt: '2000-01-01T00:00:00Z',
      })
    ).body;
    const otaSecret = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        channel: 'OTA',
        platform: 'ctrip',
        title: 'OTA 专属 AlphaFeature',
      })
    ).body;

    // 精确固定时间顺序以稳定验证相邻导航与排序
    await fixture.database.announcement.update({
      where: { id: pinnedWithImg.id },
      data: { publishedAt: new Date('2026-11-10T10:00:00Z') },
    });
    await fixture.database.announcement.update({
      where: { id: regularNew.id },
      data: { publishedAt: new Date('2026-11-15T10:00:00Z') },
    });
    await fixture.database.announcement.update({
      where: { id: regularOlder.id },
      data: { publishedAt: new Date('2026-11-05T10:00:00Z') },
    });

    const full = (await user.get('/api/v1/announcements?pageSize=20').expect(200)).body;
    expect(full.pageSize).toBe(20);
    expect(full.total).toBe(3);
    expect(full.totalAll).toBe(3);
    expect(full.pinnedCount).toBe(1);
    expect(full.withImagesCount).toBe(1);
    expect(full.items.map((x: { id: string }) => x.id)).toEqual([
      pinnedWithImg.id,
      regularNew.id,
      regularOlder.id,
    ]);

    const searched = (await user.get('/api/v1/announcements?search=alphafeature').expect(200)).body;
    expect(searched.items.map((x: { id: string }) => x.id)).toEqual([
      pinnedWithImg.id,
      regularNew.id,
    ]);
    expect(searched.totalAll).toBe(2);
    expect(searched.pinnedCount).toBe(1);
    expect(searched.withImagesCount).toBe(1);

    const pinnedOnly = (await user.get('/api/v1/announcements?filter=pinned').expect(200)).body;
    expect(pinnedOnly.items.map((x: { id: string }) => x.id)).toEqual([pinnedWithImg.id]);
    expect(pinnedOnly.totalAll).toBe(3);

    const imagesOnly = (await user.get('/api/v1/announcements?filter=images').expect(200)).body;
    expect(imagesOnly.items.map((x: { id: string }) => x.id)).toEqual([pinnedWithImg.id]);

    await user.get('/api/v1/announcements?pageSize=15').expect(400);
    await user.get('/api/v1/announcements?filter=unread').expect(400);

    const firstDetail = (await user.get(`/api/v1/announcements/${pinnedWithImg.id}`).expect(200))
      .body;
    expect(firstDetail.adjacent.prev).toBeNull();
    expect(firstDetail.adjacent.next?.id).toBe(regularNew.id);

    const middleDetail = (await user.get(`/api/v1/announcements/${regularNew.id}`).expect(200))
      .body;
    expect(middleDetail.adjacent.prev?.id).toBe(pinnedWithImg.id);
    expect(middleDetail.adjacent.next?.id).toBe(regularOlder.id);

    const lastDetail = (await user.get(`/api/v1/announcements/${regularOlder.id}`).expect(200))
      .body;
    expect(lastDetail.adjacent.prev?.id).toBe(regularNew.id);
    expect(lastDetail.adjacent.next).toBeNull();

    for (const id of [
      pinnedWithImg.id,
      regularNew.id,
      regularOlder.id,
      draftSecret.id,
      expiredSecret.id,
      otaSecret.id,
    ]) {
      await write(admin, 'delete', `/admin/announcements/${id}`);
    }
  });

  it('OTA平台信息支持按平台筛选、关键词检索及同栏目上下篇切换', async () => {
    const ctripDoc = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        channel: 'OTA',
        platform: 'ctrip',
        title: '携程规则微调 BetaGuide',
        content: '携程申诉举证说明。',
        pinned: true,
      })
    ).body;
    const generalDoc = (
      await write(admin, 'post', '/admin/announcements', {
        ...body,
        channel: 'OTA',
        platform: 'all',
        title: '全平台通用通知 GammaGuide',
        content: '适用于携程、美团等全渠道。',
        pinned: true,
      })
    ).body;
    await fixture.database.announcement.update({
      where: { id: ctripDoc.id },
      data: { publishedAt: new Date('2090-01-02T00:00:00Z') },
    });
    await fixture.database.announcement.update({
      where: { id: generalDoc.id },
      data: { publishedAt: new Date('2090-01-01T00:00:00Z') },
    });
    const ctripList = (
      await user.get('/api/v1/announcements?channel=OTA&platform=ctrip').expect(200)
    ).body;
    expect(ctripList.items.map((x: { id: string }) => x.id)).toEqual([ctripDoc.id]);
    const generalList = (
      await user.get('/api/v1/announcements?channel=OTA&platform=all&pageSize=20').expect(200)
    ).body;
    expect(generalList.items.every((x: { platform: string }) => x.platform === 'all')).toBe(true);
    expect(generalList.items.map((x: { id: string }) => x.id)).toContain(generalDoc.id);
    expect(generalList.items.map((x: { id: string }) => x.id)).not.toContain(ctripDoc.id);
    const searchGeneral = (
      await user.get('/api/v1/announcements?channel=OTA&platform=all&search=GammaGuide').expect(200)
    ).body;
    expect(searchGeneral.items.map((x: { id: string }) => x.id)).toEqual([generalDoc.id]);
    const searchCtrip = (
      await user
        .get('/api/v1/announcements?channel=OTA&platform=ctrip&search=betaguide')
        .expect(200)
    ).body;
    expect(searchCtrip.total).toBe(1);
    await user.get('/api/v1/announcements?channel=OTA&platform=invalid').expect(400);
    const detail = (await user.get(`/api/v1/announcements/${ctripDoc.id}?channel=OTA`).expect(200))
      .body;
    expect(detail.adjacent.prev).toBeNull();
    expect(detail.adjacent.next?.id).toBe(generalDoc.id);
    await write(admin, 'delete', `/admin/announcements/${ctripDoc.id}`);
    await write(admin, 'delete', `/admin/announcements/${generalDoc.id}`);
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

  it('启用 COS 后可上传、按公告权限读取、生成公开 CDN 链接及清理正文图片', async () => {
    const storageSettings = await fixture.database.storageSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    const objects = new Map<string, Buffer>();
    const response = { statusCode: 200, headers: {}, ETag: 'test-etag' };
    const acl = vi.spyOn(COS.prototype, 'getBucketAcl').mockResolvedValue({
      ACL: 'private',
      GrantRead: '',
      GrantWrite: '',
      GrantReadAcp: '',
      GrantWriteAcp: '',
      GrantFullControl: '',
      Owner: { ID: 'test-owner' },
      Grants: [],
    });
    const put = vi.spyOn(COS.prototype, 'putObject').mockImplementation(async ({ Key, Body }) => {
      if (!Buffer.isBuffer(Body)) throw new Error('Expected image or probe bytes');
      objects.set(Key, Buffer.from(Body));
      return { ...response, Location: `cos.example.com/${Key}` };
    });
    const get = vi.spyOn(COS.prototype, 'getObject').mockImplementation(async ({ Key, Output }) => {
      const bytes = objects.get(Key);
      if (!bytes) throw new Error('COS object not found');
      if (Output instanceof Writable) Output.end(bytes);
      return { ...response, Body: bytes };
    });
    const remove = vi.spyOn(COS.prototype, 'deleteObject').mockImplementation(async ({ Key }) => {
      objects.delete(Key);
      return { statusCode: 204, headers: {} };
    });
    async function storageChange(path: string, change: object = {}) {
      const { revision } = (await admin.get('/api/v1/admin/storage').expect(200)).body;
      return write(admin, 'post', path, { revision, ...change });
    }

    try {
      await storageChange('/admin/storage', {
        enabled: false,
        configuration: {
          bucket: 'announcement-assets-1250000000',
          region: 'ap-guangzhou',
          endpoint: 'https://cos.example.com',
          cdnDomain: 'https://cdn.example.com',
          prefix: 'test-platform',
          signedUrlTtlSeconds: 300,
        },
        credentials: { secretId: 'fake-id', secretKey: 'fake-secret' },
      });
      await storageChange('/admin/storage/test');
      await storageChange('/admin/storage', { enabled: true });

      const assetId = (await upload()).body.id as string;
      const asset = await fixture.database.announcementAsset.findUniqueOrThrow({
        where: { id: assetId },
      });
      expect(asset).toMatchObject({ storageDriver: 'cos', state: 'READY' });
      expect(asset.objectKey).toMatch(/^test-platform\/announcements\/[0-9a-f-]+\.png$/);
      expect(asset.objectKey).not.toContain(assetId);
      expect(put).toHaveBeenCalledWith(
        expect.objectContaining({ Key: asset.objectKey, Domain: 'cos.example.com' }),
      );
      await expect(
        (await fixture.storage.forAsset(asset)).signedDownloadUrl(asset.objectKey),
      ).resolves.toBe(`https://cdn.example.com/${asset.objectKey}`);
      const preview = await admin.get(`/api/v1/admin/announcements/assets/${assetId}`).expect(200);
      expect(preview.body).toEqual(objects.get(asset.objectKey));

      const created = (
        await write(admin, 'post', '/admin/announcements', {
          ...body,
          published: false,
          body: [{ type: 'image', assetId, caption: '' }],
        })
      ).body;
      const path = `/api/v1/announcements/${created.id}/images/${assetId}`;
      await user.get(path).expect(404);
      await write(admin, 'patch', `/admin/announcements/${created.id}`, { published: true });
      const image = await user.get(path).expect(200).expect('Cache-Control', 'private, no-store');
      expect(image.body).toEqual(preview.body);
      expect(get).toHaveBeenCalledWith(
        expect.objectContaining({ Key: asset.objectKey, Domain: 'cos.example.com' }),
      );
      await write(admin, 'delete', `/admin/announcements/${created.id}`);
      await user.get(path).expect(404);
      await fixture.database.announcementAsset.update({
        where: { id: assetId },
        data: { createdAt: new Date(Date.now() - 2 * 86400000) },
      });
      await storageChange('/admin/storage', { enabled: false });
      const cleanup = new AnnouncementImageCleanup(fixture.database, fixture.storage);
      expect(await cleanup.maintain()).toEqual({ failed: 0 });
      expect(objects.has(asset.objectKey)).toBe(false);
      expect(remove).toHaveBeenCalledWith(
        expect.objectContaining({ Key: asset.objectKey, Domain: 'cos.example.com' }),
      );
      expect(await fixture.database.announcementAsset.findUnique({ where: { id: assetId } })).toBe(
        null,
      );
    } finally {
      acl.mockRestore();
      put.mockRestore();
      get.mockRestore();
      remove.mockRestore();
      await fixture.database.storageSettings.update({
        where: { id: 'default' },
        data: storageSettings,
      });
    }
  });
});
