import { configureTestModels } from '../support/global-models';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream, fixturePng } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { encryptSecret } from '../../packages/security/src';
import type { ReferenceView } from '../../packages/contracts/src/references';
import type { GenerationView } from '../../packages/contracts/src/generation';
import type { ObjectStore } from '../../packages/storage/src';
import { SecurityService } from '../../apps/api/src/modules/identity/security.service';
import { HttpException } from '@nestjs/common';

type Agent = ReturnType<typeof request.agent>;
describe('参考图：真实上传、图片输入、积分、隔离及素材配额', () => {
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
        periodCredits: '1000000.00',
        priceMinor: '1500',
      })
    ).body[0];
    const order = (
      await write(user, '/billing/orders', {
        planVersionId: plan.versions[0].id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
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
    await configureTestModels(f.database);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });

  it('上传完整解码、去除元数据，统一入库不过期；拒绝伪造和超大文件', async () => {
    const ref = (await upload()).body as ReferenceView;
    expect(ref).toMatchObject({ width: 32, height: 24, contentType: 'image/png', available: true });
    expect(ref.expiresAt).toBeNull();
    const record = await f.database.material.findUniqueOrThrow({ where: { id: ref.id } });
    expect(record).toMatchObject({
      userId,
      state: 'READY',
    });
    const stored = await f.database.materialFile.findUniqueOrThrow({
      where: { materialId_role: { materialId: ref.id, role: 'ORIGINAL' } },
    });
    const bytes = await f.storage.local.get(stored.objectKey, 10485760);
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();
    expect(stored.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(JSON.stringify(ref)).not.toContain(stored.objectKey);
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
    await user.get(`/api/v1/generations/references/${ref.id}/download`).expect(404);
    await write(user, `/generations/references/${ref.id}`, {}, 404, 'delete');
    const { view } = await create([]);
    await expect(
      f.database.requestMaterial.create({
        data: { requestId: view.id, materialId: ref.id, userId, position: 0 },
      }),
    ).rejects.toThrow();
    await engine.execute(view.id);
    expect((await f.database.material.findUniqueOrThrow({ where: { id: ref.id } })).userId).toBe(
      otherId,
    );
  });
  it('本地图片以 Base64 发给看图模型，无预留并按实际 usage 结算且幂等', async () => {
    const ref = (await upload()).body as ReferenceView;
    const { body, view } = await create([ref.id]);
    expect(view.reserved).toBe('0.00');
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
      charged: '17.00',
      references: [{ id: ref.id, available: true }],
    });
    expect((await write(user, '/generations', body)).body.id).toBe(view.id);
    const record = await f.database.material.findUniqueOrThrow({ where: { id: ref.id } });
    expect(record.state).toBe('READY');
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
    expect(url).toMatch(/^https:\/\/cdn.example.com\/.+\/materials\/.+\/original\.png$/);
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
    expect((await engine.view(json.view.id, userId)).charged).toBe('5.00');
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
      charged: '5.00',
    });
    const plain = await create([], imageId);
    await engine.execute(plain.view.id);
    expect(upstream.state.calls.at(-1)!.endpoint).toBe('images/generations');
    expect((await engine.view(plain.view.id, userId)).charged).toBe('5.00');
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
      charged: '17.00',
    });
    const links = await f.database.requestMaterial.findMany({
      where: { requestId: text.view.id },
      orderBy: { position: 'asc' },
    });
    expect(links.map((r) => r.materialId)).toEqual(ids);
    expect(links.at(-1)!.position).toBe(8);
    await expect(
      f.database.requestMaterial.create({
        data: { userId, requestId: text.view.id, materialId: refs[9]!.id, position: 30 },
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
        charged: '5.00',
        usage: { imageCount: 1 },
      });
    }
    await f.database.providerModel.update({
      where: { id: imageUpstream },
      data: { imageInput: 'auto' },
    });
  });
  it('提高到30张后文本、图片JSON及multipart仍保持顺序，31张提前拒绝', async () => {
    const refs: ReferenceView[] = [];
    for (let i = 0; i < 30; i++) refs.push((await upload()).body);
    const ids = refs.map((r) => r.id);
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { maxReferenceImages: 30 },
    });
    await f.database.providerModel.update({
      where: { id: imageUpstream },
      data: { maxReferenceImages: 30 },
    });
    try {
      const text = await create(ids);
      await engine.execute(text.view.id);
      expect(
        (
          await f.database.requestMaterial.findMany({
            where: { requestId: text.view.id },
            orderBy: { position: 'asc' },
          })
        ).map((r) => r.materialId),
      ).toEqual(ids);
      for (const imageInput of ['auto', 'multipart']) {
        await f.database.providerModel.update({
          where: { id: imageUpstream },
          data: { imageInput },
        });
        const image = await create(ids, imageId);
        await engine.execute(image.view.id);
        const call = upstream.state.calls.at(-1)!;
        if (imageInput === 'auto') expect(call.body!.images).toHaveLength(30);
        else expect(call.files).toHaveLength(30);
        expect((await engine.view(image.view.id, userId)).status).toBe('SUCCEEDED');
      }
      const before = upstream.state.calls.length;
      await write(
        user,
        '/generations',
        {
          idempotencyKey: randomUUID(),
          modelId: textId,
          prompt: '超限',
          referenceIds: [...ids, randomUUID()],
        },
        400,
      );
      expect(upstream.state.calls).toHaveLength(before);
    } finally {
      await f.database.providerModel.update({
        where: { id: textUpstream },
        data: { maxReferenceImages: 9 },
      });
      await f.database.providerModel.update({
        where: { id: imageUpstream },
        data: { maxReferenceImages: 9, imageInput: 'auto' },
      });
    }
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
    expect(await engine.view(view.id, userId)).toMatchObject({ status: 'FAILED', charged: '0.00' });
    await f.database.providerModel.update({
      where: { id: textUpstream },
      data: { imageInput: 'auto' },
    });
  });
  it('正常素材不按时间清理；在用时拒绝删除，完成后主动删除保留历史与账本', async () => {
    const ref = (await upload()).body as ReferenceView;
    const { view } = await create([ref.id], imageId);
    await engine.materials.maintain(new Date(Date.now() + 40 * 86400000));
    await write(user, `/materials/${ref.id}`, {}, 409, 'delete');
    expect((await engine.materials.detail(userId, ref.id)).state).toBe('READY');
    await engine.execute(view.id);
    const completed = await engine.view(view.id, userId);
    expect(completed.status).toBe('SUCCEEDED');
    const links = await f.database.requestMaterial.findMany({ where: { requestId: view.id } });
    await expect(
      f.database.requestMaterial.delete({
        where: { requestId_materialId: { requestId: view.id, materialId: ref.id } },
      }),
    ).rejects.toThrow();
    const original = await f.database.materialFile.findUniqueOrThrow({
      where: { materialId_role: { materialId: ref.id, role: 'ORIGINAL' } },
    });
    await expect(
      f.database.materialFile.update({
        where: { id: original.id },
        data: { sha256: 'b'.repeat(64) },
      }),
    ).rejects.toThrow();
    await write(user, `/materials/${ref.id}`, {}, 200, 'delete');
    await user.get(`/api/v1/materials/${ref.id}/download`).expect(410);
    await Promise.all([engine.materials.cleanup(), engine.materials.cleanup()]);
    await expect(f.storage.local.get(original.objectKey, 10485760)).rejects.toThrow();
    expect((await engine.view(view.id, userId)).references[0]!.available).toBe(false);
    expect((await engine.view(view.id, userId)).charged).toBe('5.00');
    expect(await engine.asset(completed.assets[0]!.id, userId)).toHaveProperty('url');
    expect(links[0]!.materialId).toBe(ref.id);
    await expect(
      f.database.material.update({
        where: { id: ref.id },
        data: { state: 'READY', deletedAt: null },
      }),
    ).rejects.toThrow();
  });
  it('删除失败不提前释放容量，重试会删除原图和缩略图且只释放一次', async () => {
    const ref = (await upload()).body as ReferenceView;
    const files = await f.database.materialFile.findMany({ where: { materialId: ref.id } });
    const usedBefore = BigInt((await engine.materials.summary(userId)).usedBytes);
    await write(user, `/materials/${ref.id}`, {}, 200, 'delete');
    const location = await f.storage.forAsset(files[0]!);
    const remove = vi
      .fn()
      .mockRejectedValueOnce(new Error('fixture-secret'))
      .mockImplementation((key: string) => location.delete(key));
    vi.spyOn(f.storage, 'forAsset').mockResolvedValue({ delete: remove } as unknown as ObjectStore);
    const now = new Date();
    await engine.materials.cleanup(now);
    expect((await engine.materials.summary(userId)).usedBytes).toBe(usedBefore.toString());
    expect(await f.database.material.findUnique({ where: { id: ref.id } })).toMatchObject({
      state: 'DELETING',
      cleanupError: 'DELETE_RETRY',
    });
    await engine.materials.cleanup(new Date(now.getTime() + 61000));
    expect(remove).toHaveBeenCalledTimes(3);
    const size = files.reduce((n, f) => n + f.sizeBytes, 0n);
    expect((await engine.materials.summary(userId)).usedBytes).toBe((usedBefore - size).toString());
    await engine.materials.cleanup(new Date(now.getTime() + 120000));
    expect((await engine.materials.summary(userId)).usedBytes).toBe((usedBefore - size).toString());
  });
  it('公开 CDN 素材删除只删除源站文件，不读取、签名或刷新 CDN', async () => {
    const ref = (await upload()).body as ReferenceView;
    const files = await f.database.materialFile.findMany({ where: { materialId: ref.id } });
    await write(user, `/materials/${ref.id}`, {}, 200, 'delete');
    const remove = vi.fn().mockResolvedValue(undefined),
      get = vi.fn(),
      sign = vi.fn();
    vi.spyOn(f.storage, 'forAsset').mockResolvedValue({
      publicDownloads: true,
      delete: remove,
      get,
      signedDownloadUrl: sign,
      put: vi.fn(),
    });
    await engine.materials.cleanup();
    for (const file of files) expect(remove).toHaveBeenCalledWith(file.objectKey);
    expect(get).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
    expect((await f.database.material.findUniqueOrThrow({ where: { id: ref.id } })).state).toBe(
      'DELETED',
    );
  });
  it('后台配置默认容量、用户覆盖与恢复默认，有会话、角色和 revision 校验；旧保留策略已移除', async () => {
    const settings = (await admin.get('/api/v1/admin/materials/settings')).body;
    const body = { revision: settings.revision, defaultQuotaBytes: '1073741824' };
    await write(user, '/admin/materials/settings', body, 403);
    await write(admin, '/admin/materials/settings', { ...body, defaultQuotaBytes: '0' }, 400);
    await write(admin, '/admin/materials/settings', body);
    await write(admin, '/admin/materials/settings', body, 409);
    const account = await engine.materials.summary(otherId);
    await write(admin, `/admin/materials/users/${otherId}/quota`, {
      quotaBytes: '2147483648',
      revision: account.revision,
    });
    await write(
      admin,
      `/admin/materials/users/${otherId}/quota`,
      { quotaBytes: '2147483648', revision: account.revision },
      409,
    );
    const override = await engine.materials.summary(otherId);
    expect(override.quotaBytes).toBe('2147483648');
    await write(admin, `/admin/materials/users/${otherId}/quota`, {
      quotaBytes: null,
      revision: override.revision,
    });
    expect((await engine.materials.summary(otherId)).quotaBytes).toBe('1073741824');
    await write(
      admin,
      '/admin/storage/references',
      { revision: 1, referenceRetentionDays: 7 },
      404,
    );
    const list = (
      await admin.get('/api/v1/admin/materials/usage?search=reference_other&filter=all')
    ).body;
    expect(list.total).toBe(1);
    expect(list.items[0].username).toBe('reference_other');
    expect(JSON.stringify(list)).not.toContain('objectKey');
    await expect(
      f.database.storageAccount.update({ where: { userId: otherId }, data: { usedBytes: -1n } }),
    ).rejects.toThrow();
    await expect(
      f.database.materialSettings.update({
        where: { id: 'default' },
        data: { defaultQuotaBytes: 0n },
      }),
    ).rejects.toThrow();
  });
  it('首次并发查询容量只初始化一个账户，后续查询保留用量、覆盖额度和修订', async () => {
    const fresh = await f.database.user.create({
      data: { username: 'material_summary_first_use', passwordHash: 'fixture' },
    });
    const summaries = await Promise.all([
      engine.materials.summary(fresh.id),
      engine.materials.summary(fresh.id),
    ]);
    expect(summaries[0]).toEqual(summaries[1]);
    expect(summaries[0]).toMatchObject({
      usedBytes: '0',
      reservedBytes: '0',
      count: 0,
      uploadBytes: '0',
      generatedBytes: '0',
      revision: 1,
      quotaOverride: null,
    });
    expect(await f.database.storageAccount.count({ where: { userId: fresh.id } })).toBe(1);
    await f.database.storageAccount.update({
      where: { userId: fresh.id },
      data: { usedBytes: 200n, reservedBytes: 100n, quotaOverride: 1000n, revision: 2 },
    });
    expect(await engine.materials.summary(fresh.id)).toMatchObject({
      quotaBytes: '1000',
      usedBytes: '200',
      reservedBytes: '100',
      availableBytes: '700',
      quotaOverride: '1000',
      revision: 2,
    });
  });
  it.skipIf(!process.env.TEST_DATABASE_URL)(
    '容量查询在配置和账户被其他事务锁定时仍能读取已提交统计',
    async () => {
      // PGlite 只有一个连接；真实 PostgreSQL 才能验证独立事务的行锁竞争。
      const before = await engine.materials.summary(userId);
      await f.database.$transaction(async (tx) => {
        await engine.materials.lock(tx, userId);
        await tx.$queryRaw`SELECT id FROM "MaterialSettings" WHERE id = 'default' FOR UPDATE`;
        expect(await engine.materials.summary(userId)).toEqual(before);
      });
    },
  );
  it('上传写入失败保留位置及预留，物理清理完成后才释放，不清理已提交素材', async () => {
    const put = vi.fn().mockRejectedValue(new Error('network-secret'));
    vi.spyOn(f.storage, 'forWrite').mockResolvedValue({
      driver: 'local',
      bucket: 'local',
      region: 'local',
      prefix: 'hotel-ai',
      store: { put, delete: vi.fn(), signedDownloadUrl: vi.fn() },
    });
    const before = await engine.materials.summary(userId);
    await upload(user, png, 502);
    const failed = await f.database.material.findFirstOrThrow({
      where: { userId, state: 'DELETING', cleanupError: 'UPLOAD_FAILED' },
    });
    expect(BigInt((await engine.materials.summary(userId)).reservedBytes)).toBeGreaterThan(
      BigInt(before.reservedBytes),
    );
    vi.restoreAllMocks();
    await engine.materials.cleanup(new Date(Date.now() + 61000));
    expect((await f.database.material.findUniqueOrThrow({ where: { id: failed.id } })).state).toBe(
      'DELETED',
    );
    expect((await engine.materials.summary(userId)).reservedBytes).toBe(before.reservedBytes);
    expect((await engine.materials.summary(userId)).usedBytes).toBe(before.usedBytes);
  });
  it('仅剩 1 MiB 拒绝 2 MiB 上传；并发上传在账户锁内预留，不能超出空间', async () => {
    const large = await sharp(randomBytes(1024 * 700 * 3), {
      raw: { width: 1024, height: 700, channels: 3 },
    })
      .png()
      .toBuffer();
    expect(large.length).toBeGreaterThan(2 * 1024 * 1024);
    const before = await engine.materials.summary(otherId);
    await f.database.storageAccount.update({
      where: { userId: otherId },
      data: { quotaOverride: BigInt(before.usedBytes) + 1048576n },
    });
    const put = vi.spyOn(f.storage.local, 'put');
    await upload(other, large, 413);
    expect(put).not.toHaveBeenCalled();
    const existing = (await upload()).body as ReferenceView;
    const files = await f.database.materialFile.findMany({ where: { materialId: existing.id } });
    const needed = files.reduce((n, f) => n + f.sizeBytes, 0n);
    await f.database.storageAccount.update({
      where: { userId: otherId },
      data: { quotaOverride: BigInt(before.usedBytes) + needed },
    });
    const session = await f.database.session.findFirstOrThrow({
      where: { userId: otherId, revokedAt: null },
    });
    const results = await Promise.allSettled([
      engine.materials.upload(otherId, session.id, png),
      engine.materials.upload(otherId, session.id, png),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await engine.materials.summary(otherId)).availableBytes).toBe('0');
    await f.database.storageAccount.update({
      where: { userId: otherId },
      data: { quotaOverride: null },
    });
    const newcomer = request.agent(f.app.getHttpServer());
    const freshId = (
      await write(newcomer, '/auth/register', {
        username: 'material_first_use',
        password: fixturePassword,
      })
    ).body.user.id as string;
    expect(await f.database.storageAccount.findUnique({ where: { userId: freshId } })).toBeNull();
    const freshSession = await f.database.session.findFirstOrThrow({
      where: { userId: freshId, revokedAt: null },
    });
    const firstUploads = await Promise.all([
      engine.materials.upload(freshId, freshSession.id, png),
      engine.materials.upload(freshId, freshSession.id, png),
    ]);
    expect(firstUploads).toHaveLength(2);
    expect((await engine.materials.summary(freshId)).usedBytes).toBe((needed * 2n).toString());
  });
  it('图片空间预留不足时不调用模型、不建订单或扣积分；文本仍可用，已有预留不受降额影响', async () => {
    const before = await engine.materials.summary(userId);
    await f.database.storageAccount.update({
      where: { userId },
      data: { quotaOverride: BigInt(before.usedBytes) + 1048576n },
    });
    const calls = upstream.state.calls.length,
      requests = await f.database.aiRequest.count({ where: { userId } });
    await write(
      user,
      '/generations',
      { modelId: imageId, prompt: '不能发起收费调用', idempotencyKey: randomUUID() },
      413,
    );
    expect(upstream.state.calls).toHaveLength(calls);
    expect(await f.database.aiRequest.count({ where: { userId } })).toBe(requests);
    const text = await create([]);
    await engine.execute(text.view.id);
    expect((await engine.view(text.view.id, userId)).status).toBe('SUCCEEDED');
    await f.database.storageAccount.update({ where: { userId }, data: { quotaOverride: null } });
    const image = await create([], imageId);
    expect((await engine.materials.summary(userId)).reservedBytes).toBe('17039360');
    await f.database.storageAccount.update({ where: { userId }, data: { quotaOverride: 1n } });
    await engine.execute(image.view.id);
    const done = await engine.view(image.view.id, userId);
    expect(done.status).toBe('SUCCEEDED');
    expect(done.assets[0]!.available).toBe(true);
    expect((await engine.materials.summary(userId)).reservedBytes).toBe('0');
    await f.database.storageAccount.update({ where: { userId }, data: { quotaOverride: null } });
  });
  it('2 MiB 生成结果自动入库并按实际字节结算，复用、查询和重试不重复占用', async () => {
    const bytes = await sharp(randomBytes(1024 * 700 * 3), {
      raw: { width: 1024, height: 700, channels: 3 },
    })
      .png()
      .toBuffer();
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    const spy = vi
      .spyOn(engine.transport, 'json')
      .mockResolvedValueOnce({ data: [{ b64_json: bytes.toString('base64') }] });
    const before = await engine.materials.summary(userId);
    const { body, view } = await create([], imageId);
    await engine.execute(view.id);
    spy.mockRestore();
    const result = await engine.view(view.id, userId);
    const id = result.assets[0]!.id;
    const files = await f.database.materialFile.findMany({ where: { materialId: id } });
    const total = files.reduce((n, f) => n + f.sizeBytes, 0n);
    expect(
      BigInt((await engine.materials.summary(userId)).usedBytes) - BigInt(before.usedBytes),
    ).toBe(total);
    expect(files).toHaveLength(2);
    expect((await engine.materials.detail(userId, id)).source).toBe('AIGC');
    expect((await write(user, '/generations', body)).body.id).toBe(view.id);
    await engine.execute(view.id);
    const look = await engine.create(userId, session.id, {
      modelId: textId,
      prompt: '分析生成的图',
      materialIds: [id],
      idempotencyKey: randomUUID(),
    });
    await engine.execute(look.id);
    expect((await engine.view(look.id, userId)).status).toBe('SUCCEEDED');
    expect((await engine.materials.summary(userId)).usedBytes).toBe(
      (BigInt(before.usedBytes) + total).toString(),
    );
    await write(user, `/materials/${id}`, { name: '酒店图片最终版' }, 200, 'patch');
    const search = (await user.get('/api/v1/materials?source=AIGC&search=最终版')).body;
    expect(search.total).toBe(1);
    expect(search.items[0].id).toBe(id);
    expect(JSON.stringify(search)).not.toContain('objectKey');
    await write(
      user,
      '/generations',
      {
        modelId: textId,
        prompt: '拒绝混传',
        referenceIds: [],
        materialIds: [id],
        idempotencyKey: randomUUID(),
      },
      400,
    );
    await write(user, `/materials/${id}`, {}, 200, 'delete');
    await engine.materials.cleanup();
    await user.get(`/api/v1/generations/assets/${id}/download`).expect(410);
    expect((await engine.view(view.id, userId)).assets[0]!.available).toBe(false);
    expect((await engine.view(view.id, userId)).charged).toBe('5.00');
  });
  it('超过 10 MiB 的生成图只保存一份参考派生文件，失败可恢复且复用不重复计容', async () => {
    const bytes = await sharp(randomBytes(2304 * 1600 * 3), {
      raw: { width: 2304, height: 1600, channels: 3 },
    })
      .png()
      .toBuffer();
    expect(bytes.length).toBeGreaterThan(10485760);
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    const json = vi
      .spyOn(engine.transport, 'json')
      .mockResolvedValueOnce({ data: [{ b64_json: bytes.toString('base64') }] });
    const image = await create([], imageId);
    await engine.execute(image.view.id);
    json.mockRestore();
    const id = (await engine.view(image.view.id, userId)).assets[0]!.id;
    const before = await engine.materials.summary(userId);
    const original = f.storage.local.put.bind(f.storage.local);
    const put = vi.spyOn(f.storage.local, 'put').mockImplementation(async (key, ...args) => {
      if (key.endsWith('/reference.webp')) throw new Error('transient');
      return original(key, ...args);
    });
    await expect(
      engine.create(userId, session.id, {
        modelId: textId,
        prompt: '大图参考',
        materialIds: [id],
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow('参考图片处理未完成');
    put.mockRestore();
    expect(BigInt((await engine.materials.summary(userId)).reservedBytes)).toBeGreaterThan(0n);
    await engine.materials.maintain(new Date(Date.now() + 61000));
    const file = await f.database.materialFile.findUniqueOrThrow({
      where: { materialId_role: { materialId: id, role: 'REFERENCE' } },
    });
    expect(file.state).toBe('READY');
    expect(file.sizeBytes).toBeLessThanOrEqual(10485760n);
    expect((await engine.materials.summary(userId)).usedBytes).toBe(
      (BigInt(before.usedBytes) + file.sizeBytes).toString(),
    );
    for (let i = 0; i < 2; i++) {
      const text = await engine.create(userId, session.id, {
        modelId: textId,
        prompt: '复用大图参考',
        materialIds: [id],
        idempotencyKey: randomUUID(),
      });
      await engine.execute(text.id);
      expect((await engine.view(text.id, userId)).status).toBe('SUCCEEDED');
    }
    expect((await engine.materials.summary(userId)).usedBytes).toBe(
      (BigInt(before.usedBytes) + file.sizeBytes).toString(),
    );
    expect((await engine.materials.summary(userId)).reservedBytes).toBe('0');
  });
  it('缩略图持续写入失败时结束免收，残片删除确认后释放容量，不重调模型', async () => {
    const image = await create([], imageId);
    const original = f.storage.local.put.bind(f.storage.local);
    const put = vi.spyOn(f.storage.local, 'put').mockImplementation(async (key, ...args) => {
      if (key.endsWith('/thumbnail.webp')) throw new Error('transient');
      return original(key, ...args);
    });
    const calls = upstream.state.calls.length;
    await engine.execute(image.view.id);
    put.mockRestore();
    expect(await engine.view(image.view.id, userId)).toMatchObject({
      status: 'FAILED',
      charged: '0.00',
    });
    expect((await engine.materials.summary(userId)).reservedBytes).toBe('17039360');
    await engine.materials.maintain(new Date(Date.now() + 301000));
    expect(upstream.state.calls.length - calls).toBe(1);
    const output = (await engine.view(image.view.id, userId)).assets[0]!;
    expect(output.available).toBe(false);
    expect((await engine.materials.summary(userId)).reservedBytes).toBe('0');
    const correct = await engine.materials.summary(userId);
    await f.database.storageAccount.update({
      where: { userId },
      data: { usedBytes: { increment: 100n } },
    });
    await engine.materials.maintain();
    expect((await engine.materials.summary(userId)).usedBytes).toBe(correct.usedBytes);
    expect(
      await f.database.auditLog.count({
        where: { action: 'materials.capacity-reconciled', targetId: userId },
      }),
    ).toBeGreaterThan(0);
  });
  it('中断图片恢复持有文件租约，管理员同时结束未知请求也不会在删除后重写孤立文件', async () => {
    const image = await create([], imageId);
    const writeFile = f.storage.local.put.bind(f.storage.local);
    const put = vi.spyOn(f.storage.local, 'put').mockImplementation(async (key, ...args) => {
      if (key.endsWith('/thumbnail.webp')) throw new Error('transient');
      return writeFile(key, ...args);
    });
    // Simulate an existing pre-upgrade UNKNOWN with a registered original file.
    await f.database.aiRequest.update({
      where: { id: image.view.id },
      data: { status: 'RUNNING' },
    });
    await expect(
      engine.materials.stageGeneration(userId, image.view.id, Buffer.from(fixturePng, 'base64')),
    ).rejects.toThrow();
    await f.database.aiRequest.update({
      where: { id: image.view.id },
      data: { status: 'UNKNOWN' },
    });
    put.mockRestore();
    const output = (await engine.view(image.view.id, userId)).assets[0]!;
    let entered!: () => void, release!: () => void;
    const reading = new Promise<void>((r) => {
      entered = r;
    });
    const released = new Promise<void>((r) => {
      release = r;
    });
    const readFile = f.storage.local.get.bind(f.storage.local);
    const get = vi.spyOn(f.storage.local, 'get').mockImplementation(async (...args) => {
      entered();
      await released;
      return readFile(...args);
    });
    const now = new Date(Date.now() + 301000);
    const maintenance = engine.materials.maintain(now);
    try {
      await reading;
      await write(user, `/materials/${output.id}`, {}, 409, 'delete');
      await write(admin, `/admin/generations/${image.view.id}/reconcile`, {
        actualCredits: '0.00',
        outcome: 'failed',
        reason: '核对失败结果并结束原上游请求',
      });
      expect((await engine.materials.detail(userId, output.id)).state).toBe('DELETING');
    } finally {
      release();
      await maintenance;
      get.mockRestore();
    }
    await f.database.$transaction((tx) =>
      engine.materials.finishGeneration(tx, image.view.id, undefined, true),
    );
    expect((await engine.materials.summary(userId)).reservedBytes).toBe('17039360');
    await engine.materials.cleanup(new Date(now.getTime() + 301000));
    const files = await f.database.materialFile.findMany({ where: { materialId: output.id } });
    for (const file of files)
      await expect(f.storage.local.get(file.objectKey, 16777216)).rejects.toThrow();
    expect((await engine.materials.summary(userId)).reservedBytes).toBe('0');
    expect((await engine.materials.detail(userId, output.id)).state).toBe('DELETED');
  });
  it('失败免收后解除输入素材保护，无需管理员核对即可删除', async () => {
    const ref = (await upload()).body as ReferenceView;
    const { view } = await create([ref.id]);
    upstream.state.missingUsage = true;
    try {
      await engine.execute(view.id);
    } finally {
      upstream.state.missingUsage = false;
    }
    expect((await engine.view(view.id, userId)).status).toBe('FAILED');
    await write(user, `/materials/${ref.id}`, {}, 200, 'delete');
    await engine.materials.cleanup();
    expect((await engine.materials.detail(userId, ref.id)).state).toBe('DELETED');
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
  it('素材库支持来源数量统计、按原图体积排序与每页条数切换，且严格隔离用户', async () => {
    const smallPng = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#111111' },
    })
      .png()
      .toBuffer();
    const largerPng = await sharp(randomBytes(240 * 180 * 3), {
      raw: { width: 240, height: 180, channels: 3 },
    })
      .png()
      .toBuffer();
    expect(largerPng.length).toBeGreaterThan(smallPng.length);
    const smallRes = (await upload(other, smallPng)).body as ReferenceView;
    const largerRes = (await upload(other, largerPng)).body as ReferenceView;
    const summaryRes = await other.get('/api/v1/materials/summary').expect(200);
    expect(summaryRes.body.countsBySource).toMatchObject({
      all: expect.any(Number),
      UPLOAD: expect.any(Number),
      AIGC: expect.any(Number),
      OTA_RENDER: expect.any(Number),
    });
    expect(summaryRes.body.countsBySource.all).toBe(
      summaryRes.body.countsBySource.UPLOAD +
        summaryRes.body.countsBySource.AIGC +
        summaryRes.body.countsBySource.OTA_RENDER,
    );
    const descList = await other
      .get('/api/v1/materials?source=UPLOAD&sort=size&order=desc&pageSize=40')
      .expect(200);
    expect(descList.body.pageSize).toBe(40);
    const descIds = (descList.body.items as { id: string }[]).map((m) => m.id);
    expect(descIds.indexOf(largerRes.id)).toBeGreaterThanOrEqual(0);
    expect(descIds.indexOf(smallRes.id)).toBeGreaterThan(descIds.indexOf(largerRes.id));
    const ascList = await other
      .get('/api/v1/materials?source=UPLOAD&sort=size&order=asc&pageSize=60')
      .expect(200);
    expect(ascList.body.pageSize).toBe(60);
    const ascIds = (ascList.body.items as { id: string }[]).map((m) => m.id);
    expect(ascIds.indexOf(smallRes.id)).toBeLessThan(ascIds.indexOf(largerRes.id));
    await other.get('/api/v1/materials?pageSize=15').expect(400);
    await other.get('/api/v1/materials?sort=invalid').expect(400);
    const otherUserSummary = await user.get('/api/v1/materials/summary').expect(200);
    const userList = await user.get('/api/v1/materials?sort=size&order=desc').expect(200);
    expect((userList.body.items as { id: string }[]).some((m) => m.id === largerRes.id)).toBe(
      false,
    );
    expect(otherUserSummary.body.countsBySource.all).toBeGreaterThanOrEqual(0);
  });
});
