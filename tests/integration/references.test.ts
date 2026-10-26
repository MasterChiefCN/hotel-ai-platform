import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { randomUUID, createHash } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { encryptSecret } from '../../packages/security/src';
import type { ReferenceView } from '../../packages/contracts/src/references';
import type { GenerationView } from '../../packages/contracts/src/generation';
import type { ObjectStore } from '../../packages/storage/src';
import { SecurityService } from '../../apps/api/src/modules/identity/security.service';
import { HttpException } from '@nestjs/common';

type Agent = ReturnType<typeof request.agent>;
describe('参考图：真实上传、图片输入、积分、隔离及过期清理', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    upstream: Awaited<ReturnType<typeof testUpstream>>;
  let admin: Agent, user: Agent, other: Agent;
  let userId: string,
    otherId: string,
    textId: string,
    imageId: string,
    textUpstream: string,
    imageUpstream: string;
  let engine: GenerationService['engine'];
  let png: Buffer;
  async function write(agent: Agent, path: string, body: object, status = 201, method = 'post') {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
    const req =
      method === 'delete'
        ? agent.delete(`/api/v1${path}`)
        : method === 'patch'
          ? agent.patch(`/api/v1${path}`)
          : agent.post(`/api/v1${path}`);
    return req
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  async function upload(agent = user, bytes = png, status = 201) {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
    return agent
      .post('/api/v1/generations/references')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .attach('file', bytes, { filename: 'reference.png', contentType: 'image/png' })
      .expect(status);
  }
  async function create(referenceIds: string[], modelId = textId) {
    const input = {
      modelId,
      referenceIds,
      prompt: '结合参考图介绍酒店',
      maxOutputTokens: 64,
      size: '1024x1024',
      quality: 'low',
    };
    const body = { ...input, idempotencyKey: randomUUID() };
    return { body, view: (await write(user, '/generations', body)).body as GenerationView };
  }
  beforeAll(async () => {
    png = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#2563eb' } })
      .png()
      .withMetadata()
      .toBuffer();
    upstream = await testUpstream();
    f = await testApplication({ transport: upstream.transport });
    engine = f.app.get(GenerationService).engine;
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'reference_admin', password: fixturePassword });
    userId = (
      await write(user, '/auth/register', { username: 'reference_user', password: fixturePassword })
    ).body.user.id;
    otherId = (
      await write(other, '/auth/register', {
        username: 'reference_other',
        password: fixturePassword,
      })
    ).body.user.id;
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'references',
        name: '参考图测试套餐',
        enabled: true,
        monthlyCredits: '1000000',
        priceMinor: '1500',
      })
    ).body[0];
    const order = (
      await write(user, '/billing/orders', {
        planVersionId: plan.versions[0].id,
        idempotencyKey: randomUUID(),
        acceptCalendarMonth: true,
      })
    ).body;
    await write(admin, `/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: '1500',
      reason: '参考图测试线下收款',
    });
    const providerId = randomUUID();
    await f.database.provider.create({
      data: {
        id: providerId,
        name: '参考图上游',
        enabled: true,
        baseUrl: 'https://api.example.com/v1',
        encryptedApiKey: encryptSecret(
          upstream.state.key,
          '1'.repeat(64),
          `provider:${providerId}:api-key:v1`,
        ),
      },
    });
    for (const kind of ['text', 'image-generation']) {
      const model = await f.database.providerModel.create({
        data: {
          providerId,
          upstreamId: kind,
          protocol: kind === 'text' ? 'chat_completions' : 'images_generations',
          capabilities: [kind],
          enabled: true,
          imageInput: 'auto',
        },
      });
      const platform = await f.database.platformModel.create({
        data: {
          slug: `reference-${kind}`,
          name: `参考图${kind}`,
          kind,
          enabled: true,
          routes: { create: { providerModelId: model.id, enabled: true } },
          prices: {
            create: {
              version: 1,
              effectiveAt: new Date(Date.now() - 1000),
              creditRates:
                kind === 'text'
                  ? {
                      schemaVersion: 1,
                      kind,
                      inputPerMillion: '1000000',
                      cachedInputPerMillion: '500000',
                      outputPerMillion: '2000000',
                    }
                  : {
                      schemaVersion: 2,
                      kind,
                      creditsPerImage: '5',
                    },
            },
          },
        },
      });
      if (kind === 'text') {
        textId = platform.id;
        textUpstream = model.id;
      } else {
        imageId = platform.id;
        imageUpstream = model.id;
      }
    }
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });

  it('上传完整解码、去除元数据，记录实际位置与 24 小时过期；拒绝伪造和超大文件', async () => {
    const before = Date.now();
    const ref = (await upload()).body as ReferenceView;
    expect(ref).toMatchObject({ width: 32, height: 24, contentType: 'image/png', available: true });
    expect(new Date(ref.expiresAt).getTime() - before).toBeGreaterThanOrEqual(86400000);
    const record = await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } });
    expect(record).toMatchObject({
      userId,
      storageDriver: 'local',
      retentionDays: 7,
      state: 'READY',
    });
    const bytes = await f.storage.local.get(record.objectKey, 10485760);
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();
    expect(record.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(JSON.stringify(ref)).not.toContain(record.objectKey);
    await upload(user, Buffer.from('<svg><script>alert(1)</script></svg>'), 400);
    await upload(user, Buffer.alloc(10485761), 413);
    await upload(user, Buffer.from([255, 216, 255, 0, 0, 255, 217]), 400);
  });
  it('上传保持 Origin、CSRF 和会话校验，multipart 不得用于其他写接口', async () => {
    await request(f.app.getHttpServer()).get('/api/v1/generations/references').expect(401);
    await user
      .post('/api/v1/generations/references')
      .set('Origin', 'http://localhost:3000')
      .attach('file', png, 'a.png')
      .expect(403);
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    await user
      .post('/api/v1/generations/references')
      .set('Origin', 'https://evil.example.com')
      .set('x-csrf-token', csrf)
      .attach('file', png, 'a.png')
      .expect(403);
    await user
      .post('/api/v1/generations')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .attach('file', png, 'a.png')
      .expect(403);
  });
  it('不能引用、预览或删除其他账号的参考图，数据库也拒绝跨用户请求关联', async () => {
    const ref = (await upload(other)).body as ReferenceView;
    await write(
      user,
      '/generations',
      { idempotencyKey: randomUUID(), modelId: textId, prompt: '看图', referenceIds: [ref.id] },
      400,
    );
    await user.get(`/api/v1/generations/references/${ref.id}/download`).expect(400);
    await write(user, `/generations/references/${ref.id}`, {}, 404, 'delete');
    const { view } = await create([]);
    await expect(
      f.database.requestReference.create({
        data: { requestId: view.id, referenceId: ref.id, userId, position: 0 },
      }),
    ).rejects.toThrow();
    await engine.execute(view.id);
    expect(
      (await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } })).userId,
    ).toBe(otherId);
  });
  it('本地图片以 Base64 发给看图模型，无预留并按实际 usage 结算且幂等', async () => {
    const ref = (await upload()).body as ReferenceView;
    const { body, view } = await create([ref.id]);
    expect(view.reserved).toBe('0');
    expect(
      await f.database.creditReservation.findUnique({ where: { requestId: view.id } }),
    ).toBeNull();
    const before = upstream.state.calls.length;
    await Promise.all([engine.execute(view.id), engine.execute(view.id)]);
    const call = upstream.state.calls.at(-1)!;
    expect(call.endpoint).toBe('chat/completions');
    const messages = call.body!.messages as {
      content: { type: string; image_url?: { url: string } }[];
    }[];
    expect(messages[0]!.content[1]!.image_url!.url).toMatch(/^data:image\/png;base64,/);
    expect(upstream.state.calls.length - before).toBe(1);
    expect(await engine.view(view.id, userId)).toMatchObject({
      status: 'SUCCEEDED',
      charged: '17',
      references: [{ id: ref.id, available: true }],
    });
    expect((await write(user, '/generations', body)).body.id).toBe(view.id);
    const record = await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } });
    expect(record.expiresAt.getTime() - Date.now()).toBeGreaterThan(7 * 86400000 - 3000);
  });
  it('公开 CDN 模式只发送公开 URL，未读取原图或追加签名', async () => {
    const ref = (await upload()).body as ReferenceView;
    const get = vi.fn(async () => Buffer.alloc(0));
    vi.spyOn(f.storage, 'forAsset').mockResolvedValue({
      publicDownloads: true,
      signedDownloadUrl: async (key) => `https://cdn.example.com/${key}`,
      get,
      put: vi.fn(),
      delete: vi.fn(),
    });
    const { view } = await create([ref.id]);
    await engine.execute(view.id);
    const messages = upstream.state.calls.at(-1)!.body!.messages as {
      content: { image_url?: { url: string } }[];
    }[];
    const url = messages[0]!.content[1]!.image_url!.url;
    expect(url).toMatch(/^https:\/\/cdn.example.com\/.+\/references\/.+\.png$/);
    expect(url).not.toContain('?');
    expect(get).not.toHaveBeenCalled();
    expect((await user.get(`/api/v1/generations/references/${ref.id}/download`)).body).toEqual({
      url,
      expiresIn: null,
    });
  });
  it('图片编辑 JSON 和 multipart 均传入真实图片，与文生图使用同一张数单价；无参考图仍文生图', async () => {
    const ref = (await upload()).body as ReferenceView;
    const json = await create([ref.id], imageId);
    await engine.execute(json.view.id);
    expect(upstream.state.calls.at(-1)).toMatchObject({
      endpoint: 'images/edits',
      body: { images: [{ image_url: expect.stringMatching(/^data:image\/png;base64,/) }] },
    });
    expect((await engine.view(json.view.id, userId)).charged).toBe('5');
    await f.database.providerModel.update({
      where: { id: imageUpstream },
      data: { imageInput: 'multipart' },
    });
    const multipart = await create([ref.id], imageId);
    await engine.execute(multipart.view.id);
    const call = upstream.state.calls.at(-1)!;
    expect(call.endpoint).toBe('images/edits');
    expect(call.body).not.toHaveProperty('images');
    expect(call.files).toHaveLength(1);
    expect((await sharp(call.files![0]!.bytes).metadata()).width).toBe(32);
    expect(await engine.view(multipart.view.id, userId)).toMatchObject({
      status: 'SUCCEEDED',
      charged: '5',
    });
    const plain = await create([], imageId);
    await engine.execute(plain.view.id);
    expect(upstream.state.calls.at(-1)!.endpoint).toBe('images/generations');
    expect((await engine.view(plain.view.id, userId)).charged).toBe('5');
  });
  it('九张参考图在文本、图片 JSON 和 multipart 中按原顺序传输，第十张提前拒绝', async () => {
    const refs: ReferenceView[] = [];
    for (let i = 0; i < 10; i++) refs.push((await upload()).body);
    const ids = refs.slice(0, 9).map((r) => r.id);
    const before = upstream.state.calls.length;
    await write(
      user,
      '/generations',
      {
        idempotencyKey: randomUUID(),
        modelId: textId,
        prompt: '超限',
        referenceIds: refs.map((r) => r.id),
      },
      400,
    );
    expect(upstream.state.calls).toHaveLength(before);
    const text = await create(ids);
    await engine.execute(text.view.id);
    const messages = upstream.state.calls.at(-1)!.body!.messages as {
      content: { type: string }[];
    }[];
    expect(messages[0]!.content.filter((item) => item.type === 'image_url')).toHaveLength(9);
    expect(await engine.view(text.view.id, userId)).toMatchObject({
      status: 'SUCCEEDED',
      charged: '17',
    });
    const links = await f.database.requestReference.findMany({
      where: { requestId: text.view.id },
      orderBy: { position: 'asc' },
    });
    expect(links.map((r) => r.referenceId)).toEqual(ids);
    expect(links.at(-1)!.position).toBe(8);
    await expect(
      f.database.requestReference.create({
        data: { userId, requestId: text.view.id, referenceId: refs[9]!.id, position: 9 },
      }),
    ).rejects.toThrow();
    for (const mode of ['auto', 'multipart']) {
      await f.database.providerModel.update({
        where: { id: imageUpstream },
        data: { imageInput: mode },
      });
      const image = await create(ids, imageId);
      await engine.execute(image.view.id);
      const call = upstream.state.calls.at(-1)!;
      if (mode === 'auto') expect(call.body!.images).toHaveLength(9);
      else expect(call.files).toHaveLength(9);
      expect(await engine.view(image.view.id, userId)).toMatchObject({
        status: 'SUCCEEDED',
        charged: '5',
        usage: { imageCount: 1 },
      });
    }
    await f.database.providerModel.update({
      where: { id: imageUpstream },
      data: { imageInput: 'auto' },
    });
  });
  it('不支持图片、超出数量、重复 ID 和排队期间能力变化均在调用前拒绝', async () => {
    const ref = (await upload()).body as ReferenceView;
    const second = (await upload()).body as ReferenceView;
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { maxReferenceImages: 1 },
    });
    await write(
      user,
      '/generations',
      {
        idempotencyKey: randomUUID(),
        modelId: textId,
        prompt: '看图',
        referenceIds: [ref.id, second.id],
      },
      400,
    );
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { maxReferenceImages: 9 },
    });
    await write(
      user,
      '/generations',
      {
        idempotencyKey: randomUUID(),
        modelId: textId,
        prompt: '看图',
        referenceIds: [ref.id, ref.id],
      },
      400,
    );
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { imageInput: 'none' },
    });
    await write(
      user,
      '/generations',
      { idempotencyKey: randomUUID(), modelId: textId, prompt: '看图', referenceIds: [ref.id] },
      400,
    );
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { imageInput: 'auto' },
    });
    const { view } = await create([ref.id]);
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { imageInput: 'base64' },
    });
    const count = upstream.state.calls.length;
    await engine.execute(view.id);
    expect(upstream.state.calls).toHaveLength(count);
    expect(await engine.view(view.id, userId)).toMatchObject({ status: 'FAILED', charged: '0' });
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { imageInput: 'auto' },
    });
  });
  it('过期清理保护排队/执行请求，完成后延长保留期；清理不删除生成结果', async () => {
    const ref = (await upload()).body as ReferenceView;
    const { view } = await create([ref.id], imageId);
    await f.database.referenceImage.update({
      where: { id: ref.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await engine.references.cleanup();
    expect(
      (await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } })).state,
    ).toBe('READY');
    await write(user, `/generations/references/${ref.id}`, {}, 409, 'delete');
    await engine.execute(view.id);
    const completed = await engine.view(view.id, userId);
    expect(completed.status).toBe('SUCCEEDED');
    await expect(
      f.database.requestReference.delete({
        where: { requestId_referenceId: { requestId: view.id, referenceId: ref.id } },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.referenceImage.update({ where: { id: ref.id }, data: { sha256: 'b'.repeat(64) } }),
    ).rejects.toThrow();
    expect(completed.references[0]!.available).toBe(true);
    await f.database.referenceImage.update({
      where: { id: ref.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await Promise.all([engine.references.cleanup(), engine.references.cleanup()]);
    const record = await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } });
    expect(record.state).toBe('DELETED');
    await expect(f.storage.local.get(record.objectKey, 10485760)).rejects.toThrow();
    expect((await engine.view(view.id, userId)).references[0]!.available).toBe(false);
    expect(await engine.asset(completed.assets[0]!.id, userId)).toHaveProperty('url');
    await write(
      user,
      '/generations',
      { idempotencyKey: randomUUID(), modelId: textId, prompt: '看图', referenceIds: [ref.id] },
      400,
    );
    await expect(
      f.database.referenceImage.update({
        where: { id: ref.id },
        data: { state: 'READY', deletedAt: null },
      }),
    ).rejects.toThrow();
  });
  it('清理已经认领后不能重新绑定，删除失败会重试，保留元数据', async () => {
    const ref = (await upload()).body as ReferenceView;
    await write(user, `/generations/references/${ref.id}`, {}, 200, 'delete');
    const store = await f.storage.forAsset(
      await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } }),
    );
    const remove = vi
      .fn()
      .mockRejectedValueOnce(new Error('fixture-secret'))
      .mockResolvedValue(undefined);
    vi.spyOn(f.storage, 'forAsset').mockResolvedValue({ ...store, delete: remove } as ObjectStore);
    const now = new Date();
    await engine.references.cleanup(now);
    expect(
      await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } }),
    ).toMatchObject({ state: 'DELETING', cleanupError: 'CLEANUP_RETRY' });
    await write(
      user,
      '/generations',
      { idempotencyKey: randomUUID(), modelId: textId, prompt: '看图', referenceIds: [ref.id] },
      400,
    );
    await engine.references.cleanup(new Date(now.getTime() + 61000));
    expect(
      (await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } })).state,
    ).toBe('DELETED');
    expect(remove).toHaveBeenCalledTimes(2);
  });
  it('公开 CDN 参考图到期仅删除源文件，不读取或刷新 CDN，删除后保留元数据', async () => {
    const ref = (await upload()).body as ReferenceView;
    const original = await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } });
    await f.database.referenceImage.update({
      where: { id: ref.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const remove = vi.fn().mockResolvedValue(undefined);
    const sign = vi.fn(),
      get = vi.fn();
    vi.spyOn(f.storage, 'forAsset').mockResolvedValue({
      publicDownloads: true,
      delete: remove,
      put: vi.fn(),
      get,
      signedDownloadUrl: sign,
    });
    await engine.references.cleanup();
    expect(remove).toHaveBeenCalledWith(original.objectKey);
    expect(get).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
    expect(
      await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } }),
    ).toMatchObject({ state: 'DELETED', sha256: original.sha256, userId });
  });
  it('保留策略使用管理员会话与版本校验，无需密码确认，不改变既有文件期限', async () => {
    const ref = (await upload()).body as ReferenceView;
    const settings = (await admin.get('/api/v1/admin/storage')).body;
    const body = {
      revision: settings.revision,

      referenceRetentionDays: 1,
    };
    await write(user, '/admin/storage/references', body, 403);
    await write(admin, '/admin/storage/references', { ...body, referenceRetentionDays: 31 }, 400);
    await write(admin, '/admin/storage/references', body);
    await write(admin, '/admin/storage/references', body, 409);
    expect(
      (
        await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } })
      ).expiresAt.toISOString(),
    ).toBe(ref.expiresAt);
    const { view } = await create([ref.id]);
    await engine.execute(view.id);
    expect(
      (await f.database.referenceImage.findUniqueOrThrow({ where: { id: ref.id } })).retentionDays,
    ).toBe(1);
    const next = (await admin.get('/api/v1/admin/storage')).body;
    await write(admin, '/admin/storage/references', {
      ...body,
      revision: next.revision,
      referenceRetentionDays: 7,
    });
    await expect(
      f.database.storageSettings.update({
        where: { id: 'default' },
        data: { referenceRetentionDays: 0 },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.providerModel.update({
        where: { id: textUpstream },
        data: { imageInput: 'multipart' },
      }),
    ).rejects.toThrow();
  });
  it('上传写入失败仍保留位置供清理，用户配额在并发上传前预留', async () => {
    const put = vi.fn().mockRejectedValue(new Error('network-secret'));
    vi.spyOn(f.storage, 'forWrite').mockResolvedValue({
      driver: 'local',
      bucket: 'local',
      region: 'local',
      prefix: 'hotel-ai',
      store: { put, delete: vi.fn(), signedDownloadUrl: vi.fn() },
    });
    await upload(user, png, 502);
    const failed = await f.database.referenceImage.findFirstOrThrow({
      where: { userId, state: 'UPLOADING' },
    });
    expect(failed.cleanupError).toBe('UPLOAD_FAILED');
    expect(failed.expiresAt <= new Date()).toBe(true);
    vi.restoreAllMocks();
    await engine.references.cleanup();
    expect(
      (await f.database.referenceImage.findUniqueOrThrow({ where: { id: failed.id } })).state,
    ).toBe('DELETED');
    const ids = Array.from({ length: 50 }, () => randomUUID());
    await f.database.referenceImage.createMany({
      data: ids.map((id) => ({
        id,
        userId: otherId,
        state: 'READY',
        storageDriver: 'local',
        bucket: 'local',
        region: 'local',
        objectKey: `hotel-ai/users/${otherId}/references/${id}.png`,
        contentType: 'image/png',
        sizeBytes: 10485760n,
        width: 32,
        height: 24,
        sha256: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 86400000),
      })),
    });
    await upload(other, png, 429);
    await f.database.referenceImage.updateMany({
      where: { id: { in: ids } },
      data: { state: 'DELETED', deletedAt: new Date() },
    });
  });
  it('超过上传频率时在解析 multipart 前拒绝，不调用图片解码或存储', async () => {
    const security = f.app.get(SecurityService);
    const original = security.limit.bind(security);
    vi.spyOn(security, 'limit').mockImplementation(async (scope, ...args) => {
      if (scope === 'reference-upload') throw new HttpException('操作过于频繁', 429);
      return original(scope, ...args);
    });
    const action = vi.spyOn(engine.references, 'upload');
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    await user
      .post('/api/v1/generations/references')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .set('Content-Type', 'multipart/form-data; boundary=invalid-fixture')
      .send('not-a-valid-multipart-body')
      .expect(429);
    expect(action).not.toHaveBeenCalled();
  });
});
