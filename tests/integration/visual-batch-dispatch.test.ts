import { configureTestModels } from '../support/global-models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { VisualFactoryService } from '../../apps/api/src/modules/visual-factory/visual-factory.service';
import { encryptSecret } from '../../packages/security/src';
import type {
  AdminVisualTemplate,
  VisualCatalog,
  VisualForm,
} from '../../packages/contracts/src/visual-factory';
type Agent = ReturnType<typeof request.agent>;
describe('批量调度：跨用户轮转与生成限制快照', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    upstream: Awaited<ReturnType<typeof testUpstream>>;
  let admin: Agent,
    user: Agent,
    other: Agent,
    userId: string,
    modelId: string,
    materialId: string,
    engine: GenerationService['engine'];
  let catalog: VisualCatalog;
  async function write(agent: Agent, path: string, body: object, status = 201, method = 'post') {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
    return (
      method === 'delete'
        ? agent.delete('/api/v1' + path)
        : method === 'patch'
          ? agent.patch('/api/v1' + path)
          : agent.post('/api/v1' + path)
    )
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  function input(key = 'room-daylight', patch: Partial<VisualForm> = {}) {
    const t = catalog.templates.find((t) => t.key === key)!;
    return {
      form: {
        templateVersionId: t.versionId,
        modelId,
        selectedOptionIds: [],
        description: '保留真实窗景，改善采光',
        headline: '',
        copy: '',
        size: 'auto',
        materialIds: t.requiresReference ? [materialId] : [],
        instruction: '',
        ...patch,
      },
      idempotencyKey: randomUUID(),
    };
  }
  beforeAll(async () => {
    upstream = await testUpstream();
    f = await testApplication({ transport: upstream.transport });
    engine = f.app.get(GenerationService).engine;
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'visual_admin', password: fixturePassword });
    userId = (
      await write(user, '/auth/register', { username: 'visual_user', password: fixturePassword })
    ).body.user.id;
    await write(other, '/auth/register', { username: 'visual_other', password: fixturePassword });
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'visual',
        name: '视觉测试',
        enabled: true,
        periodCredits: '1000.00',
        priceMinor: '100',
      })
    ).body[0];
    const order = (
      await write(user, '/billing/orders', {
        planVersionId: plan.versions[0].id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;
    await write(admin, '/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '100',
      reason: '视觉创作测试收款',
    });
    const providerId = randomUUID();
    await f.database.provider.create({
      data: {
        id: providerId,
        name: '视觉上游',
        enabled: true,
        baseUrl: 'https://api.example.com/v1',
        encryptedApiKey: encryptSecret(
          upstream.state.key,
          '1'.repeat(64),
          'provider:' + providerId + ':api-key:v1',
        ),
      },
    });
    const pm = await f.database.providerModel.create({
      data: {
        providerId,
        upstreamId: 'visual-image',
        protocol: 'images_generations',
        capabilities: ['image-generation'],
        enabled: true,
        imageInput: 'auto',
        maxReferenceImages: 9,
      },
    });
    const m = await f.database.platformModel.create({
      data: {
        slug: 'visual-image',
        name: '视觉图片',
        kind: 'image-generation',
        enabled: true,
        routes: { create: { providerModelId: pm.id, enabled: true } },
        prices: {
          create: {
            version: 1,
            effectiveAt: new Date(Date.now() - 1000),
            creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '5' },
          },
        },
      },
    });
    modelId = m.id;
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
    materialId = (
      await user
        .post('/api/v1/materials')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .attach('file', png, { filename: 'hotel.png', contentType: 'image/png' })
        .expect(201)
    ).body.id;
    await configureTestModels(f.database);
    const { factory } = f.app.get(VisualFactoryService);
    let t = (await factory.adminTemplates()).find((t) => t.key === 'room-daylight')!;
    const config = {
      ...t.versions.find((v) => v.id === t.currentVersionId)!.config,
      allowBatch: true,
      creditsPerImage: '0.00',
    };
    t = (
      await write(admin, '/admin/visual-factory/templates/' + t.id + '/versions', {
        revision: t.revision,
        config,
      })
    ).body.find((r: AdminVisualTemplate) => r.id === t.id);
    await write(admin, '/admin/visual-factory/templates/' + t.id + '/publish', {
      revision: t.revision,
    });
    catalog = (await user.get('/api/v1/visual-factory/templates').expect(200)).body;
  });
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });
  it('管理员缩短限制后，已接收批次仍按原快照成功生成', async () => {
    const { factory, batches } = f.app.get(VisualFactoryService);
    const batch = (await write(user, '/visual-factory/batches', input())).body;
    const settings = await f.database.platformSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    try {
      await f.database.platformSettings.update({
        where: { id: 'default' },
        data: {
          generationRevision: { increment: 1 },
          generationLimits: { ...(settings.generationLimits as object), templatePromptChars: 1 },
        },
      });
      await batches.tick();
      const result = await batches.detail(userId, batch.id);
      expect(result.items[0]!.error).toBeNull();
      expect(result.items[0]!.creationId).not.toBeNull();
      const creation = await factory.detail(userId, result.items[0]!.creationId!);
      await engine.execute(creation.revisions[0]!.generation.id);
      expect((await batches.detail(userId, batch.id)).items[0]!.status).toBe('SUCCEEDED');
    } finally {
      await f.database.platformSettings.update({
        where: { id: 'default' },
        data: {
          generationRevision: { increment: 1 },
          generationLimits: settings.generationLimits!,
        },
      });
    }
  });
  it('跳过前三十个受限批次，新用户获得调度且旧批次在限流解除后继续', async () => {
    const { batches } = f.app.get(VisualFactoryService);
    const third = request.agent(f.app.getHttpServer());
    const thirdId = (
      await write(third, '/auth/register', {
        username: 'review_ready_user',
        password: fixturePassword,
      })
    ).body.user.id;
    const plan = (await f.database.planVersion.findFirstOrThrow()).id;
    for (const a of [other, third]) {
      const order = (
        await write(a, '/billing/orders', {
          planVersionId: plan,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        })
      ).body;
      await write(admin, '/admin/billing/orders/' + order.id + '/confirm', {
        amountMinor: '100',
        reason: 'Review isolated fixture',
      });
    }
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#369' } })
      .png()
      .toBuffer();
    async function upload(a: Agent) {
      const csrf = (await a.get('/api/v1/auth/csrf')).body.csrfToken;
      return (
        await a
          .post('/api/v1/materials')
          .set('Origin', 'http://localhost:3000')
          .set('x-csrf-token', csrf)
          .attach('file', png, { filename: 'review.png', contentType: 'image/png' })
          .expect(201)
      ).body.id as string;
    }
    const otherMaterial = await upload(other),
      thirdMaterial = await upload(third);
    for (const a of [user, other])
      for (let n = 0; n < 3; n++)
        await write(a, '/visual-factory/creations', input('free-general'));
    const baseForm = input().form;
    for (const [a, source] of [
      [user, materialId],
      [other, otherMaterial],
    ] as [Agent, string][])
      for (let n = 0; n < 15; n++)
        await write(a, '/visual-factory/batches', {
          form: { ...baseForm, materialIds: [source] },
          idempotencyKey: randomUUID(),
        });
    const last = (
      await write(third, '/visual-factory/batches', {
        form: { ...baseForm, materialIds: [thirdMaterial] },
        idempotencyKey: randomUUID(),
      })
    ).body;
    await batches.tick();
    // New arrivals wait for the next round; they cannot move this round's scan end.
    await write(third, '/visual-factory/batches', {
      form: { ...baseForm, materialIds: [thirdMaterial] },
      idempotencyKey: randomUUID(),
    });
    await batches.tick();
    const result = await batches.detail(thirdId, last.id);
    expect(result.items[0]!.creationId).not.toBeNull();
    expect(await f.database.aiRequest.count({ where: { userId: thirdId } })).toBe(1);
    const pending = await f.database.aiRequest.findMany({
      where: { userId: { not: thirdId }, status: 'PENDING' },
    });
    expect(pending).toHaveLength(6);
    for (const row of pending) await engine.execute(row.id);
    await batches.tick();
    expect(await f.database.visualBatchItem.count({ where: { creationId: { not: null } } })).toBe(
      8,
    );
    await batches.tick();
    expect(await f.database.aiRequest.count({ where: { userId: thirdId } })).toBe(2);
  }, 60000);
});
