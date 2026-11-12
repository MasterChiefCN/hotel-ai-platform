import { configureTestModels } from '../support/global-models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { defaultImageSizes } from '../../packages/contracts/src/images';
import { encryptSecret } from '../../packages/security/src';

describe('模型输入、1K 比例、按张价格及旧任务兼容', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let upstream: Awaited<ReturnType<typeof testUpstream>>;
  let admin: ReturnType<typeof request.agent>;
  let providerId: string, modelId: string, platformId: string, userId: string;
  let engine: GenerationService['engine'];
  async function write(
    path: string,
    body: object,
    status = 201,
    method: 'post' | 'patch' = 'post',
  ) {
    const csrf = (await admin.get('/api/v1/auth/csrf')).body.csrfToken;
    return admin[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  async function save(model: object, status = 200) {
    const detail = (await admin.get(`/api/v1/admin/channels/${providerId}`)).body;
    return write(
      `/admin/channels/${providerId}/models/${modelId}`,
      { configurationVersion: detail.configurationVersion, model },
      status,
      'patch',
    );
  }
  const config = {
    upstreamId: 'image-options',
    protocol: 'images_generations',
    capabilities: ['image-generation'],
    enabled: true,
    imageInput: 'auto',
    maxReferenceImages: 9,
  };
  beforeAll(async () => {
    upstream = await testUpstream();
    f = await testApplication({ transport: upstream.transport });
    engine = f.app.get(GenerationService).engine;
    admin = request.agent(f.app.getHttpServer());
    userId = (await write('/auth/setup', { username: 'options_admin', password: fixturePassword }))
      .body.user.id;
    providerId = (
      await write('/admin/channels', {
        name: '尺寸测试',
        baseUrl: 'https://api.example.com/v1',
        apiKey: upstream.state.key,
        enabled: true,
      })
    ).body.id;
    modelId = (
      await write(`/admin/channels/${providerId}/models`, {
        configurationVersion: 1,
        model: config,
      })
    ).body.id;
    platformId = (
      await write('/admin/models', {
        slug: 'image-options',
        name: '比例测试图片',
        kind: 'image-generation',
      })
    ).body.id;
    await write(`/admin/models/${platformId}/routes`, {
      providerModelId: modelId,
      priority: 1,
      enabled: true,
    });
    await write(`/admin/models/${platformId}/prices`, {
      effectiveAt: new Date().toISOString(),
      creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '7' },
    });
    await write(`/admin/models/${platformId}`, { enabled: true }, 200, 'patch');
    const plans = (
      await write('/admin/billing/plans', {
        code: 'options',
        name: '选项测试',
        enabled: true,
        periodCredits: '1000.00',
        priceMinor: '100',
      })
    ).body;
    const order = (
      await write('/billing/orders', {
        planVersionId: plans[0].versions[0].id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;
    await write(`/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: '100',
      reason: '测试收款',
    });
    await configureTestModels(f.database);
  });
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });
  it('模型默认支持九张参考图和全部 1K 比例；文本看图无需预算字段', async () => {
    const model = await f.database.providerModel.findUniqueOrThrow({ where: { id: modelId } });
    expect(model).toMatchObject({
      maxReferenceImages: 9,
      imageSizes: defaultImageSizes,
      defaultImageSize: 'auto',
    });
    expect(model).not.toHaveProperty('imageTokenBudget');
    const detail = (await admin.get(`/api/v1/admin/channels/${providerId}`)).body;
    await write(`/admin/channels/${providerId}/models`, {
      configurationVersion: detail.configurationVersion,
      model: {
        upstreamId: 'vision-text',
        protocol: 'chat_completions',
        capabilities: ['text'],
        imageInput: 'auto',
        enabled: true,
      },
    });
    await save({ ...config, maxReferenceImages: 31 }, 400);
    await save({ ...config, imageTokenBudget: 16384 }, 400);
    const vision = await f.database.providerModel.findFirstOrThrow({
      where: { providerId, upstreamId: 'vision-text' },
    });
    await expect(
      f.database.providerModel.update({
        where: { id: vision.id },
        data: { imageInput: 'multipart' },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.providerModel.update({ where: { id: modelId }, data: { maxReferenceImages: 31 } }),
    ).rejects.toThrow();
  });
  it('支持比例及默认输出有 API 和 SQL 校验，拒绝空集、重复、2K 和未选默认', async () => {
    for (const change of [
      { imageSizes: [] },
      { imageSizes: ['1024x1024', '1024x1024'] },
      { imageSizes: ['2048x2048'] },
      { imageSizes: ['1024x1024'], defaultImageSize: '1824x1024' },
    ]) {
      await save({ ...config, ...change }, 400);
      await expect(
        f.database.providerModel.update({ where: { id: modelId }, data: change }),
      ).rejects.toThrow();
    }
    await save({
      ...config,
      imageSizes: ['1824x1024', '1024x1824'],
    });
    const view = (await admin.get('/api/v1/generations/models')).body.find(
      (m: { kind: string } | null) => m?.kind === 'image-generation',
    );
    expect(view).toMatchObject({
      imageSizes: ['1824x1024', '1024x1824'],
      defaultImageSize: 'auto',
      rates: { creditsPerImage: '7.00' },
    });
    const calls = upstream.state.calls.length;
    await write(
      '/generations',
      {
        idempotencyKey: randomUUID(),
        modelId: platformId,
        prompt: '不支持的比例',
        size: '1024x1024',
      },
      400,
    );
    await write(
      '/generations',
      { idempotencyKey: randomUUID(), modelId: platformId, prompt: '2K', size: '2048x2048' },
      400,
    );
    expect(upstream.state.calls).toHaveLength(calls);
  });
  it('默认自动透传上游，十种 1K 比例统一按完成张数结算', async () => {
    const input = { modelId: platformId, prompt: '默认图片' };
    const created = (await write('/generations', { ...input, idempotencyKey: randomUUID() })).body;
    await engine.execute(created.id);
    expect(upstream.state.calls.at(-1)!.body).toMatchObject({
      size: 'auto',
      n: 1,
      quality: 'auto',
    });
    expect(await engine.view(created.id, userId)).toMatchObject({
      status: 'SUCCEEDED',
      charged: '7.00',
      usage: { imageCount: 1 },
    });
    await save({ ...config });
    for (const size of defaultImageSizes) {
      const parameters = { ...input, size };
      const created = (await write('/generations', { ...parameters, idempotencyKey: randomUUID() }))
        .body;
      await engine.execute(created.id);
      expect(upstream.state.calls.at(-1)!.body).toMatchObject({ size, n: 1 });
      expect((await engine.view(created.id, userId)).charged).toBe('7.00');
    }
  });
  it('旧价格不允许新增或供新请求使用，已锁定的旧任务仍按原价完成', async () => {
    const creditRates = {
      schemaVersion: 1,
      kind: 'image-generation',
      images: [{ size: '1024x1024', quality: 'low', credits: '11' }],
    };
    await write(
      `/admin/models/${platformId}/prices`,
      { effectiveAt: new Date().toISOString(), creditRates },
      400,
    );
    const legacy = await f.database.platformModel.create({
      data: {
        slug: 'legacy-images',
        name: '旧图片',
        kind: 'image-generation',
        enabled: true,
        routes: { create: { providerModelId: modelId, enabled: true } },
        prices: { create: { version: 1, effectiveAt: new Date(Date.now() - 1000), creditRates } },
      },
      include: { prices: true },
    });
    await configureTestModels(f.database, { imageModelId: legacy.id });
    await write(
      '/generations',
      { idempotencyKey: randomUUID(), modelId: legacy.id, prompt: '新请求' },
      409,
    );
    expect((await engine.models()).some((m) => m.id === legacy.id)).toBe(false);
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    const provider = await f.database.provider.findUniqueOrThrow({ where: { id: providerId } });
    const id = randomUUID();
    const input = {
      modelId: legacy.id,
      prompt: '原任务',
      maxOutputTokens: 64,
      size: '1024x1024',
      quality: 'low',
      referenceIds: [],
      sessionId: session.id,
    };
    await f.database.$transaction(async (tx) => {
      await tx.aiRequest.create({
        data: {
          id,
          userId,
          platformModelId: legacy.id,
          priceVersionId: legacy.prices[0]!.id,
          idempotencyKey: randomUUID(),
          payloadHash: 'a'.repeat(64),
          encryptedInput: encryptSecret(
            JSON.stringify(input),
            '1'.repeat(64),
            `generation:${id}:input:v1`,
          ),
        },
      });
      await engine.credits.reserve(userId, id, 1100n, () => new Date(), tx);
      await tx.aiAttempt.create({
        data: {
          userId,
          requestId: id,
          providerModelId: modelId,
          sequence: 1,
          routeSnapshot: {
            configurationVersion: provider.configurationVersion,
            imageInput: 'auto',
            maxReferenceImages: 4,
            imageTokenBudget: 0,
            creditRates,
          },
        },
      });
      await tx.generationJob.create({
        data: {
          userId,
          requestId: id,
          queueJobId: id,
          parameters: { size: '1024x1024', quality: 'low', count: 1 },
        },
      });
    });
    await write(`/admin/models/${legacy.id}/prices`, {
      effectiveAt: new Date().toISOString(),
      creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '3' },
    });
    await engine.execute(id);
    expect(await engine.view(id, userId)).toMatchObject({
      status: 'SUCCEEDED',
      charged: '11.00',
      usage: { imageCount: 1 },
    });
    const usage = await f.database.usageRecord.findFirstOrThrow({
      where: { attempt: { requestId: id } },
    });
    expect(usage.priceSnapshot).toMatchObject({ creditRates });
  });
});
