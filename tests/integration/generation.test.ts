import type { Prisma } from '@prisma/client';
import { generationLimitsSchema } from '../../packages/contracts/src/generation-limits';
import { configureTestModels } from '../support/global-models';
import { parseCredits, creditsString } from '../../packages/contracts/src/credits';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHash, randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream, fixturePng } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { encryptSecret } from '../../packages/security/src';
import type { GenerationView } from '../../packages/contracts/src/generation';
import { Queue, QueueEvents, Worker } from 'bullmq';
import Redis from 'ioredis';
import { UpstreamError } from '../../packages/providers/src/transport';
import { periodEnd } from '../../packages/contracts/src/subscription-policy';
type Agent = ReturnType<typeof request.agent>;
describe('文本/图片网关、完成后结算、任务及私有素材（真实 API/数据库/上游）', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let upstream: Awaited<ReturnType<typeof testUpstream>>;
  let admin: Agent, user: Agent, stranger: Agent;
  let userId: string, adminId: string, providerId: string, textId: string, imageId: string;
  let engine: GenerationService['engine'];
  async function mutate(agent: Agent, path: string, data: object, status = 201) {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
    return agent
      .post(`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(data)
      .expect(status);
  }
  async function create(agent = user, modelId = textId, overrides: object = {}) {
    const input = {
      modelId,
      prompt: '写一份酒店营销方案',
      maxOutputTokens: 64,
      size: '1024x1024',
      quality: 'low',
    };
    const body = { ...input, idempotencyKey: randomUUID(), ...overrides };
    return { body, view: (await mutate(agent, '/generations', body)).body as GenerationView };
  }
  async function oneCreditAccount() {
    const client = request.agent(f.app.getHttpServer());
    const suffix = randomUUID().replaceAll('-', '').slice(0, 20);
    const id = (
      await mutate(client, '/auth/register', {
        username: `cap_${suffix}`,
        password: fixturePassword,
      })
    ).body.user.id as string;
    const plans = (
      await mutate(admin, '/admin/billing/plans', {
        code: `cap_${suffix}`,
        name: '封顶测试',
        enabled: true,
        periodCredits: '1.00',
        priceMinor: '100',
      })
    ).body;
    const plan = plans.find((p: { code: string }) => p.code === `cap_${suffix}`);
    const order = (
      await mutate(client, '/billing/orders', {
        planVersionId: plan.versions[0].id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;
    await mutate(admin, `/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: '100',
      reason: '封顶结算测试收款',
    });
    return { client, id };
  }
  beforeAll(async () => {
    upstream = await testUpstream();
    f = await testApplication({ transport: upstream.transport });
    engine = f.app.get(GenerationService).engine;
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    stranger = request.agent(f.app.getHttpServer());
    adminId = (
      await mutate(admin, '/auth/setup', {
        username: 'generation_admin',
        password: fixturePassword,
      })
    ).body.user.id;
    userId = (
      await mutate(user, '/auth/register', {
        username: 'generation_user',
        password: fixturePassword,
      })
    ).body.user.id;
    await mutate(stranger, '/auth/register', {
      username: 'generation_stranger',
      password: fixturePassword,
    });
    const plan = (
      await mutate(admin, '/admin/billing/plans', {
        code: 'generation',
        name: '生成测试套餐',
        enabled: true,
        periodCredits: '100000.00',
        priceMinor: '1500',
      })
    ).body[0];
    for (const agent of [admin, user]) {
      const order = (
        await mutate(agent, '/billing/orders', {
          planVersionId: plan.versions[0].id,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        })
      ).body;
      await mutate(admin, `/admin/billing/orders/${order.id}/confirm`, {
        amountMinor: '1500',
        reason: '测试线下收款',
      });
    }
    providerId = randomUUID();
    await f.database.provider.create({
      data: {
        id: providerId,
        name: '生成测试上游',
        baseUrl: 'https://api.example.com/v1',
        enabled: true,
        encryptedApiKey: encryptSecret(
          upstream.state.key,
          '1'.repeat(64),
          `provider:${providerId}:api-key:v1`,
        ),
      },
    });
    for (const [kind, protocol, slug] of [
      ['text', 'chat_completions', 'text'],
      ['image-generation', 'images_generations', 'image'],
    ]) {
      const p = await f.database.providerModel.create({
        data: { providerId, upstreamId: slug!, protocol, capabilities: [kind!], enabled: true },
      });
      const model = await f.database.platformModel.create({
        data: {
          slug: `generation-${slug}`,
          name: `生成${slug}`,
          kind: kind!,
          enabled: true,
          routes: { create: { providerModelId: p.id, enabled: true } },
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
      if (kind === 'text') textId = model.id;
      else imageId = model.id;
    }
    await configureTestModels(f.database);
  });
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });
  it('认证/CSRF/套餐检查，失败创建不遗留冻结或 Outbox', async () => {
    await request(f.app.getHttpServer()).get('/api/v1/generations/models').expect(401);
    await user.post('/api/v1/generations').send({}).expect(403);
    const input = { modelId: textId, prompt: '测试' };
    await mutate(stranger, '/generations', { ...input, idempotencyKey: randomUUID() }, 402);
    await mutate(user, '/generations/quote', input, 404);
    expect(await f.database.aiRequest.count()).toBe(0);
    expect(await f.database.creditReservation.count()).toBe(0);
    expect(await f.database.outboxEvent.count()).toBe(0);
    const models = (await user.get('/api/v1/generations/models').expect(200)).body;
    expect(models).toHaveLength(2);
    expect(JSON.stringify(models)).not.toContain(upstream.state.key);
  });
  it('全局配置保护角色、版本、模型能力，用户不能指定其他模型，换配置后原请求保持幂等', async () => {
    const path = '/api/v1/admin/generation-settings';
    const headers = async (agent: Agent) => ({
      Origin: 'http://localhost:3000',
      'x-csrf-token': (await agent.get('/api/v1/auth/csrf')).body.csrfToken,
    });
    const get = async () => (await admin.get(path).expect(200)).body;
    const patch = async (body: object, status = 200) => {
      const h = await headers(admin);
      return (await admin.patch(path).set(h).send(body).expect(status)).body;
    };
    await user.get(path).expect(403);
    const h = await headers(user);
    await user.patch(path).set(h).send({}).expect(403);
    const initial = await get();
    await patch({ revision: initial.revision, textModelId: imageId, imageModelId: textId }, 400);
    await patch(
      { revision: initial.revision - 1, textModelId: textId, imageModelId: imageId },
      409,
    );
    await patch({ revision: initial.revision, textModelId: textId, imageModelId: imageId }, 400); // fixture initially lacks image input
    const originals = await f.database.providerModel.findMany({ where: { providerId } });
    await f.database.providerModel.updateMany({
      where: { providerId },
      data: { imageInput: 'auto', maxReferenceImages: 30 },
    });
    const configured = await patch({
      revision: initial.revision,
      textModelId: textId,
      imageModelId: imageId,
    });
    expect(configured.revision).toBe(initial.revision + 1);
    const capabilities = (await user.get('/api/v1/generations/models').expect(200)).body;
    for (const value of capabilities) {
      expect(value).not.toHaveProperty('id');
      expect(value).not.toHaveProperty('name');
      expect(value).not.toHaveProperty('priceVersionId');
    }
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    const oldInput = {
      modelId: textId,
      prompt: '旧版本已保存请求',
      maxOutputTokens: 64,
      size: 'auto',
      quality: 'auto',
      referenceIds: [],
    };
    const legacyKey = randomUUID();
    const oldPrice = await f.database.modelPriceVersion.findFirstOrThrow({
      where: { platformModelId: textId },
    });
    const stored = await f.database.aiRequest.create({
      data: {
        userId,
        platformModelId: textId,
        priceVersionId: oldPrice.id,
        idempotencyKey: legacyKey,
        payloadHash: createHash('sha256')
          .update(JSON.stringify({ ...oldInput, admin: false }))
          .digest('hex'),
        status: 'FAILED',
        completedAt: new Date(),
        failureHandledAt: new Date(),
      },
    });
    expect(
      (await engine.create(userId, session.id, { ...oldInput, idempotencyKey: legacyKey })).id,
    ).toBe(stored.id);
    await expect(
      engine.create(userId, session.id, {
        ...oldInput,
        prompt: '修改后的内容',
        idempotencyKey: legacyKey,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const body = {
      kind: 'text',
      prompt: '全局模型切换测试',
      maxOutputTokens: 64,
      idempotencyKey: randomUUID(),
    };
    const old = await engine.create(userId, session.id, body);
    const original = await f.database.platformModel.findUniqueOrThrow({
      where: { id: textId },
      include: { routes: true, prices: true },
    });
    const alternative = await f.database.platformModel.create({
      data: {
        slug: 'global-text-alternative',
        name: '全局替换模型',
        kind: 'text',
        enabled: true,
        routes: { create: { providerModelId: original.routes[0]!.providerModelId, enabled: true } },
        prices: {
          create: {
            version: 1,
            effectiveAt: new Date(Date.now() - 1000),
            creditRates: original.prices[0]!.creditRates!,
          },
        },
      },
    });
    const next = await patch({
      revision: configured.revision,
      textModelId: alternative.id,
      imageModelId: imageId,
    });
    expect((await engine.create(userId, session.id, body)).id).toBe(old.id);
    const fresh = await engine.create(userId, session.id, {
      ...body,
      modelId: textId,
      idempotencyKey: randomUUID(),
    });
    expect(
      (await f.database.aiRequest.findUniqueOrThrow({ where: { id: old.id } })).platformModelId,
    ).toBe(textId);
    expect(
      (await f.database.aiRequest.findUniqueOrThrow({ where: { id: fresh.id } })).platformModelId,
    ).toBe(alternative.id);
    await engine.execute(old.id);
    await engine.execute(fresh.id);
    const stopped = await patch({ revision: next.revision, textModelId: null, imageModelId: null });
    expect((await engine.create(userId, session.id, body)).id).toBe(old.id);
    const count = await f.database.aiRequest.count();
    await expect(
      engine.create(userId, session.id, { ...body, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await f.database.aiRequest.count()).toBe(count);
    // SQL constraints also protect writes that do not pass through the API.
    await expect(
      f.database.platformSettings.update({
        where: { id: 'default' },
        data: { textModelId: imageId, generationRevision: { increment: 1 } },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.platformSettings.update({
        where: { id: 'default' },
        data: { textModelId: textId },
      }),
    ).rejects.toThrow();
    await patch({ revision: stopped.revision, textModelId: textId, imageModelId: imageId });
    await expect(
      f.database.platformModel.update({
        where: { id: textId },
        data: { kind: 'image-generation' },
      }),
    ).rejects.toThrow();
    for (const value of originals)
      await f.database.providerModel.update({
        where: { id: value.id },
        data: { imageInput: value.imageInput, maxReferenceImages: value.maxReferenceImages },
      });
    const audit = await f.database.auditLog.findFirst({
      where: { action: 'generation.settings-updated' },
    });
    expect(audit).not.toBeNull();
  });
  it('文本 SSE 成功，缓存不重复收费、用量快照不可变、结果加密及跨用户拒绝', async () => {
    const before = (await user.get('/api/v1/billing/summary')).body;
    const { view } = await create();
    expect(
      await f.database.creditReservation.findUnique({ where: { requestId: view.id } }),
    ).toBeNull();
    expect(await f.database.creditLedger.count({ where: { requestId: view.id } })).toBe(0);
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe(before.available);
    const response = await mutate(user, `/generations/${view.id}/stream`, {}, 200);
    expect(response.text).toContain('"type":"delta","text":"酒店"');
    const final = await engine.view(view.id, userId);
    expect(final).toMatchObject({
      status: 'SUCCEEDED',
      charged: '17.00',
      text: '酒店营销方案',
      usage: { inputTokens: '10', cachedInputTokens: '2', outputTokens: '4', costAmount: null },
    });
    const stored = await f.database.aiRequest.findUniqueOrThrow({ where: { id: view.id } });
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe(
      creditsString(parseCredits(before.available) - 1700n),
    );
    expect(await f.database.creditLedger.findMany({ where: { requestId: view.id } })).toEqual([
      expect.objectContaining({ kind: 'SETTLE', deltaRemaining: -1700n, deltaHeld: 0n }),
    ]);
    expect(stored.encryptedInput).not.toContain('营销');
    expect(stored.encryptedResult).not.toContain('酒店');
    await stranger.get(`/api/v1/generations/${view.id}`).expect(404);
    await mutate(stranger, `/generations/${view.id}/stream`, {}, 404);
    const usage = await f.database.usageRecord.findFirstOrThrow({
      where: { attempt: { requestId: view.id } },
    });
    expect(usage.priceSnapshot).toMatchObject({ providerCost: null });
    await expect(
      f.database.usageRecord.update({ where: { id: usage.id }, data: { outputTokens: 0n } }),
    ).rejects.toThrow();
    await expect(f.database.usageRecord.delete({ where: { id: usage.id } })).rejects.toThrow();
  });
  it('同一请求并发提交和流式重连只调用一次，参数变化返回冲突', async () => {
    const { body, view } = await create();
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    const duplicates = await Promise.all([
      engine.create(userId, session.id, body),
      engine.create(userId, session.id, body),
    ]);
    expect(duplicates.every((r) => r.id === view.id)).toBe(true);
    await mutate(user, '/generations', { ...body, prompt: '不同参数' }, 409);
    const count = upstream.state.calls.length;
    await Promise.all([engine.execute(view.id), engine.execute(view.id)]);
    await mutate(user, `/generations/${view.id}/stream`, {}, 200);
    expect(upstream.state.calls.length - count).toBe(1);
    expect(
      await f.database.creditLedger.count({ where: { requestId: view.id, kind: 'SETTLE' } }),
    ).toBe(1);
  });
  it('管理员设置输出与输入上限，已提交请求锁定旧参数，取消限制后长内容完整进入上游', async () => {
    const path = '/api/v1/admin/generation-settings';
    const initial = (await admin.get(path).expect(200)).body;
    const providers = await f.database.providerModel.findMany({ where: { providerId } });
    await f.database.providerModel.updateMany({
      where: { providerId },
      data: { imageInput: 'auto', maxReferenceImages: 30 },
    });
    const save = async (limits: object, status = 200, revision?: number) => {
      const current = (await admin.get(path)).body;
      const csrf = (await admin.get('/api/v1/auth/csrf')).body.csrfToken;
      return (
        await admin
          .patch(path)
          .set('Origin', 'http://localhost:3000')
          .set('x-csrf-token', csrf)
          .send({
            revision: revision ?? current.revision,
            textModelId: textId,
            imageModelId: imageId,
            limits,
          })
          .expect(status)
      ).body;
    };
    try {
      const large = generationLimitsSchema.parse({
        ...initial.limits,
        textMaxOutputTokens: 8192,
        textInputChars: 10000,
      });
      await save({ ...large, textMaxOutputTokens: 0 }, 400);
      await save({ ...large, textContextTokens: 100 }, 400);
      await save(large, 409, initial.revision - 1);
      const configured = await save(large);
      const publicLimits = (await user.get('/api/v1/generations/limits').expect(200)).body;
      expect(publicLimits).toEqual({ revision: configured.revision, limits: large });
      expect(JSON.stringify(publicLimits)).not.toContain(textId);
      const first = await create(user, textId, { prompt: '文'.repeat(9000), maxOutputTokens: 1 });
      await save({ ...large, textMaxOutputTokens: 4, textInputChars: 10 });
      await engine.execute(first.view.id);
      expect(upstream.state.calls.at(-1)!.body).toMatchObject({ max_tokens: 8192 });
      expect((await engine.view(first.view.id, userId)).status).toBe('SUCCEEDED');
      expect((await mutate(user, '/generations', first.body)).body.id).toBe(first.view.id);
      await mutate(user, '/generations', { ...first.body, idempotencyKey: randomUUID() }, 400);
      const small = await create(user, textId, { prompt: '短要求', maxOutputTokens: 999999 });
      await engine.execute(small.view.id);
      expect(upstream.state.calls.at(-1)!.body).toMatchObject({ max_tokens: 4 });
      const unlimited = Object.fromEntries(
        Object.keys(initial.limits).map((key) => [
          key,
          key === 'contextOverflow' ? 'reject' : null,
        ]),
      );
      await save(unlimited);
      const session = await f.database.session.findFirstOrThrow({
        where: { userId, revokedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      const compiledBody = {
        kind: 'text',
        prompt: '基准内容完整节选',
        idempotencyKey: randomUUID(),
      };
      const extension = {
        kind: 'text' as const,
        fingerprint: 'compiled:' + randomUUID(),
        validate: async () => {},
        attach: async () => {},
      };
      const compiled = await engine.create(userId, session.id, compiledBody, false, extension);
      await save({ ...unlimited, contextSnippetChars: 1 });
      expect(
        (
          await engine.create(
            userId,
            session.id,
            { ...compiledBody, prompt: '基' },
            false,
            extension,
          )
        ).id,
      ).toBe(compiled.id);
      await engine.execute(compiled.id);
      await save(unlimited);
      const long = await create(user, textId, { prompt: '文'.repeat(40000), maxOutputTokens: 1 });
      await engine.execute(long.view.id);
      const body = upstream.state.calls.at(-1)!.body!;
      expect(body).not.toHaveProperty('max_tokens');
      expect(JSON.stringify(body.messages)).toContain('文'.repeat(40000));
      expect((await engine.view(long.view.id, userId)).status).toBe('SUCCEEDED');
      const previousResponse = upstream.state.operationResponse;
      try {
        upstream.state.operationResponse = '字'.repeat(750000);
        const result = await create(user, textId, { prompt: '智宿AI运营结果：测试长输出' });
        await engine.execute(result.view.id);
        expect((await engine.view(result.view.id, userId)).text).toHaveLength(750000);
        await save({ ...unlimited, textResultChars: 1 });
        const rejected = await create(user, textId, { prompt: '智宿AI运营结果：测试长度拒绝' });
        await engine.execute(rejected.view.id);
        expect(await engine.view(rejected.view.id, userId)).toMatchObject({
          status: 'FAILED',
          charged: '0.00',
          errorCode: 'RESPONSE_TOO_LARGE',
        });
        await save(unlimited);
      } finally {
        upstream.state.operationResponse = previousResponse;
      }
      const audit = await f.database.auditLog.findFirstOrThrow({
        where: { action: 'generation.settings-updated' },
        orderBy: { createdAt: 'desc' },
      });
      expect(audit.detail).toHaveProperty('limits.textMaxOutputTokens', null);
    } finally {
      await save(initial.limits);
      for (const model of providers)
        await f.database.providerModel.update({
          where: { id: model.id },
          data: { imageInput: model.imageInput, maxReferenceImages: model.maxReferenceImages },
        });
    }
  });
  it('较大的实际用量直接结算，不再依赖文本长度、最大输出和参考图的前置估算', async () => {
    const { view } = await create(user, textId, { maxOutputTokens: 1 });
    upstream.state.outputTokens = 1024;
    try {
      await engine.execute(view.id);
    } finally {
      upstream.state.outputTokens = 4;
    }
    expect(await engine.view(view.id, userId)).toMatchObject({
      status: 'SUCCEEDED',
      charged: '2057.00',
      reserved: '0.00',
      errorCode: null,
    });
  });
  it('图片 Outbox 重复派发仍只调用一次，真实文件及下载授权有效', async () => {
    const { view } = await create(user, imageId);
    expect(
      await f.database.creditReservation.findUnique({ where: { requestId: view.id } }),
    ).toBeNull();
    expect(
      await f.database.outboxEvent.findFirst({
        where: { dedupeKey: `generation:${view.id}`, publishedAt: null },
      }),
    ).toBeTruthy();
    const count = upstream.state.calls.length;
    await expect(
      engine.dispatch(async (id) => {
        await engine.execute(id);
        throw new Error('queue ack lost');
      }),
    ).rejects.toThrow('queue ack lost');
    await engine.dispatch((id) => engine.execute(id));
    const final = await engine.view(view.id, userId);
    expect(final).toMatchObject({ status: 'SUCCEEDED', charged: '5.00', usage: { imageCount: 1 } });
    expect(final.assets).toHaveLength(1);
    expect(upstream.state.calls.length - count).toBe(1);
    const asset = final.assets[0]!;
    await stranger.get(`/api/v1/generations/assets/${asset.id}/download`).expect(404);
    const link = (await user.get(`/api/v1/generations/assets/${asset.id}/download`).expect(200))
      .body.url as string;
    const downloaded = await request(f.app.getHttpServer()).get(link).expect(200);
    expect(downloaded.headers['content-type']).toContain('image/png');
    expect(downloaded.body).toEqual(Buffer.from(fixturePng, 'base64'));
    expect(downloaded.headers['content-disposition']).toContain('attachment');
    await request(f.app.getHttpServer()).get(`${link}x`).expect(403);
  });
  it('图片费用超过一分余额时正常完成并扣完一分，素材可下载且不重复扣费', async () => {
    await f.database.modelPriceVersion.create({
      data: {
        platformModelId: imageId,
        version: 2,
        effectiveAt: new Date(),
        creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '2000000' },
      },
    });
    const capped = await oneCreditAccount();
    const { view } = await create(capped.client, imageId);
    const calls = upstream.state.calls.length;
    await engine.execute(view.id);
    const result = await engine.view(view.id, capped.id);
    expect(result).toMatchObject({
      status: 'SUCCEEDED',
      errorCode: null,
      charged: '1.00',
      usage: { imageCount: 1 },
    });
    expect(result.assets).toHaveLength(1);
    expect((await capped.client.get('/api/v1/billing/summary')).body).toMatchObject({
      available: '0.00',
      held: '0.00',
      periodUsed: '1.00',
    });
    await capped.client
      .get(`/api/v1/generations/assets/${result.assets[0]!.id}/download`)
      .expect(200);
    expect(
      await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: view.id } }),
    ).toMatchObject({ amount: 200000000n, settled: 100n, status: 'SETTLED' });
    expect(
      (
        await f.database.auditLog.findFirstOrThrow({
          where: { action: 'generation.finished', targetId: view.id },
        })
      ).detail,
    ).toMatchObject({
      actualCredits: '2000000.00',
      chargedCredits: '1.00',
      waivedCredits: '1999999.00',
      status: 'SUCCEEDED',
    });
    await engine.execute(view.id);
    expect(upstream.state.calls.length - calls).toBe(1);
    expect(await engine.view(view.id, capped.id)).toMatchObject({
      status: 'SUCCEEDED',
      charged: '1.00',
    });
    expect(
      await f.database.creditLedger.count({ where: { requestId: view.id, kind: 'SETTLE' } }),
    ).toBe(1);
    await f.database.modelPriceVersion.create({
      data: {
        platformModelId: imageId,
        version: 3,
        effectiveAt: new Date(),
        creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '5' },
      },
    });
  });
  it('明确上游拒绝不扣费；同 key 重试不再次调用', async () => {
    const { view, body } = await create();
    const count = upstream.state.calls.length;
    upstream.state.status = 401;
    try {
      await engine.execute(view.id);
    } finally {
      upstream.state.status = 200;
    }
    expect(await engine.view(view.id, userId)).toMatchObject({
      status: 'FAILED',
      charged: '0.00',
      errorCode: 'HTTP_401',
    });
    expect(
      (await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: view.id } }))
        .status,
    ).toBe('SETTLED');
    await mutate(user, '/generations', body);
    await engine.execute(view.id);
    expect(upstream.state.calls.length - count).toBe(1);
  });
  it('缺失用量、坏缓存用量和截断 SSE 失败免收；查询不重新调用', async () => {
    for (const flag of ['missingUsage', 'invalidUsage', 'truncatedStream'] as const) {
      const { view } = await create();
      upstream.state[flag] = true;
      try {
        await engine.execute(view.id);
      } finally {
        upstream.state[flag] = false;
      }
      expect((await engine.view(view.id, userId)).status).toBe('FAILED');
      expect(
        (await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: view.id } }))
          .settled,
      ).toBe(0n);
      const count = upstream.state.calls.length;
      await engine.execute(view.id);
      expect(upstream.state.calls).toHaveLength(count);
    }
  });
  it('失败免收且管理员不能事后追扣，历史 UNKNOWN 自动结束并释放旧冻结', async () => {
    const { view } = await create();
    upstream.state.missingUsage = true;
    try {
      await engine.execute(view.id);
    } finally {
      upstream.state.missingUsage = false;
    }
    expect(await engine.view(view.id, userId)).toMatchObject({ status: 'FAILED', charged: '0.00' });
    const proof = { actualCredits: '17.00', reason: '不能追扣失败请求', outcome: 'failed' };
    await mutate(user, `/admin/generations/${view.id}/reconcile`, proof, 403);
    await mutate(admin, `/admin/generations/${view.id}/reconcile`, proof, 400);
    const legacy = await create();
    await engine.credits.reserve(userId, legacy.view.id, 1000n);
    await f.database.aiRequest.update({
      where: { id: legacy.view.id },
      data: { status: 'UNKNOWN', errorCode: 'TIMEOUT' },
    });
    const before = upstream.state.calls.length;
    await engine.resolveFailures(userId);
    await engine.resolveFailures(userId);
    expect(await engine.view(legacy.view.id, userId)).toMatchObject({
      status: 'FAILED',
      charged: '0.00',
    });
    expect(
      (
        await f.database.creditReservation.findUniqueOrThrow({
          where: { requestId: legacy.view.id },
        })
      ).status,
    ).toBe('RELEASED');
    expect(upstream.state.calls).toHaveLength(before);
    await expect(
      f.database.aiRequest.update({ where: { id: legacy.view.id }, data: { status: 'RUNNING' } }),
    ).rejects.toThrow();
  });
  it('排队后会话吊销或渠道配置变化阻止调用且不扣费', async () => {
    const { view } = await create();
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    await f.database.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    const count = upstream.state.calls.length;
    await engine.execute(view.id);
    expect((await engine.view(view.id, userId)).status).toBe('FAILED');
    expect(upstream.state.calls).toHaveLength(count);
    await mutate(
      user,
      '/auth/login',
      { identifier: 'generation_user', password: fixturePassword },
      200,
    );
    const next = await create();
    await f.database.provider.update({
      where: { id: providerId },
      data: { configurationVersion: { increment: 1 } },
    });
    await engine.execute(next.view.id);
    expect((await engine.view(next.view.id, userId)).status).toBe('FAILED');
    expect(upstream.state.calls).toHaveLength(count);
  });
  it('进程中断和排队过期自动失败免收，且不调用上游', async () => {
    const pending = await create();
    const running = await create();
    await f.database.aiRequest.update({
      where: { id: running.view.id },
      data: { status: 'RUNNING', leaseExpiresAt: new Date(Date.now() - 1) },
    });
    const count = upstream.state.calls.length;
    await engine.recover(new Date(Date.now() + 601000));
    expect((await engine.view(pending.view.id, userId)).status).toBe('FAILED');
    expect((await engine.view(running.view.id, userId)).status).toBe('FAILED');
    expect(
      (
        await f.database.creditReservation.findUniqueOrThrow({
          where: { requestId: pending.view.id },
        })
      ).status,
    ).toBe('SETTLED');
    await engine.execute(running.view.id);
    expect(upstream.state.calls).toHaveLength(count);
    await expect(
      f.database.aiRequest.update({
        where: { id: pending.view.id },
        data: { purpose: 'free-bypass' },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.aiRequest.update({
        where: { id: pending.view.id },
        data: { encryptedInput: 'rewritten' },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.aiRequest.update({
        where: { id: pending.view.id },
        data: { leaseExpiresAt: new Date() },
      }),
    ).rejects.toThrow();
  });
  it('删除管理员测试生成接口，保留本人生成与受权限保护的超时核对列表', async () => {
    const { body, view } = await create(admin);
    await engine.execute(view.id);
    await mutate(user, '/admin/generations', { ...body, idempotencyKey: randomUUID() }, 404);
    await mutate(admin, '/admin/generations', { ...body, idempotencyKey: randomUUID() }, 404);
    expect((await f.database.aiRequest.findUniqueOrThrow({ where: { id: view.id } })).userId).toBe(
      adminId,
    );
    expect((await engine.view(view.id, adminId)).charged).toBe('17.00');
    await stranger.get('/api/v1/admin/generations/reconciliation').expect(403);
    const list = (await admin.get('/api/v1/admin/generations/reconciliation').expect(200)).body;
    expect(JSON.stringify(list)).not.toContain('酒店营销方案');
    expect(list.items).toHaveLength(0);
    for (const item of list.items) {
      expect(item.billingMode).toBe('POSTPAID');
      expect(item.reserved).toBe('0.00');
      expect(item).not.toHaveProperty('encryptedInput');
      expect(item).not.toHaveProperty('text');
    }
  });
  it('图片存储故障失败免收，COS 素材沿原存储位置签名且先检查归属', async () => {
    const broken = await create(user, imageId);
    const fail = vi
      .spyOn(f.storage, 'forWrite')
      .mockRejectedValueOnce(new Error('storage unavailable'));
    await engine.execute(broken.view.id);
    fail.mockRestore();
    expect((await engine.view(broken.view.id, userId)).status).toBe('FAILED');
    const bytes = new Map<string, Buffer>();
    const store = {
      publicDownloads: false,
      put: async (key: string, data: Buffer) => {
        bytes.set(key, data);
      },
      delete: async (key: string) => {
        bytes.delete(key);
      },
      signedDownloadUrl: async () => 'https://private.example.com/signed-image',
    };
    const write = vi.spyOn(f.storage, 'forWrite').mockResolvedValue({
      driver: 'cos',
      bucket: 'private-123456',
      region: 'ap-guangzhou',
      prefix: 'hotel-ai',
      store,
    });
    const original = vi.spyOn(f.storage, 'forAsset').mockResolvedValue(store);
    try {
      const r = await create(user, imageId);
      await engine.execute(r.view.id);
      const asset = (await engine.view(r.view.id, userId)).assets[0]!;
      expect(bytes.size).toBe(2);
      await stranger.get(`/api/v1/generations/assets/${asset.id}/download`).expect(404);
      expect(original).not.toHaveBeenCalled();
      expect(
        (await user.get(`/api/v1/generations/assets/${asset.id}/download`).expect(200)).body.url,
      ).toBe('https://private.example.com/signed-image');
      expect(original).toHaveBeenCalledWith(
        expect.objectContaining({ storageDriver: 'cos', bucket: 'private-123456' }),
      );
      store.publicDownloads = true;
      const cdn = await user.get(`/api/v1/generations/assets/${asset.id}/download`).expect(200);
      expect(cdn.body.expiresIn).toBeNull();
      await stranger.get(`/api/v1/generations/assets/${asset.id}/download`).expect(404);
    } finally {
      write.mockRestore();
      original.mockRestore();
    }
  });
  it('不同思考字段跨过原渠道总超时后仍完成，正文与结算不混入思考且不重复调用', async () => {
    await f.database.provider.update({ where: { id: providerId }, data: { timeoutMs: 1000 } });
    try {
      for (const field of ['reasoning_content', 'reasoning'] as const) {
        const r = await create();
        const count = upstream.state.calls.length;
        let release!: () => void;
        upstream.state.reasoningChunks = [{ field, text: 'private-reasoning-fixture' }];
        upstream.state.reasoningStreamHold = new Promise<void>((resolve) => {
          release = resolve;
        });
        const phases: string[] = [],
          deltas: string[] = [],
          reasoning: string[] = [];
        const executing = engine.execute(
          r.view.id,
          (text) => deltas.push(text),
          (phase) => phases.push(phase),
          (text) => reasoning.push(text),
        );
        try {
          await expect.poll(() => phases).toContain('thinking');
          await expect.poll(() => reasoning.join('')).toBe('private-reasoning-fixture');
          expect(await engine.view(r.view.id, userId)).toMatchObject({
            status: 'RUNNING',
            text: null,
            charged: '0.00',
          });
          const duplicate = await mutate(user, `/generations/${r.view.id}/stream`, {}, 200);
          expect(duplicate.text).toContain('"status":"RUNNING"');
          await new Promise((resolve) => setTimeout(resolve, 1200));
          expect((await engine.view(r.view.id, userId)).status).toBe('RUNNING');
        } finally {
          release();
          upstream.state.reasoningStreamHold = null;
        }
        await executing;
        expect(phases).toEqual(['waiting', 'thinking', 'generating']);
        expect(reasoning.join('')).toBe('private-reasoning-fixture');
        expect(deltas.join('')).toBe('酒店营销方案');
        expect(await engine.view(r.view.id, userId)).toMatchObject({
          status: 'SUCCEEDED',
          text: '酒店营销方案',
          charged: '17.00',
        });
        expect(upstream.state.calls.length - count).toBe(1);
        const body = upstream.state.calls.at(-1)!.body!;
        for (const key of ['thinking', 'enable_thinking', 'reasoning_effort', 'thinking_budget'])
          expect(body).not.toHaveProperty(key);
        await engine.execute(r.view.id);
        expect(
          await f.database.creditLedger.count({ where: { requestId: r.view.id, kind: 'SETTLE' } }),
        ).toBe(1);
      }
    } finally {
      upstream.state.reasoningChunks = [];
      upstream.state.reasoningStreamHold = null;
      await f.database.provider.update({ where: { id: providerId }, data: { timeoutMs: 60000 } });
    }
  });
  it('思考期间续租，越过初始十分钟租约后维护不误杀仍活跃请求', async () => {
    const r = await create();
    const interval = vi.spyOn(globalThis, 'setInterval');
    let release!: () => void;
    upstream.state.reasoningChunks = [
      { field: 'reasoning_content', text: 'private-lease-thinking' },
    ];
    upstream.state.reasoningStreamHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const phases: string[] = [];
    const executing = engine.execute(
      r.view.id,
      () => {},
      (phase) => phases.push(phase),
    );
    try {
      await expect.poll(() => phases).toContain('thinking');
      const first = await f.database.aiRequest.findUniqueOrThrow({ where: { id: r.view.id } });
      const tick = interval.mock.calls.find((call) => call[1] === 30000)![0] as () => void;
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(first.leaseExpiresAt!.getTime() - 60000);
      tick();
      await expect
        .poll(async () =>
          (
            await f.database.aiRequest.findUniqueOrThrow({ where: { id: r.view.id } })
          ).leaseExpiresAt!.getTime(),
        )
        .toBeGreaterThan(first.leaseExpiresAt!.getTime());
      vi.setSystemTime(first.leaseExpiresAt!.getTime() + 1000);
      await engine.recover();
      expect((await engine.view(r.view.id, userId)).status).toBe('RUNNING');
    } finally {
      vi.useRealTimers();
      interval.mockRestore();
      release();
      upstream.state.reasoningStreamHold = null;
      upstream.state.reasoningChunks = [];
      await executing;
    }
    expect((await engine.view(r.view.id, userId)).status).toBe('SUCCEEDED');
  });
  it('达到输出长度上限单独标记且失败免收，不误报为思考超时', async () => {
    const r = await create();
    upstream.state.finishReason = 'length';
    try {
      await engine.execute(r.view.id);
    } finally {
      upstream.state.finishReason = 'stop';
    }
    expect(await engine.view(r.view.id, userId)).toMatchObject({
      status: 'FAILED',
      errorCode: 'OUTPUT_LIMIT_REACHED',
      charged: '0.00',
    });
  });
  it('真实上游超时立即失败免收、不自动重试、不能事后追扣', async () => {
    await f.database.provider.update({ where: { id: providerId }, data: { timeoutMs: 1000 } });
    const r = await create();
    let release!: () => void;
    upstream.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const count = upstream.state.calls.length;
    try {
      await engine.execute(r.view.id);
    } finally {
      release();
      upstream.state.hold = null;
      await f.database.provider.update({ where: { id: providerId }, data: { timeoutMs: 60000 } });
    }
    expect((await engine.view(r.view.id, userId)).status).toBe('FAILED');
    await engine.execute(r.view.id);
    expect(upstream.state.calls.length - count).toBe(1);
    await mutate(
      admin,
      `/admin/generations/${r.view.id}/reconcile`,
      {
        actualCredits: '2.00',
        reason: '失败不能追扣',
        outcome: 'failed',
      },
      400,
    );
    expect(
      (await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: r.view.id } }))
        .status,
    ).toBe('SETTLED');
  });
  it('网络、超时与 5xx 失败免收，旧 key 不重发，新请求可正常生成', async () => {
    const before = (await user.get('/api/v1/billing/summary')).body.available;
    for (const code of [
      'NETWORK_ERROR',
      'TIMEOUT',
      'HTTP_500',
      'HTTP_502',
      'HTTP_503',
      'INVALID_RESPONSE',
    ]) {
      const r = await create(user, imageId);
      const call = vi
        .spyOn(engine.transport, 'json')
        .mockRejectedValueOnce(new UpstreamError(code));
      await engine.execute(r.view.id);
      expect(await engine.view(r.view.id, userId)).toMatchObject({
        status: 'FAILED',
        charged: '0.00',
        errorCode: code,
      });
      await engine.execute(r.view.id);
      expect(call).toHaveBeenCalledTimes(1);
      call.mockRestore();
      expect(
        (await f.database.storageReservation.findUniqueOrThrow({ where: { requestId: r.view.id } }))
          .state,
      ).toBe('RELEASED');
    }
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe(before);
    const next = await create(user, imageId);
    await engine.execute(next.view.id);
    expect((await engine.view(next.view.id, userId)).status).toBe('SUCCEEDED');
  });
  it('旧失败扣款通过补偿退回，账本和原结算凭据不改写，重复维护不重复退款', async () => {
    const before = (await user.get('/api/v1/billing/summary')).body;
    const r = await create();
    await engine.execute(r.view.id);
    const receipt = await f.database.creditReservation.findUniqueOrThrow({
      where: { requestId: r.view.id },
    });
    await f.database.aiRequest.update({ where: { id: r.view.id }, data: { status: 'FAILED' } });
    await Promise.all([engine.resolveFailures(userId), engine.resolveFailures(userId)]);
    expect(await engine.view(r.view.id, userId)).toMatchObject({
      status: 'FAILED',
      charged: '0.00',
    });
    expect(
      await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: r.view.id } }),
    ).toEqual(receipt);
    expect(
      await f.database.creditLedger.count({ where: { requestId: r.view.id, kind: 'ADJUST' } }),
    ).toBe(1);
    const after = (await user.get('/api/v1/billing/summary')).body;
    expect(after.available).toBe(before.available);
    expect(after.periodUsed).toBe(before.periodUsed);
  });
  it('写入原图后丢失保存应答，恢复原图及缩略图且不重调模型', async () => {
    const r = await create(user, imageId);
    const put = f.storage.local.put.bind(f.storage.local);
    const ack = vi.spyOn(f.storage.local, 'put').mockImplementationOnce(async (...args) => {
      await put(...args);
      throw new Error('lost write acknowledgement');
    });
    const calls = upstream.state.calls.length;
    try {
      await engine.execute(r.view.id);
    } finally {
      ack.mockRestore();
    }
    const result = await engine.view(r.view.id, userId);
    expect(result).toMatchObject({ status: 'SUCCEEDED', charged: '5.00' });
    expect(result.assets[0]?.available).toBe(true);
    expect(upstream.state.calls.length - calls).toBe(1);
  });
  it('只有一积分仍可完成文本生成并扣完余额；价格由服务端在创建时锁定', async () => {
    const plans = (
      await mutate(admin, '/admin/billing/plans', {
        code: 'tiny',
        name: '小额测试套餐',
        enabled: true,
        periodCredits: '1.00',
        priceMinor: '100',
      })
    ).body;
    const tiny = plans.find((p: { code: string }) => p.code === 'tiny');
    const order = (
      await mutate(stranger, '/billing/orders', {
        planVersionId: tiny.versions[0].id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;
    await mutate(admin, `/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: '100',
      reason: '测试小额套餐收款',
    });
    const input = { modelId: textId, prompt: '营销', maxOutputTokens: 64 };
    const count = await f.database.aiRequest.count();
    const low = (await mutate(stranger, '/generations', { ...input, idempotencyKey: randomUUID() }))
      .body;
    expect(low.reserved).toBe('0.00');
    await engine.execute(low.id);
    expect((await stranger.get('/api/v1/billing/summary')).body).toMatchObject({
      available: '0.00',
      held: '0.00',
    });
    const strangerId = (await f.database.aiRequest.findUniqueOrThrow({ where: { id: low.id } }))
      .userId;
    expect(await engine.view(low.id, strangerId)).toMatchObject({
      status: 'SUCCEEDED',
      errorCode: null,
      charged: '1.00',
      text: '酒店营销方案',
    });
    await mutate(stranger, '/generations', { ...input, idempotencyKey: randomUUID() }, 402);
    const locked = await create();
    await f.database.modelPriceVersion.create({
      data: {
        platformModelId: textId,
        version: 2,
        effectiveAt: new Date(),
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '2000000',
          cachedInputPerMillion: '500000',
          outputPerMillion: '2000000',
        },
      },
    });
    await mutate(
      user,
      '/generations',
      { ...input, maxCredits: '999', idempotencyKey: randomUUID() },
      400,
    );
    expect(await f.database.aiRequest.count()).toBe(count + 2);
    await engine.execute(locked.view.id);
    expect((await engine.view(locked.view.id, userId)).charged).toBe('17.00');
    const next = await create();
    await engine.execute(next.view.id);
    expect((await engine.view(next.view.id, userId)).charged).toBe('25.00');
  });
  it.skipIf(!process.env.TEST_REDIS_URL)(
    '真实 Redis/BullMQ 派发、队列去重与图片 Worker 结算',
    async () => {
      const connection = new Redis(process.env.TEST_REDIS_URL!, { maxRetriesPerRequest: null });
      const name = `generation-test-${randomUUID()}`;
      const queue = new Queue<{ requestId: string }>(name, { connection });
      const events = new QueueEvents(name, { connection });
      const worker = new Worker<{ requestId: string }>(
        name,
        (job) => engine.execute(job.data.requestId),
        { connection, concurrency: 2, maxStalledCount: 0 },
      );
      worker.on('error', () => {});
      try {
        await Promise.all([events.waitUntilReady(), worker.waitUntilReady()]);
        const { view } = await create(user, imageId);
        const count = upstream.state.calls.length;
        let target: Awaited<ReturnType<typeof queue.add>> | undefined;
        await engine.dispatch(async (id) => {
          const job = await queue.add('image', { requestId: id }, { jobId: id, attempts: 1 });
          if (id === view.id) target = job;
        });
        expect(target).toBeTruthy();
        await target!.waitUntilFinished(events, 15000);
        await queue.add('image', { requestId: view.id }, { jobId: view.id, attempts: 1 });
        expect((await engine.view(view.id, userId)).status).toBe('SUCCEEDED');
        expect(upstream.state.calls.length - count).toBe(1);
        expect(await f.database.asset.count({ where: { job: { requestId: view.id } } })).toBe(1);
      } finally {
        await worker.close();
        await events.close();
        await queue.obliterate({ force: true });
        await queue.close();
        connection.disconnect();
      }
    },
  );
  it('排队请求到期后不能再用旧批次发起调用', async () => {
    const r = await create();
    const later = new Date(periodEnd(new Date()).getTime() + 1000);
    await f.database.session.updateMany({
      where: { userId, revokedAt: null },
      data: { expiresAt: new Date(later.getTime() + 86400000) },
    });
    const count = upstream.state.calls.length;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(later);
    try {
      await engine.execute(r.view.id);
    } finally {
      vi.useRealTimers();
    }
    expect((await engine.view(r.view.id, userId)).status).toBe('FAILED');
    expect(upstream.state.calls).toHaveLength(count);
    const reservation = await f.database.creditReservation.findUniqueOrThrow({
      where: { requestId: r.view.id },
    });
    expect(reservation.status).toBe('SETTLED');
  });
  it('数据库拒绝非法参数和不递增版本的修改，长模板提示词不再受旧SQL上限阻拦', async () => {
    const row = await f.database.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    const limits = generationLimitsSchema.parse(row.generationLimits);
    await expect(
      f.database.platformSettings.update({
        where: { id: 'default' },
        data: {
          generationLimits: { ...limits, textInputChars: 0 },
          generationRevision: { increment: 1 },
        },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.platformSettings.update({
        where: { id: 'default' },
        data: { generationLimits: { ...limits, textInputChars: null } },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.platformSettings.update({
        where: { id: 'default' },
        data: { generationLimits: { unexpected: 1 }, generationRevision: { increment: 1 } },
      }),
    ).rejects.toThrow();
    const version = await f.database.visualTemplateVersion.findFirstOrThrow();
    const config = version.config as Record<string, Prisma.JsonValue>;
    await f.database.visualTemplateVersion.create({
      data: {
        templateId: version.templateId,
        version: 99999,
        config: { ...config, prompt: '长模板'.repeat(2000) },
      },
    });
    expect(
      await f.database.visualTemplateVersion.count({
        where: { templateId: version.templateId, version: 99999 },
      }),
    ).toBe(1);
  });
});
