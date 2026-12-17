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
  VisualBatchView,
  VisualCatalog,
  VisualCreationView,
  VisualForm,
  VisualHistoryPage,
} from '../../packages/contracts/src/visual-factory';
type Agent = ReturnType<typeof request.agent>;
describe('视图工厂：持久创作、模板版本、原任务幂等与用户隔离', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    upstream: Awaited<ReturnType<typeof testUpstream>>;
  let admin: Agent,
    user: Agent,
    other: Agent,
    userId: string,
    otherId: string,
    modelId: string,
    providerModelId: string,
    materialId: string,
    engine: GenerationService['engine'];
  let catalog: VisualCatalog,
    first: { creationId: string; revisionId: string; generation: { id: string } },
    second: typeof first;
  let firstBody: ReturnType<typeof input>;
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
  async function work(id = first.creationId) {
    return (await user.get('/api/v1/visual-factory/creations/' + id).expect(200))
      .body as VisualCreationView;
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
    otherId = (
      await write(other, '/auth/register', { username: 'visual_other', password: fixturePassword })
    ).body.user.id;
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
        planId: plan.id,
        planRevision: plan.revision,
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
    providerModelId = pm.id;
    const m = await f.database.platformModel.create({
      data: {
        slug: 'visual-image',
        name: '视觉图片',
        kind: 'image-generation',
        enabled: true,
        routes: { create: { providerModelId: pm.id, enabled: true } },
        creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '5' },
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
    catalog = (await user.get('/api/v1/visual-factory/templates').expect(200)).body;
  });
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });
  it('四个场景的动作卡片，用户拿不到系统提示词或草稿；认证、角色及 CSRF 生效', async () => {
    expect(catalog.templates).toHaveLength(31);
    expect(catalog.templates.filter((t) => t.scene === 'food')).toHaveLength(10);
    expect(catalog.templates.filter((t) => t.scene === 'promo')).toHaveLength(12);
    expect([
      ...new Set(catalog.templates.filter((t) => t.scene === 'food').map((t) => t.category)),
    ]).toEqual(['餐品', '环境']);
    expect([
      ...new Set(catalog.templates.filter((t) => t.scene === 'promo').map((t) => t.category)),
    ]).toEqual(['活动海报', '节日营销', '品牌宣传']);
    expect(catalog.templates.some((t) => t.name.includes('节日祝福'))).toBe(false);
    expect(new Set(catalog.templates.map((t) => t.scene)).size).toBe(4);
    expect(JSON.stringify(catalog)).not.toContain('不改写招牌');
    await request(f.app.getHttpServer()).get('/api/v1/visual-factory/templates').expect(401);
    await user.get('/api/v1/admin/visual-factory/templates').expect(403);
    await user
      .post('/api/v1/visual-factory/creations')
      .set('Origin', 'http://localhost:3000')
      .send(input())
      .expect(403);
    await write(
      user,
      '/visual-factory/creations',
      input('room-daylight', { materialIds: [] }),
      400,
    );
    await write(user, '/visual-factory/creations', input('free-general', { description: '' }), 400);
    for (const key of ['food-meal-compose', 'brand-collage']) {
      expect(catalog.templates.find((t) => t.key === key)?.minReferenceImages).toBe(2);
      const result = await write(
        user,
        '/visual-factory/creations',
        input(key, { materialIds: [materialId] }),
        400,
      );
      expect(result.body.message).toBe('此用途至少需要两张参考图片');
    }
    expect(await f.database.visualCreation.count()).toBe(0);
    expect(upstream.state.calls).toHaveLength(0);
  });
  it('首次生成同事务创建版本、Outbox、引用与容量预留；并发同 key 只创建一次', async () => {
    firstBody = input();
    first = (await write(user, '/visual-factory/creations', firstBody)).body;
    const duplicates = await Promise.all([
      write(user, '/visual-factory/creations', firstBody),
      write(user, '/visual-factory/creations', firstBody),
    ]);
    expect(duplicates.map((r) => r.body.creationId)).toEqual([first.creationId, first.creationId]);
    expect(await f.database.visualCreation.count()).toBe(1);
    expect(await f.database.visualRevision.count()).toBe(1);
    expect(await f.database.outboxEvent.count({ where: { topic: 'generation.image' } })).toBe(1);
    expect(
      (
        await f.database.storageReservation.findUniqueOrThrow({
          where: { requestId: first.generation.id },
        })
      ).state,
    ).toBe('HELD');
    await write(
      user,
      '/visual-factory/creations',
      { ...firstBody, form: { ...firstBody.form, description: '改了参数' } },
      409,
    );
    await engine.execute(first.generation.id);
    await engine.execute(first.generation.id);
    expect(upstream.state.calls).toHaveLength(1);
    expect(upstream.state.calls[0]!.body?.prompt).toContain('不添加不存在的设施');
    const w = await work();
    expect(w.revisions[0]!.generation.status).toBe('SUCCEEDED');
    expect(w.revisions[0]!.generation.charged).toBe('5.00');
    expect(w.revisions[0]!.form).toEqual({
      ...firstBody.form,
      modelId: undefined,
      selectedOptionIds: [],
    });
    expect(w.revisions[0]!.thumbnailUrl).toBeTruthy();
    const stored = await f.database.visualRevision.findUniqueOrThrow({
      where: { id: first.revisionId },
    });
    expect(stored.encryptedForm).not.toContain('真实窗景');
    expect(
      (await f.database.visualCreation.findUniqueOrThrow({ where: { id: first.creationId } }))
        .title,
    ).not.toContain('真实窗景');
  });
  it('从结果生成新版本并分支，旧结果不覆盖，计费与素材不重复', async () => {
    const r = (await work()).revisions[0]!,
      base = r.generation.assets[0]!.id;
    const body = {
      ...input('room-daylight', { materialIds: [base], instruction: '只让光线更柔和' }),
      parentId: r.id,
    };
    second = (
      await write(user, '/visual-factory/creations/' + first.creationId + '/revisions', body)
    ).body;
    await engine.execute(second.generation.id);
    const third = (
      await write(user, '/visual-factory/creations/' + first.creationId + '/revisions', {
        ...body,
        idempotencyKey: randomUUID(),
        form: { ...body.form, instruction: '保留原色，提高细节' },
      })
    ).body;
    await engine.execute(third.generation.id);
    const w = await work();
    expect(w.revisions.map((r) => r.parentId)).toEqual([null, first.revisionId, first.revisionId]);
    expect(w.revisions.map((r) => r.sequence)).toEqual([1, 2, 3]);
    expect(w.revisions.map((r) => r.generation.charged)).toEqual(['5.00', '5.00', '5.00']);
    expect(upstream.state.calls).toHaveLength(3);
    expect(await f.database.material.count({ where: { userId, source: 'AIGC' } })).toBe(3);
    expect(upstream.state.calls[1]!.body?.prompt).toContain('本轮调整要求：只让光线更柔和');
    expect(
      (await user.get('/api/v1/visual-factory/creations?scene=room&status=SUCCEEDED').expect(200))
        .body.total,
    ).toBe(1);
  });
  it('所有权、同作品父子、结果基准和模型数量上限由服务器验证', async () => {
    await other.get('/api/v1/visual-factory/creations/' + first.creationId).expect(404);
    const current = (await work()).revisions[0]!;
    const otherWork = (await write(user, '/visual-factory/creations', input('free-general'))).body;
    await engine.execute(otherWork.generation.id);
    await write(
      user,
      '/visual-factory/creations/' + otherWork.creationId + '/revisions',
      {
        ...input('free-general', {
          instruction: '改变光线',
          materialIds: [current.generation.assets[0]!.id],
        }),
        parentId: current.id,
      },
      404,
    );
    await write(
      user,
      '/visual-factory/creations/' + first.creationId + '/revisions',
      {
        ...input('room-daylight', { instruction: '改变光线', materialIds: [materialId] }),
        parentId: current.id,
      },
      409,
    );
    await f.database.providerModel.update({
      where: { id: providerModelId },
      data: { maxReferenceImages: 1 },
    });
    await write(
      user,
      '/visual-factory/creations',
      input('room-daylight', { materialIds: [materialId, current.generation.assets[0]!.id] }),
      400,
    );
    await f.database.providerModel.update({
      where: { id: providerModelId },
      data: { maxReferenceImages: 9 },
    });
    expect((await other.get('/api/v1/visual-factory/creations').expect(200)).body.total).toBe(0);
  });
  it('数据库拒绝改写版本、变更归属、跨用户请求和跨作品父子', async () => {
    await expect(
      f.database.visualRevision.update({
        where: { id: first.revisionId },
        data: { encryptedForm: 'tamper' },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualCreation.update({
        where: { id: first.creationId },
        data: { userId: otherId },
      }),
    ).rejects.toThrow();
    const old = await f.database.visualRevision.findUniqueOrThrow({
      where: { id: first.revisionId },
    });
    const otherWork = await f.database.visualCreation.findFirstOrThrow({
      where: { id: { not: first.creationId } },
    });
    await expect(
      f.database.visualRevision.create({
        data: {
          ...old,
          id: randomUUID(),
          requestId: second.generation.id,
          creationId: otherWork.id,
          sequence: 10,
          parentId: old.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualTemplateVersion.update({
        where: { id: catalog.templates[0]!.versionId },
        data: { version: 99 },
      }),
    ).rejects.toThrow();
  });
  it('草稿预览不调用模型，发布固定新版本；旧请求重试和历史快照仍可恢复', async () => {
    let t = (
      (await admin.get('/api/v1/admin/visual-factory/templates').expect(200))
        .body as AdminVisualTemplate[]
    ).find((t) => t.key === 'room-daylight')!;
    const published = t.published!;
    expect(published.name).toBe(catalog.templates.find((v) => v.id === t.id)!.name);
    expect(t).not.toHaveProperty('versions');
    const count = upstream.state.calls.length,
      config = { ...published, prompt: '新的客房模板', defaultModelId: modelId };
    const preview = await write(admin, '/admin/visual-factory/templates/preview', {
      scene: t.scene,
      config,
    });
    expect(preview.body.prompt).toContain('新的客房模板');
    expect(upstream.state.calls).toHaveLength(count);
    const initialRevision = t.revision;
    t = (
      (
        await write(admin, '/admin/visual-factory/templates/' + t.id + '/versions', {
          revision: t.revision,
          config,
        })
      ).body as AdminVisualTemplate[]
    ).find((v) => v.id === t.id)!;
    expect(t).toMatchObject({ draft: config, published });
    await write(
      admin,
      '/admin/visual-factory/templates/' + t.id + '/publish',
      { revision: initialRevision },
      409,
    );
    const updated = (
      (
        await write(admin, '/admin/visual-factory/templates/' + t.id + '/publish', {
          revision: t.revision,
        })
      ).body as AdminVisualTemplate[]
    ).find((v) => v.id === t.id)!;
    expect(updated).toMatchObject({ draft: null, published: config });
    expect(updated).not.toHaveProperty('versions');
    await write(user, '/visual-factory/creations', input(), 409);
    expect((await write(user, '/visual-factory/creations', firstBody)).body.creationId).toBe(
      first.creationId,
    );
    expect((await work()).revisions[0]!.template.version).toBe(1);
    await write(
      admin,
      '/admin/visual-factory/templates/' + t.id,
      { revision: updated.revision, enabled: false, sort: 0 },
      200,
      'patch',
    );
    expect((await write(user, '/visual-factory/creations', firstBody)).body.creationId).toBe(
      first.creationId,
    );
    expect(
      (await user.get('/api/v1/visual-factory/templates')).body.templates.some(
        (v: { key: string }) => v.key === 'room-daylight',
      ),
    ).toBe(false);
  });
  it('新版本输入被活跃任务保护，删除基准后保留记录并阻止继续使用', async () => {
    const w = await work(),
      base = w.revisions[0]!.generation.assets[0]!.id;
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    const pending = (
      await write(user, '/visual-factory/creations', input('free-general', { materialIds: [base] }))
    ).body;
    await user
      .delete('/api/v1/materials/' + base)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({})
      .expect(409);
    await engine.execute(pending.generation.id);
    await user
      .delete('/api/v1/materials/' + base)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({})
      .expect(200);
    expect((await work()).revisions[0]!.generation.assets[0]!.available).toBe(false);
    // Other available room template cannot bypass base/template association.
    await write(
      user,
      '/visual-factory/creations/' + first.creationId + '/revisions',
      {
        ...input('lobby-floor', { instruction: '继续调整', materialIds: [base] }),
        parentId: first.revisionId,
      },
      400,
    );
    expect(await f.database.visualRevision.count({ where: { creationId: first.creationId } })).toBe(
      3,
    );
  });
  it('缺少容量拒绝前不留下作品；失败保留原请求、不自动再次调用', async () => {
    await f.database.storageAccount.update({ where: { userId }, data: { quotaOverride: 1n } });
    const before = await f.database.visualCreation.count();
    await write(user, '/visual-factory/creations', input('free-general'), 413);
    expect(await f.database.visualCreation.count()).toBe(before);
    await f.database.storageAccount.update({
      where: { userId },
      data: { quotaOverride: null },
    });
    const b = input('free-general'),
      r = (await write(user, '/visual-factory/creations', b)).body;
    upstream.state.invalid = true;
    await engine.execute(r.generation.id);
    upstream.state.invalid = false;
    expect((await work(r.creationId)).revisions[0]!.generation.status).toBe('FAILED');
    const calls = upstream.state.calls.length;
    await write(user, '/visual-factory/creations', b);
    await engine.execute(r.generation.id);
    expect(upstream.state.calls).toHaveLength(calls);
    const retryBody = { revisionId: r.revisionId, idempotencyKey: randomUUID() };
    const retry = (
      await write(user, '/visual-factory/creations/' + r.creationId + '/retry', retryBody)
    ).body;
    const duplicate = (
      await write(user, '/visual-factory/creations/' + r.creationId + '/retry', retryBody)
    ).body;
    expect(duplicate.generation.id).toBe(retry.generation.id);
    expect(retry.generation.id).not.toBe(r.generation.id);
    await engine.execute(retry.generation.id);
    const retried = await work(r.creationId);
    expect(retried.revisions).toHaveLength(2);
    expect(retried.revisions[0]!.generation.charged).toBe('0.00');
    expect(retried.revisions[1]!.generation.status).toBe('SUCCEEDED');
    expect(retried.revisions[1]!.form).toEqual(retried.revisions[0]!.form);
    expect(upstream.state.calls.at(-1)!.body).toEqual(upstream.state.calls[calls - 1]!.body);
  });
  it('创作可重命名，不创建额外请求、素材或积分流水', async () => {
    const a = (await write(user, '/visual-factory/creations', input('free-general'))).body;
    await engine.execute(a.generation.id);
    const before = await Promise.all([
      f.database.aiRequest.count({ where: { userId } }),
      f.database.material.count({ where: { userId } }),
      f.database.creditLedger.count({ where: { userId } }),
    ]);
    const calls = upstream.state.calls.length;
    await write(
      user,
      '/visual-factory/creations/' + a.creationId,
      { title: '我命名的庭院作品' },
      200,
      'patch',
    );
    expect((await work(a.creationId)).title).toBe('我命名的庭院作品');
    expect(upstream.state.calls).toHaveLength(calls);
    expect(
      await Promise.all([
        f.database.aiRequest.count({ where: { userId } }),
        f.database.material.count({ where: { userId } }),
        f.database.creditLedger.count({ where: { userId } }),
      ]),
    ).toEqual(before);
  });
  it('删除整项创作及其入口，幂等/隔离/CSRF 生效；素材、请求、版本和积分保持完整', async () => {
    const path = '/visual-factory/creations/' + first.creationId;
    const before = await Promise.all([
      f.database.material.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
      f.database.creditLedger.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
      f.database.storageAccount.findUniqueOrThrow({ where: { userId } }),
      f.database.visualRevision.findMany({ where: { creationId: first.creationId } }),
    ]);
    const total = (await user.get('/api/v1/visual-factory/creations').expect(200)).body.total;
    await user
      .delete('/api/v1' + path)
      .set('Origin', 'http://localhost:3000')
      .send({})
      .expect(403);
    await write(other, path, {}, 404, 'delete');
    await Promise.all([write(user, path, {}, 200, 'delete'), write(user, path, {}, 200, 'delete')]);
    expect((await user.get('/api/v1/visual-factory/creations').expect(200)).body.total).toBe(
      total - 1,
    );
    expect(
      (
        await user.get('/api/v1/visual-factory/creations?scene=room&status=SUCCEEDED').expect(200)
      ).body.items.some((w: { id: string }) => w.id === first.creationId),
    ).toBe(false);
    await user.get('/api/v1' + path).expect(404);
    await write(user, path, { title: '不能复原' }, 404, 'patch');
    const calls = upstream.state.calls.length;
    await write(user, '/visual-factory/creations', firstBody, 404);
    expect(upstream.state.calls).toHaveLength(calls);
    const available = before[3]![1]!.requestId;
    const generation = await engine.view(available, userId);
    const template = catalog.templates.find((t) => t.key === 'room-daylight')!;
    const published = await f.database.visualTemplate.findUniqueOrThrow({
      where: { id: template.id },
    });
    await f.database.visualTemplate.update({ where: { id: template.id }, data: { enabled: true } });
    await write(
      user,
      path + '/revisions',
      {
        ...input('room-daylight', {
          templateVersionId: published.currentVersionId!,
          materialIds: [generation.assets[0]!.id],
          instruction: '不能继续已删除作品',
        }),
        parentId: before[3]![1]!.id,
      },
      404,
    );
    expect(
      await Promise.all([
        f.database.material.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
        f.database.creditLedger.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
        f.database.storageAccount.findUniqueOrThrow({ where: { userId } }),
        f.database.visualRevision.findMany({ where: { creationId: first.creationId } }),
      ]),
    ).toEqual(before);
    expect(
      await f.database.auditLog.count({
        where: { action: 'visual.deleted', targetId: first.creationId },
      }),
    ).toBe(1);
    await expect(
      f.database.visualCreation.update({
        where: { id: first.creationId },
        data: { deletedAt: null },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualCreation.delete({ where: { id: first.creationId } }),
    ).rejects.toThrow();
  });
  it('待执行创作可删除入口，原任务仍只执行一次并正常计费、入素材库', async () => {
    const body = input('free-general');
    const pending = (await write(user, '/visual-factory/creations', body)).body;
    const calls = upstream.state.calls.length;
    await write(user, '/visual-factory/creations/' + pending.creationId, {}, 200, 'delete');
    await write(user, '/visual-factory/creations', body, 404);
    await engine.execute(pending.generation.id);
    await engine.execute(pending.generation.id);
    expect(upstream.state.calls.length).toBe(calls + 1);
    const result = await engine.view(pending.generation.id, userId);
    expect(result.status).toBe('SUCCEEDED');
    expect(result.charged).toBe('5.00');
    expect(
      (await user.get('/api/v1/materials/' + result.assets[0]!.id).expect(200)).body.state,
    ).toBe('READY');
    expect(
      (await user.get('/api/v1/visual-factory/creations').expect(200)).body.items,
    ).not.toContainEqual(expect.objectContaining({ id: pending.creationId }));
    const stale = await f.database.session.findFirstOrThrow({
      where: { userId: otherId, revokedAt: null },
    });
    await f.database.session.update({ where: { id: stale.id }, data: { revokedAt: new Date() } });
    const factory = f.app.get(VisualFactoryService).factory;
    await expect(factory.remove(otherId, stale.id, pending.creationId)).rejects.toThrow(
      '会话已变化',
    );
  });
  it('旧图片列表、导入和删除接口已移除；旧请求、素材、容量及积分不受影响', async () => {
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    const old = await engine.create(userId, session.id, {
      modelId,
      prompt: '历史功能移除测试',
      size: 'auto',
      quality: 'auto',
      idempotencyKey: randomUUID(),
    });
    await engine.execute(old.id);
    const result = await engine.view(old.id, userId);
    const snapshot = () =>
      Promise.all([
        f.database.aiRequest.findUniqueOrThrow({ where: { id: old.id } }),
        f.database.material.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
        f.database.storageAccount.findUniqueOrThrow({ where: { userId } }),
        f.database.creditLedger.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
        f.database.visualCreation.count({ where: { userId } }),
        f.database.visualRevision.count({ where: { userId } }),
      ]);
    const before = await snapshot();
    const calls = upstream.state.calls.length;
    const path = '/visual-factory/legacy/' + old.id;
    await user.get('/api/v1/visual-factory/legacy').expect(404);
    await write(user, path, {}, 404, 'delete');
    await write(user, '/visual-factory/import', { requestId: old.id }, 404);
    await write(user, '/visual-factory/import', { requestId: second.generation.id }, 404);
    await user.get('/api/v1/materials/' + result.assets[0]!.id).expect(200);
    expect(await snapshot()).toEqual(before);
    expect(upstream.state.calls).toHaveLength(calls);
    expect((await engine.view(old.id, userId)).status).toBe('SUCCEEDED');
    expect(
      await f.database.auditLog.count({
        where: { action: 'visual.legacy.deleted', targetId: old.id },
      }),
    ).toBe(0);
    // 已发布的旧删除标记仍保留，不因入口移除而允许复原历史数据。
    await f.database.aiRequest.update({
      where: { id: old.id },
      data: { visualHistoryDeletedAt: new Date() },
    });
    await expect(
      f.database.aiRequest.update({
        where: { id: old.id },
        data: { visualHistoryDeletedAt: null },
      }),
    ).rejects.toThrow();
  });
  it('套餐合成把两张真实参考图传入原生成链，后续可只用成图继续调整', async () => {
    const png = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#b34032' },
    })
      .png()
      .toBuffer();
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    const extra = (
      await user
        .post('/api/v1/materials')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .attach('file', png, { filename: 'dish.png', contentType: 'image/png' })
        .expect(201)
    ).body.id as string;
    const body = input('food-meal-compose', {
      materialIds: [materialId, extra],
      description: '两道菜合成套餐照片',
    });
    const calls = upstream.state.calls.length;
    const created = (await write(user, '/visual-factory/creations', body)).body;
    expect((await write(user, '/visual-factory/creations', body)).body.creationId).toBe(
      created.creationId,
    );
    await engine.execute(created.generation.id);
    const call = upstream.state.calls.at(-1)!;
    expect(call.body?.images).toHaveLength(2);
    expect(
      new Set((call.body!.images as { image_url: string }[]).map((image) => image.image_url)).size,
    ).toBe(2);
    expect(call.body?.prompt).toContain('所有参考图共同参与合成');
    expect(call.body?.prompt).not.toContain('后续图片为补充参考');
    const initial = (await work(created.creationId)).revisions[0]!;
    expect(initial.generation.charged).toBe('5.00');
    const refinement = (
      await write(user, '/visual-factory/creations/' + created.creationId + '/revisions', {
        ...input('food-meal-compose', {
          materialIds: [initial.generation.assets[0]!.id],
          instruction: '只调亮桌面',
        }),
        parentId: initial.id,
      })
    ).body;
    await engine.execute(refinement.generation.id);
    expect(upstream.state.calls).toHaveLength(calls + 2);
    expect(upstream.state.calls.at(-1)!.body?.images).toHaveLength(1);
    expect(upstream.state.calls.at(-1)!.body?.prompt).toContain('本轮以第一张已生成图片为基准');
    expect((await work(created.creationId)).revisions).toHaveLength(2);
  });
  it('餐具双上传按角色固定顺序，选传餐具不额外计费，四张菜品共用一张参考图', async () => {
    const { factory, batches } = f.app.get(VisualFactoryService);
    const upload = async (agent: Agent, color: string) => {
      const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
      const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: color } })
        .png()
        .toBuffer();
      return (
        await agent
          .post('/api/v1/materials')
          .set('Origin', 'http://localhost:3000')
          .set('x-csrf-token', csrf)
          .attach('file', png, { filename: 'plate.png', contentType: 'image/png' })
          .expect(201)
      ).body.id as string;
    };
    const target = await upload(user, '#00aacc');
    await write(
      other,
      '/auth/login',
      { identifier: 'visual_other', password: fixturePassword },
      200,
    );
    const foreignTarget = await upload(other, '#ccaa00');
    const dishes = [materialId];
    for (const color of ['#aa0000', '#00aa00', '#0000aa']) dishes.push(await upload(user, color));
    const original = catalog.templates.find((t) => t.key === 'food-plate')!;
    expect(original.referenceMode).toBe('tableware');
    const ordinary = (await factory.adminTemplates()).find((t) => t.key === 'food-background')!;
    const ordinaryConfig = ordinary.published!;
    await write(
      admin,
      '/admin/visual-factory/templates/' + ordinary.id + '/versions',
      {
        revision: ordinary.revision,
        config: { ...ordinaryConfig, referenceMode: 'tableware' },
      },
      400,
    );
    await write(
      admin,
      '/admin/visual-factory/templates',
      {
        id: randomUUID(),
        scene: 'food',
        config: { ...ordinaryConfig, referenceMode: 'tableware' },
      },
      400,
    );
    const body = input('food-plate', { materialIds: [materialId], tablewareMaterialId: target });
    await write(
      user,
      '/visual-factory/creations',
      {
        ...body,
        idempotencyKey: randomUUID(),
        form: { ...body.form, tablewareMaterialId: materialId },
      },
      400,
    );
    await write(
      user,
      '/visual-factory/creations',
      {
        ...body,
        idempotencyKey: randomUUID(),
        form: { ...body.form, tablewareMaterialId: foreignTarget },
      },
      400,
    );
    await write(
      user,
      '/visual-factory/creations',
      input('room-daylight', { tablewareMaterialId: target }),
      400,
    );
    const single = (await write(user, '/visual-factory/creations', body)).body;
    await engine.execute(single.generation.id);
    const first = (await work(single.creationId)).revisions[0]!;
    expect(first.form.materialIds).toEqual([materialId]);
    expect(first.form.tablewareMaterialId).toBe(target);
    expect(first.generation.references.map((r) => r.id)).toEqual([materialId, target]);
    expect(first.generation.charged).toBe('5.00');
    expect(upstream.state.calls.at(-1)!.body?.images).toHaveLength(2);
    expect(upstream.state.calls.at(-1)!.body?.prompt).toContain('第二张图片仅为目标盘子／餐具参考');
    const noTarget = (await write(user, '/visual-factory/creations', input('food-plate'))).body;
    await engine.execute(noTarget.generation.id);
    expect(upstream.state.calls.at(-1)!.body?.images).toHaveLength(1);
    expect((await work(noTarget.creationId)).revisions[0]!.generation.charged).toBe('5.00');
    let t = (await factory.adminTemplates()).find((t) => t.key === 'food-plate')!;
    t = (
      await write(admin, '/admin/visual-factory/templates/' + t.id + '/versions', {
        revision: t.revision,
        config: {
          ...t.published!,
          allowBatch: true,
          creditsPerImage: '2.00',
        },
      })
    ).body.find((row: AdminVisualTemplate) => row.id === t.id);
    t = (
      await write(admin, '/admin/visual-factory/templates/' + t.id + '/publish', {
        revision: t.revision,
      })
    ).body.find((row: AdminVisualTemplate) => row.id === t.id);
    const templateVersionId = (await factory.catalog()).templates.find(
      (row) => row.id === t.id,
    )!.versionId;
    const batchBody = {
      ...body,
      idempotencyKey: randomUUID(),
      form: { ...body.form, templateVersionId, materialIds: dishes },
    };
    await f.database.providerModel.update({
      where: { id: providerModelId },
      data: { maxReferenceImages: 1 },
    });
    await write(user, '/visual-factory/batches', batchBody, 409);
    await f.database.providerModel.update({
      where: { id: providerModelId },
      data: { maxReferenceImages: 9 },
    });
    const batch = (await write(user, '/visual-factory/batches', batchBody)).body;
    expect(batch.items).toHaveLength(4);
    expect((await write(user, '/visual-factory/batches', batchBody)).body.id).toBe(batch.id);
    await write(user, '/materials/' + target, {}, 409, 'delete');
    const before = await f.database.aiRequest.count();
    for (let index = 0; index < 4; index++) {
      await batches.tick();
      const row = await batches.detail(userId, batch.id);
      const creation = await factory.detail(userId, row.items[index]!.creationId!);
      const r = creation.revisions[0]!;
      expect(r.generation.references.map((ref) => ref.id)).toEqual([dishes[index], target]);
      await engine.execute(r.generation.id);
      expect(upstream.state.calls.at(-1)!.body?.images).toHaveLength(2);
    }
    const completed = await batches.detail(userId, batch.id);
    expect(completed.items.map((item) => item.charged)).toEqual(Array(4).fill('2.00'));
    expect(await f.database.aiRequest.count()).toBe(before + 4);
    await write(user, '/materials/' + target, {}, 200, 'delete');
    await expect(
      f.database.visualBatch.create({
        data: {
          id: randomUUID(),
          userId,
          sessionId: randomUUID(),
          templateVersionId,
          creditEpoch: 0,
          idempotencyKey: randomUUID(),
          payloadHash: '0'.repeat(64),
          encryptedInput: 'test',
          tablewareMaterialId: foreignTarget,
        },
      }),
    ).rejects.toThrow();
  });
  it('批量逐张排队、重复提交幂等、选项与单价锁定，刷新恢复且不混合原图', async () => {
    const { batches, factory } = f.app.get(VisualFactoryService);
    let t = (await factory.adminTemplates()).find((t) => t.key === 'room-bedding')!;
    const car = randomUUID(),
      tree = randomUUID();
    const config = {
      ...t.published!,
      description: '只展示在首页的功能描述',
      prompt: '后台批量专用提示词',
      allowBatch: true,
      creditsPerImage: '2.35',
      options: [
        { id: car, label: '移除车辆', prompt: '移除车辆并补齐地面' },
        { id: tree, label: '移除树木', prompt: '删除树木专用要求' },
      ],
    };
    t = (
      await write(admin, '/admin/visual-factory/templates/' + t.id + '/versions', {
        revision: t.revision,
        config,
      })
    ).body.find((r: AdminVisualTemplate) => r.id === t.id);
    t = (
      await write(admin, '/admin/visual-factory/templates/' + t.id + '/publish', {
        revision: t.revision,
      })
    ).body.find((r: AdminVisualTemplate) => r.id === t.id);
    const publicCatalog = (await user.get('/api/v1/visual-factory/templates'))
      .body as VisualCatalog;
    const card = publicCatalog.templates.find((r) => r.id === t.id)!;
    expect(card).toMatchObject({
      allowBatch: true,
      creditsPerImage: '2.35',
      description: config.description,
    });
    expect(card.options).toEqual([
      { id: car, label: '移除车辆' },
      { id: tree, label: '移除树木' },
    ]);
    expect(JSON.stringify(publicCatalog)).not.toContain(config.prompt);
    expect(JSON.stringify(publicCatalog)).not.toContain(config.options[0]!.prompt);
    expect(card).not.toHaveProperty('styles');
    const refs = [materialId];
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    for (const color of ['#842342', '#342184', '#214284']) {
      const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: color } })
        .png()
        .toBuffer();
      refs.push(
        (
          await user
            .post('/api/v1/materials')
            .set('Origin', 'http://localhost:3000')
            .set('x-csrf-token', csrf)
            .attach('file', png, { filename: 'batch.png', contentType: 'image/png' })
            .expect(201)
        ).body.id,
      );
    }
    const body = {
      form: {
        ...input('room-bedding').form,
        templateVersionId: card.versionId,
        materialIds: refs,
        selectedOptionIds: [car],
        style: '已移除的旧风格',
        description: config.description,
      },
      idempotencyKey: randomUUID(),
    };
    await f.database.providerModel.update({
      where: { id: providerModelId },
      data: { maxReferenceImages: 1 },
    });
    const countsBefore = await f.database.aiRequest.count();
    const first = (await write(user, '/visual-factory/batches', body)).body;
    expect((await write(user, '/visual-factory/batches', body)).body.id).toBe(first.id);
    await write(
      user,
      '/visual-factory/batches',
      { ...body, form: { ...body.form, selectedOptionIds: [] } },
      409,
    );
    await write(
      user,
      '/visual-factory/batches',
      {
        ...body,
        idempotencyKey: randomUUID(),
        form: { ...body.form, selectedOptionIds: [randomUUID()] },
      },
      409,
    );
    await write(user, '/visual-factory/creations', { ...body, idempotencyKey: randomUUID() }, 400);
    await write(
      other,
      '/auth/login',
      { identifier: 'visual_other', password: fixturePassword },
      200,
    );
    await other.get('/api/v1/visual-factory/batches/' + first.id).expect(404);
    await write(user, '/materials/' + refs[3], {}, 409, 'delete');
    // Change the live price and disable batching while this accepted batch is still waiting.
    t = (
      await write(admin, '/admin/visual-factory/templates/' + t.id + '/versions', {
        revision: t.revision,
        config: { ...config, allowBatch: false, creditsPerImage: '8.00' },
      })
    ).body.find((r: AdminVisualTemplate) => r.id === t.id);
    t = (
      await write(admin, '/admin/visual-factory/templates/' + t.id + '/publish', {
        revision: t.revision,
      })
    ).body.find((r: AdminVisualTemplate) => r.id === t.id);
    const current = (await factory.catalog()).templates.find((r) => r.id === t.id)!;
    await write(
      user,
      '/visual-factory/batches',
      {
        ...body,
        idempotencyKey: randomUUID(),
        form: { ...body.form, templateVersionId: current.versionId },
      },
      400,
    );
    for (let n = 0; n < 4; n++) await batches.tick();
    let row = await batches.detail(userId, first.id);
    expect(row.items.map((i) => i.status)).toEqual(['PENDING', 'PENDING', 'PENDING', 'QUEUED']);
    const callCount = upstream.state.calls.length;
    for (const item of row.items.slice(0, 3)) {
      const creation = await factory.detail(userId, item.creationId!);
      await engine.execute(creation.revisions[0]!.generation.id);
    }
    await batches.tick();
    row = await batches.detail(userId, first.id);
    const last = await factory.detail(userId, row.items[3]!.creationId!);
    await engine.execute(last.revisions[0]!.generation.id);
    await batches.tick();
    row = (await user.get('/api/v1/visual-factory/batches/' + first.id).expect(200)).body;
    expect(row.items.map((i) => i.status)).toEqual(Array(4).fill('SUCCEEDED'));
    expect(row.items.map((i) => i.charged)).toEqual(Array(4).fill('2.35'));
    const result = row as VisualBatchView;
    const history = (await user.get('/api/v1/visual-factory/history').expect(200))
      .body as VisualHistoryPage;
    const creationIds = new Set(result.items.map((item) => item.creationId));
    expect(creationIds.size).toBe(4);
    expect(history.items.filter((item) => creationIds.has(item.id))).toMatchObject(
      Array.from({ length: 4 }, () => ({
        title: expect.stringContaining(config.name + '创作'),
        status: 'SUCCEEDED',
        versionCount: 1,
        thumbnailUrl: expect.any(String),
      })),
    );
    expect(await f.database.aiRequest.count()).toBe(countsBefore + 4);
    expect(upstream.state.calls).toHaveLength(callCount + 4);
    for (const call of upstream.state.calls.slice(callCount)) {
      expect(call.body?.images).toHaveLength(1);
      expect(call.body?.prompt).toContain('后台批量专用提示词');
      expect(call.body?.prompt).toContain('移除车辆并补齐地面');
      expect(call.body?.prompt).not.toContain(config.description);
      expect(call.body?.prompt).not.toContain('删除树木专用要求');
      expect(call.body?.prompt).not.toContain('已移除的旧风格');
    }
    const revisions = await f.database.visualRevision.findMany({
      where: { creationId: { in: row.items.map((i) => i.creationId!) } },
    });
    for (const r of revisions) {
      const usage = await f.database.usageRecord.findFirstOrThrow({
        where: { attempt: { requestId: r.requestId } },
      });
      expect(usage.priceSnapshot).toMatchObject({ creditRates: { creditsPerImage: '2.35' } });
    }
    // New database guards prevent rewriting accepted inputs and cross-user relationships.
    await expect(
      f.database.visualBatch.update({
        where: { id: first.id },
        data: { encryptedInput: 'tampered' },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualBatchItem.update({
        where: { id: row.items[0]!.id },
        data: { userId: otherId },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualBatchItem.create({
        data: { batchId: first.id, userId: otherId, materialId, position: 8 },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualTemplateVersion.create({
        data: { templateId: t.id, version: 99, config: { ...config, creditsPerImage: '-1' } },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualTemplateVersion.create({
        data: {
          templateId: t.id,
          version: 100,
          config: { ...config, options: [config.options[0]!, config.options[0]!] },
        },
      }),
    ).rejects.toThrow();
  });
  it('自由创作统一单价、个人卡片复用和历史锁价，助手内部生图仍走模型价格', async () => {
    const { factory } = f.app.get(VisualFactoryService);
    const path = '/admin/visual-factory/templates/free-price';
    await user.get('/api/v1' + path).expect(403);
    await write(user, path, { revision: 0, creditsPerImage: '1.00' }, 403, 'patch');
    const initial = (await admin.get('/api/v1' + path).expect(200)).body;
    expect(initial).toMatchObject({ revision: 0, versionId: null, creditsPerImage: '5.00' });
    for (const value of ['-1', '1.001', '1e2'])
      await write(admin, path, { revision: 0, creditsPerImage: value }, 400, 'patch');
    const templateBefore = await f.database.visualTemplate.findUniqueOrThrow({
      where: { key: 'free-general' },
    });
    const price = (await write(admin, path, { revision: 0, creditsPerImage: '2.25' }, 200, 'patch'))
      .body;
    await write(admin, path, { revision: 0, creditsPerImage: '8.00' }, 409, 'patch');
    expect(
      await f.database.visualTemplate.findUniqueOrThrow({ where: { id: templateBefore.id } }),
    ).toEqual(templateBefore);
    const form = { ...input('free-general').form, freePriceVersionId: price.versionId };
    const firstBody = { form, idempotencyKey: randomUUID() };
    const pending = (await write(user, '/visual-factory/creations', firstBody)).body;
    const price2 = (
      await write(admin, path, { revision: 1, creditsPerImage: '3.50' }, 200, 'patch')
    ).body;
    await engine.execute(pending.generation.id);
    expect((await engine.view(pending.generation.id, userId)).charged).toBe('2.25');
    expect((await write(user, '/visual-factory/creations', firstBody)).body.creationId).toBe(
      pending.creationId,
    );
    await write(user, '/visual-factory/creations', { form, idempotencyKey: randomUUID() }, 409);
    const live = (await user.get('/api/v1/visual-factory/templates')).body as VisualCatalog;
    expect(live.templates.find((t) => t.key === 'free-general')).toMatchObject({
      creditsPerImage: '3.50',
      freePriceVersionId: price2.versionId,
    });
    for (const name of ['自由卡片甲', '自由卡片乙'])
      await write(user, '/visual-factory/cards', { name, form });
    const cards = (await factory.savedCards(userId)).filter((c) => c.name.startsWith('自由卡片'));
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.form.freePriceVersionId).toBe(price2.versionId);
      const created = (
        await write(user, '/visual-factory/creations', {
          form: card.form,
          idempotencyKey: randomUUID(),
        })
      ).body;
      await engine.execute(created.generation.id);
      expect((await engine.view(created.generation.id, userId)).charged).toBe('3.50');
    }
    // Trusted assistant extension: no free-creation price is applied and no agent code is changed.
    const session = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    const assistant = await factory.submit(
      userId,
      session.id,
      { form: { ...form, freePriceVersionId: price2.versionId }, idempotencyKey: randomUUID() },
      undefined,
      {
        context: { facts: '', preferences: [] },
        validate: async () => {},
        attach: async () => {},
      },
    );
    await engine.execute(assistant.generation.id);
    expect((await engine.view(assistant.generation.id, userId)).charged).toBe('5.00');
    // A failed free-creation request can be explicitly retried at its original locked price.
    const failed = (
      await write(user, '/visual-factory/creations', {
        form: { ...form, freePriceVersionId: price2.versionId },
        idempotencyKey: randomUUID(),
      })
    ).body;
    upstream.state.status = 500;
    await engine.execute(failed.generation.id);
    upstream.state.status = 200;
    await write(admin, path, { revision: 2, creditsPerImage: '4.00' }, 200, 'patch');
    const retry = (
      await write(user, '/visual-factory/creations/' + failed.creationId + '/retry', {
        revisionId: failed.revisionId,
        idempotencyKey: randomUUID(),
      })
    ).body;
    await engine.execute(retry.generation.id);
    expect((await engine.view(retry.generation.id, userId)).charged).toBe('3.50');
    const attempt = await f.database.aiAttempt.findFirstOrThrow({
      where: { requestId: retry.generation.id },
    });
    expect(attempt.routeSnapshot).toMatchObject({
      priceSource: 'visual-free',
      freePriceVersionId: price2.versionId,
    });
    await expect(
      f.database.visualFreePriceVersion.update({
        where: { id: price.versionId },
        data: { amount: 1n },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.visualFreePriceVersion.delete({ where: { id: price.versionId } }),
    ).rejects.toThrow();
    await expect(
      f.database.visualFreePriceVersion.create({ data: { version: 0, amount: 1n } }),
    ).rejects.toThrow();
    await expect(
      f.database.visualFreePriceVersion.create({ data: { version: 99, amount: -1n } }),
    ).rejects.toThrow();
  });
  it('卡片收费封顶后零余额仍能使用免费批量，失败项不自动重调且免收', async () => {
    const { batches, factory } = f.app.get(VisualFactoryService);
    let t = (await factory.adminTemplates()).find((t) => t.key === 'room-bedding')!;
    const base = t.published!;
    async function publish(creditsPerImage: string, allowBatch: boolean) {
      t = (
        await write(admin, '/admin/visual-factory/templates/' + t.id + '/versions', {
          revision: t.revision,
          config: { ...base, creditsPerImage, allowBatch, options: [] },
        })
      ).body.find((r: AdminVisualTemplate) => r.id === t.id);
      t = (
        await write(admin, '/admin/visual-factory/templates/' + t.id + '/publish', {
          revision: t.revision,
        })
      ).body.find((r: AdminVisualTemplate) => r.id === t.id);
      return (await factory.catalog()).templates.find((r) => r.id === t.id)!.versionId;
    }
    const paidVersionId = await publish('99999.00', false);
    const paid = (
      await write(user, '/visual-factory/creations', {
        ...input('room-bedding'),
        form: { ...input('room-bedding').form, templateVersionId: paidVersionId },
      })
    ).body;
    await engine.execute(paid.generation.id);
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('0.00');
    const source = (await factory.detail(userId, paid.creationId)).revisions[0]!.generation
      .assets[0]!.id;
    const freeVersionId = await publish('0.00', true);
    const batch = (
      await write(user, '/visual-factory/batches', {
        form: {
          ...input('room-bedding').form,
          templateVersionId: freeVersionId,
          materialIds: [materialId, source],
        },
        idempotencyKey: randomUUID(),
      })
    ).body;
    await batches.tick();
    await batches.tick();
    const pending = await batches.detail(userId, batch.id);
    const count = upstream.state.calls.length;
    for (const [index, item] of pending.items.entries()) {
      upstream.state.status = index === 0 ? 500 : 200;
      const creation = await factory.detail(userId, item.creationId!);
      await engine.execute(creation.revisions[0]!.generation.id);
    }
    upstream.state.status = 200;
    await batches.tick();
    const done = await batches.detail(userId, batch.id);
    expect(done.items.map((i) => i.status)).toEqual(['FAILED', 'SUCCEEDED']);
    expect(done.items.map((i) => i.charged)).toEqual(['0.00', '0.00']);
    expect(upstream.state.calls).toHaveLength(count + 2);
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('0.00');
  });
  it('图片与视频统一按时间分页，场景和状态筛选适用于全部作品', async () => {
    const db = f.database;
    const videoModel = await db.platformModel.create({
      data: { kind: 'video-generation', slug: 'history-video', name: '记录测试视频模型' },
    });
    const base = Date.UTC(2030, 0, 20);
    const day = 24 * 60 * 60 * 1000;
    const videoIds = await Promise.all(
      Array.from({ length: 12 }, async (_, index) => {
        const id = randomUUID();
        const createdAt = new Date(base - index * day);
        const status = index === 1 ? 'FAILED' : 'SUCCEEDED';
        await db.aiRequest.create({
          data: {
            id,
            userId,
            createdAt,
            status,
            platformModelId: videoModel.id,
            creditRates: {},
            purpose: 'visual-video',
            idempotencyKey: id,
            payloadHash: '0'.repeat(64),
          },
        });
        await db.generationJob.create({
          data: {
            userId,
            requestId: id,
            queueJobId: id,
            createdAt,
            status,
            parameters: { tool: 'prompt', source: 'text', duration: 5, ratio: '16:9' },
          },
        });
        return id;
      }),
    );
    const imageRequestId = randomUUID();
    await db.aiRequest.create({
      data: {
        id: imageRequestId,
        userId,
        platformModelId: modelId,
        creditRates: {},
        idempotencyKey: imageRequestId,
        payloadHash: '0'.repeat(64),
      },
    });
    const image = await db.visualCreation.create({
      data: {
        userId,
        scene: 'room',
        title: '混排历史测试图片',
        updatedAt: new Date(base - day / 2),
      },
    });
    await db.visualRevision.create({
      data: {
        userId,
        creationId: image.id,
        requestId: imageRequestId,
        sequence: 1,
        templateVersionId: catalog.templates.find((item) => item.key === 'room-daylight')!
          .versionId,
        encryptedForm: 'history-list-does-not-read-form',
      },
    });
    const path = '/api/v1/visual-factory/history';
    const first = (await user.get(path).expect(200)).body;
    expect(first.items).toHaveLength(12);
    expect(first.items.slice(0, 3)).toMatchObject([
      { id: videoIds[0], scene: 'video', status: 'SUCCEEDED', thumbnailUrl: null },
      { id: image.id, scene: 'room', versionCount: 1 },
      { id: videoIds[1], scene: 'video', status: 'FAILED' },
    ]);
    const second = (await user.get(path + '?page=2').expect(200)).body;
    expect(second.total).toBe(first.total);
    expect(second.items[0].id).toBe(videoIds[11]);
    expect((await user.get(path + '?scene=video&status=FAILED').expect(200)).body).toMatchObject({
      total: 1,
      items: [{ id: videoIds[1], scene: 'video' }],
    });
    expect((await user.get(path + '?scene=video&page=10').expect(200)).body).toEqual({
      total: 12,
      items: [],
      page: 10,
    });
    expect((await other.get(path + '?scene=video').expect(200)).body.total).toBe(0);
  });

  it('按生效套餐拒绝关闭或超限的批量提交，单张修图仍可提交', async () => {
    const currentCatalog = (await user.get('/api/v1/visual-factory/templates').expect(200))
      .body as VisualCatalog;
    const card = currentCatalog.templates.find(({ key }) => key === 'room-bedding')!;
    expect(card.allowBatch).toBe(true);
    for (const limit of [0, 2]) {
      const client = request.agent(f.app.getHttpServer());
      await write(client, '/auth/register', {
        username: `visual_entitlement_${limit}`,
        password: fixturePassword,
      });
      const code = `batch_limit_${limit}`;
      const plans = (
        await write(admin, '/admin/billing/plans', {
          code,
          name: `批量权益 ${limit}`,
          enabled: true,
          priceMinor: '100',
          periodCredits: '50.00',
          features: { batchRetouchLimit: limit, videoEnabled: true },
        })
      ).body;
      const plan = plans.find((row: { code: string }) => row.code === code);
      const order = (
        await write(client, '/billing/orders', {
          planId: plan.id,
          planRevision: plan.revision,
          acceptBillingRules: true,
          idempotencyKey: randomUUID(),
        })
      ).body;
      await write(admin, `/admin/billing/orders/${order.id}/confirm`, {
        amountMinor: '100',
        reason: '批量权益测试收款',
      });
      const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
      const materialIds: string[] = [];
      for (const color of ['#842342', '#342184', '#214284']) {
        const png = await sharp({
          create: { width: 20, height: 20, channels: 3, background: color },
        })
          .png()
          .toBuffer();
        const { body } = await client
          .post('/api/v1/materials')
          .set('Origin', 'http://localhost:3000')
          .set('x-csrf-token', csrf)
          .attach('file', png, 'batch-entitlement.png')
          .expect(201);
        materialIds.push(body.id);
      }
      const payload = (ids: string[]) =>
        input('room-bedding', { templateVersionId: card.versionId, materialIds: ids });
      const rejected = await write(
        client,
        '/visual-factory/batches',
        payload(materialIds),
        limit === 0 ? 403 : 400,
      );
      expect(rejected.body.message).toContain(
        limit === 0 ? '当前套餐未开放批量修图' : '当前套餐每批最多处理 2 张原图',
      );
      if (limit === 0) {
        await write(client, '/visual-factory/creations', payload(materialIds.slice(0, 1)));
      } else {
        const accepted = await write(
          client,
          '/visual-factory/batches',
          payload(materialIds.slice(0, 2)),
        );
        expect(accepted.body.items).toHaveLength(2);
      }
    }
  });
});
