import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  type AdminVisualTemplate,
  type VisualCatalog,
  type VisualCoverSlot,
} from '../../packages/contracts/src/visual-factory';
import { testApplication, fixturePassword } from '../support/application';
type Agent = ReturnType<typeof request.agent>;
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const png = (width: number, height: number, red: number) =>
  sharp({
    create: { width, height, channels: 3, background: { r: red, g: 40, b: 200 } },
  })
    .png()
    .toBuffer();
describe('视图工厂：卡面修前／修后图即时换图，不进版本序列', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    admin: Agent,
    adminId: string,
    outsider: Agent,
    id = '';
  const key = async (slot: VisualCoverSlot) => {
    const t = await f.database.visualTemplate.findUniqueOrThrow({ where: { id } });
    return (slot === 'before' ? t.coverBeforeKey : t.coverAfterKey)!;
  };
  async function write(agent: Agent, path: string, body: object, status = 201) {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken as string;
    return (
      await agent
        .post('/api/v1' + path)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send(body)
        .expect(status)
    ).body;
  }
  async function card(): Promise<AdminVisualTemplate> {
    const rows = (await admin.get('/api/v1/admin/visual-factory/templates').expect(200))
      .body as AdminVisualTemplate[];
    return rows.find((t) => t.key === 'room-daylight')!;
  }
  /** 用户卡片墙上的地址：每次读列表现签，所以只有路径里的 key 是稳定的。 */
  async function wall() {
    const catalog = (await admin.get('/api/v1/visual-factory/templates').expect(200))
      .body as VisualCatalog;
    return catalog.templates.find((t) => t.key === 'room-daylight')!;
  }
  async function upload(
    slot: VisualCoverSlot,
    file: Buffer,
    status = 201,
    revision?: number,
    templateId = id,
  ): Promise<{ body: { message?: string } }> {
    // 请求一旦发出就不能再插队：先取凭证和版本号，再串起这条 multipart 链。
    const csrf = (await admin.get('/api/v1/auth/csrf')).body.csrfToken as string,
      rev = String(revision ?? (await card()).revision);
    return admin
      .post('/api/v1/admin/visual-factory/templates/' + templateId + '/covers/' + slot)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .field('revision', rev)
      .attach('file', file, { filename: 'cover.png', contentType: 'image/png' })
      .expect(status);
  }
  async function clear(slot: VisualCoverSlot, status = 200, revision?: number) {
    const csrf = (await admin.get('/api/v1/auth/csrf')).body.csrfToken as string,
      rev = String(revision ?? (await card()).revision);
    await admin
      .delete('/api/v1/admin/visual-factory/templates/' + id + '/covers/' + slot)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .query({ revision: rev })
      .send({})
      .expect(status);
  }
  const stored = async (slot: VisualCoverSlot) => f.storage.local.get(await key(slot), 20_000_000);
  const signedKey = (url?: string | null) =>
    new URL('http://x' + (url ?? '')).searchParams.get('key');
  beforeAll(async () => {
    f = await testApplication();
    admin = request.agent(f.app.getHttpServer());
    outsider = request.agent(f.app.getHttpServer());
    adminId = (
      await write(admin, '/auth/setup', { username: 'cover_admin', password: fixturePassword })
    ).user.id;
    await write(outsider, '/auth/register', {
      username: 'cover_user',
      password: fixturePassword,
    });
    id = (await card()).id;
  });
  afterAll(async () => {
    await f?.close();
  });
  it('旧位置模板从前后台清单移除，也不能重新启用；原版本仍保留', async () => {
    const retired = ['room-guest', 'room-lobby', 'room-facade'];
    const listed = (await admin.get('/api/v1/admin/visual-factory/templates').expect(200))
      .body as AdminVisualTemplate[];
    const catalog = (await admin.get('/api/v1/visual-factory/templates').expect(200))
      .body as VisualCatalog;
    expect(listed.filter((t) => t.scene === 'room')).toHaveLength(8);
    expect(listed.some((t) => retired.includes(t.key))).toBe(false);
    expect(catalog.templates.some((t) => retired.includes(t.key))).toBe(false);
    const rows = await f.database.visualTemplate.findMany({
      where: { key: { in: retired } },
      include: { versions: true },
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.versions.length).toBeGreaterThan(0);
      const csrf = (await admin.get('/api/v1/auth/csrf')).body.csrfToken as string;
      await admin
        .patch('/api/v1/admin/visual-factory/templates/' + row.id)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send({ revision: row.revision, enabled: true, sort: row.sort })
        .expect(404);
    }
  });
  it('没有上传时前台与后台都读不到卡面图地址', async () => {
    expect((await card()).covers).toEqual({ before: null, after: null });
    const shown = await wall();
    expect(shown.coverBeforeUrl).toBeNull();
    expect(shown.coverAfterUrl).toBeNull();
  });
  it('上传修前图：用户墙立刻拿到签名地址，图片按卡片比例居中裁成 700×500', async () => {
    const before = await card(),
      wide = await png(1600, 300, 220);
    const currentVersionId = (await wall()).versionId;
    const versionCount = await f.database.visualTemplateVersion.count({
      where: { templateId: id },
    });
    const response = await upload('before', wide);
    expect(response.body.message).toBeUndefined();
    const fresh = await card();
    // 换图只动头行的两个键，版本序列、生效版本与草稿都不该跟着变。
    expect(fresh.published).toEqual(before.published);
    expect(fresh.draft).toEqual(before.draft);
    expect(fresh.revision).toBe(before.revision + 1);
    const url = fresh.covers.before!;
    expect(url.startsWith('/api/v1/storage/local-download?')).toBe(true);
    expect(signedKey(url)).toBe(await key('before'));
    expect(fresh.covers.after).toBeNull();
    const shown = await wall();
    expect(shown.versionId).toBe(currentVersionId);
    expect(await f.database.visualTemplateVersion.count({ where: { templateId: id } })).toBe(
      versionCount,
    );
    expect(signedKey(shown.coverBeforeUrl)).toBe(await key('before'));
    expect(shown.coverAfterUrl).toBeNull();
    const bytes = await stored('before'),
      meta = await sharp(bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 700, 500]);
    const fetched = await admin.get(url).expect(200);
    expect(sha(fetched.body as Buffer)).toBe(sha(bytes));
  });
  it('再传同一格使用新地址，生效后删除旧对象，避免缓存旧图', async () => {
    const old = (await card()).covers.before!,
      oldBytes = await stored('before');
    await upload('before', await png(700, 700, 20));
    const fresh = await card();
    expect(signedKey(fresh.covers.before)).toBe(await key('before'));
    const bytes = await stored('before');
    expect(sha(bytes)).not.toBe(sha(oldBytes));
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 700, height: 500 });
    expect(signedKey(fresh.covers.before)).not.toBe(signedKey(old));
    await admin.get(old).expect(404);
  });
  it('修后格独立存放，不会被修前格带动', async () => {
    const before = (await card()).covers.before;
    await upload('after', await png(800, 260, 90));
    const fresh = await card();
    expect(signedKey(fresh.covers.after)).toBe(await key('after'));
    expect(signedKey(fresh.covers.before)).toBe(signedKey(before));
    expect(await sharp(await stored('after')).metadata()).toMatchObject({
      format: 'webp',
      width: 700,
      height: 500,
    });
  });
  it('非图片与超尺寸图都拒绝，而且不动已存好的卡面图', async () => {
    const kept = await stored('before'),
      revision = (await card()).revision;
    const rejected = await upload('before', Buffer.from('这不是一张图片'), 400);
    expect(rejected.body.message).toContain('卡面图');
    expect((await card()).revision).toBe(revision);
    expect(sha(await stored('before'))).toBe(sha(kept));
    await upload('before', await png(9000, 20, 250), 400);
    expect(sha(await stored('before'))).toBe(sha(kept));
  });
  it('版本号过期时拒绝，避免两个管理员相互覆盖', async () => {
    const stale = (await card()).revision - 1,
      kept = await stored('before');
    await upload('before', await png(700, 500, 130), 409, stale);
    await clear('before', 409, stale);
    expect(sha(await stored('before'))).toBe(sha(kept));
    expect((await card()).revision).toBe(stale + 1);
  });
  it('上传在落盘后遇到 revision 冲突，不改动现用图并清理自己的对象', async () => {
    const kept = await stored('before'),
      keptKey = await key('before');
    const put = f.storage.local.put.bind(f.storage.local);
    let staged = '';
    const spy = vi
      .spyOn(f.storage.local, 'put')
      .mockImplementationOnce(async (key, bytes, type) => {
        staged = key;
        await put(key, bytes, type);
        await f.database.visualTemplate.update({
          where: { id },
          data: { revision: { increment: 1 } },
        });
      });
    try {
      await upload('before', await png(700, 500, 120), 409);
      expect(await key('before')).toBe(keptKey);
      expect(sha(await stored('before'))).toBe(sha(kept));
      await expect(f.storage.local.get(staged, 20_000_000)).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
  });
  it('卡片目录不依赖当前个人素材写入存储配置，签名失败时仍返回卡片', async () => {
    const writeSpy = vi.spyOn(f.storage, 'forWrite').mockRejectedValue(new Error('配置不可用'));
    try {
      expect((await wall()).coverBeforeUrl).toBeTruthy();
    } finally {
      writeSpy.mockRestore();
    }
    const signSpy = vi
      .spyOn(f.storage.local, 'signedDownloadUrl')
      .mockRejectedValue(new Error('签名不可用'));
    try {
      expect((await wall()).coverBeforeUrl).toBeNull();
      expect((await card()).covers.before).toBeNull();
    } finally {
      signSpy.mockRestore();
    }
  });
  it('清空后回落内置示例图，对象也一并删除', async () => {
    const oldKey = await key('before');
    await clear('before');
    const fresh = await card();
    expect(fresh.covers.before).toBeNull();
    expect(fresh.covers.after).not.toBeNull();
    expect((await wall()).coverBeforeUrl).toBeNull();
    await expect(f.storage.local.get(oldKey, 20_000_000)).rejects.toThrow();
    const audit = await f.database.auditLog.findFirst({
      where: { action: 'visual.template.cover', targetId: fresh.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.detail).toMatchObject({ slot: 'before', cleared: true });
  });
  it('只有管理员能换卡面图', async () => {
    const csrf = (await outsider.get('/api/v1/auth/csrf')).body.csrfToken as string,
      rev = String((await card()).revision),
      file = await png(700, 500, 250);
    await outsider
      .post('/api/v1/admin/visual-factory/templates/' + id + '/covers/after')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .field('revision', rev)
      .attach('file', file, { filename: 'cover.png', contentType: 'image/png' })
      .expect(403);
  });
  it('按生效板块原子调整相邻卡片，同序号也能移动；草稿不改变分组', async () => {
    const first = await card();
    await write(admin, '/admin/visual-factory/templates/' + first.id + '/versions', {
      revision: first.revision,
      config: {
        ...first.published!,
        category: '外立面',
        name: '未发布的新名称',
      },
    });
    const all = (await admin.get('/api/v1/admin/visual-factory/templates').expect(200))
      .body as AdminVisualTemplate[];
    const next = all.find((t) => t.key === 'room-bedding')!;
    await f.database.visualTemplate.update({ where: { id: next.id }, data: { sort: first.sort } });
    const current = await card();
    await write(admin, '/admin/visual-factory/templates/' + id + '/reorder', {
      revision: current.revision,
      targetId: next.id,
      targetRevision: next.revision,
    });
    const order = await f.database.visualTemplate.findMany({
      where: { scene: 'room', key: { notIn: ['room-guest', 'room-lobby', 'room-facade'] } },
      orderBy: [{ sort: 'asc' }, { key: 'asc' }],
    });
    expect(order.findIndex((t) => t.id === id)).toBeLessThan(
      order.findIndex((t) => t.id === next.id),
    );
    expect((await wall()).category).toBe('客房');
    const snapshot = order.map((t) => [t.id, t.sort, t.revision]);
    await write(
      admin,
      '/admin/visual-factory/templates/' + id + '/reorder',
      {
        revision: current.revision,
        targetId: next.id,
        targetRevision: next.revision,
      },
      409,
    );
    expect(
      (
        await f.database.visualTemplate.findMany({
          where: { scene: 'room', key: { notIn: ['room-guest', 'room-lobby', 'room-facade'] } },
          orderBy: [{ sort: 'asc' }, { key: 'asc' }],
        })
      ).map((t) => [t.id, t.sort, t.revision]),
    ).toEqual(snapshot);
  });
  it('旧模板配置额度耗尽时仍可创建、上传、发布和清除示例图', async () => {
    await f.fillRateLimit('visual-config', adminId, 60);

    const path = '/admin/visual-factory/templates';
    const templateId = randomUUID();
    const existing = await card();
    const templates = (await write(admin, path, {
      id: templateId,
      scene: 'room',
      config: { ...existing.published, name: '新建动作卡片' },
    })) as AdminVisualTemplate[];
    const draft = templates.find((template) => template.id === templateId)!;
    const image = await png(700, 500, 200);
    await upload('before', image, 201, draft.revision, templateId);
    await upload('after', image, 201, draft.revision + 1, templateId);

    const revision = draft.revision + 2;
    expect(
      await f.database.visualTemplate.findUniqueOrThrow({ where: { id: templateId } }),
    ).toMatchObject({
      revision,
      enabled: false,
      coverBeforeKey: expect.any(String),
      coverAfterKey: expect.any(String),
    });
    const published = (await write(admin, path + '/' + templateId + '/publish', {
      revision,
    })) as AdminVisualTemplate[];
    expect(published.find((template) => template.id === templateId)?.published?.name).toBe(
      '新建动作卡片',
    );
    await clear('after', 200, existing.revision);
    expect((await card()).covers.after).toBeNull();
  });
});
