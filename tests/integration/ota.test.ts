import { configureTestModels } from '../support/global-models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream, fixturePng } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { OtaService } from '../../apps/api/src/modules/ota/ota.service';
import { OtaRenderer } from '../../packages/ota/src/renderer';
import { encryptSecret } from '../../packages/security/src';
import { defaultPrompts } from '../../packages/ota/src/prompts';
import { listingOptimizationForm, type ListingForm } from '../../packages/contracts/src/ota';
import type {
  OtaCatalog,
  OtaCreation,
  OtaForm,
  OtaRuleView,
  AdminOtaTemplate,
} from '../../packages/contracts/src/ota';

type Agent = ReturnType<typeof request.agent>;
describe('OTA：三工具、规则、30图、免费排版与持久版本', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    upstream: Awaited<ReturnType<typeof testUpstream>>,
    engine: GenerationService['engine'],
    ota: OtaService['ota'],
    renderer: OtaRenderer;
  let admin: Agent,
    user: Agent,
    other: Agent,
    userId: string,
    modelId: string,
    providerModelId: string,
    catalog: OtaCatalog;
  const imageIds: string[] = [];
  async function withdrawCurrent(platform: string, kind: string) {
    const rows = (await admin.get('/api/v1/admin/ota/rules')).body as OtaRuleView[];
    for (const r of rows.filter((r) => r.platform === platform && r.kind === kind && r.enabled))
      await write(admin, '/admin/ota/rules/' + r.id + '/withdraw', { revision: r.revision });
  }
  async function write(a: Agent, path: string, body: object, status = 201, method = 'post') {
    const token = (await a.get('/api/v1/auth/csrf')).body.csrfToken;
    return (
      method === 'patch'
        ? a.patch('/api/v1' + path)
        : method === 'delete'
          ? a.delete('/api/v1' + path)
          : a.post('/api/v1' + path)
    )
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', token)
      .send(body)
      .expect(status);
  }
  async function upload(a: Agent = user, path = '/materials') {
    const token = (await a.get('/api/v1/auth/csrf')).body.csrfToken;
    return a
      .post('/api/v1' + path)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', token)
      .attach('file', Buffer.from(fixturePng, 'base64'), {
        filename: 'hotel.png',
        contentType: 'image/png',
      })
      .expect(201);
  }
  function form(scene = 'review', patch: Partial<OtaForm> = {}): OtaForm {
    return {
      templateVersionId: catalog.templates.find((t) => t.scene === scene)!.versionId,
      modelId,
      platform: 'ctrip',
      context: '客人反馈隔音问题，酒店已协助换房。',
      materialIds: scene === 'review' ? [imageIds[0]!] : [],
      ...patch,
    };
  }
  async function create(scene: string, response: object, patch: Partial<OtaForm> = {}) {
    upstream.state.otaResponse = JSON.stringify(response);
    const result = (
      await write(user, '/ota/creations', {
        idempotencyKey: randomUUID(),
        form: form(scene, patch),
      })
    ).body;
    await engine.execute(result.generation.id);
    return (await user.get('/api/v1/ota/creations/' + result.creationId).expect(200))
      .body as OtaCreation;
  }
  beforeAll(async () => {
    upstream = await testUpstream();
    f = await testApplication({ transport: upstream.transport });
    engine = f.app.get(GenerationService).engine;
    ota = f.app.get(OtaService).ota;
    renderer = new OtaRenderer(ota);
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'ota_admin', password: fixturePassword });
    userId = (
      await write(user, '/auth/register', { username: 'ota_user', password: fixturePassword })
    ).body.user.id;
    await write(other, '/auth/register', { username: 'ota_other', password: fixturePassword });
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'ota',
        name: 'OTA测试',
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
      reason: 'OTA测试收款',
    });
    const pid = randomUUID();
    await f.database.provider.create({
      data: {
        id: pid,
        name: 'OTA上游',
        enabled: true,
        baseUrl: 'https://api.example.com/v1',
        encryptedApiKey: encryptSecret(
          upstream.state.key,
          '1'.repeat(64),
          'provider:' + pid + ':api-key:v1',
        ),
      },
    });
    providerModelId = (
      await f.database.providerModel.create({
        data: {
          providerId: pid,
          upstreamId: 'ota-text',
          protocol: 'chat_completions',
          capabilities: ['text'],
          enabled: true,
          imageInput: 'base64',
          maxReferenceImages: 30,
        },
      })
    ).id;
    modelId = (
      await f.database.platformModel.create({
        data: {
          slug: 'ota-text',
          name: 'OTA文本',
          kind: 'text',
          enabled: true,
          routes: { create: { providerModelId, enabled: true } },
          creditRates: {
            schemaVersion: 1,
            kind: 'text',
            inputPerMillion: '10000',
            cachedInputPerMillion: '10000',
            outputPerMillion: '10000',
          },
        },
      })
    ).id;
    for (let i = 0; i < 30; i++) imageIds.push((await upload()).body.id);
    await configureTestModels(f.database);
    catalog = (await user.get('/api/v1/ota/catalog').expect(200)).body;
  }, 120000);
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });
  it('三模板与六套内置规则正确初始化，旧草稿已删除且普通用户不能访问后台', async () => {
    expect(catalog.templates.map((t) => t.scene).sort()).toEqual(['incident', 'listing', 'review']);
    expect(catalog).not.toHaveProperty('rules');
    await user.get('/api/v1/ota/rules').expect(404);
    expect(catalog.templates.every((t) => !('prompt' in t.config))).toBe(true);
    const templates = (await admin.get('/api/v1/admin/ota/templates').expect(200))
      .body as AdminOtaTemplate[];
    expect(templates.map((t) => t.scene).sort()).toEqual(['incident', 'listing', 'review']);
    expect(templates.every((t) => !('versions' in t))).toBe(true);
    const review = templates.find((t) => t.scene === 'review')!;
    expect(catalog.templates.find((t) => t.scene === 'review')!.version).toBe(2);
    expect(review.published?.prompt).toBe(defaultPrompts.review);
    const listing = templates.find((t) => t.scene === 'listing')!;
    expect(listing.published?.prompt).toBe(defaultPrompts.listing);
    for (const [template, phrase] of [
      [review, '待核实'],
      [listing, '未提供内容的模块不新增'],
    ] as const) {
      const snapshot = await f.database.otaTemplateVersion.findFirstOrThrow({
        where: { templateId: template.id, version: 1 },
      });
      expect(snapshot.config).toMatchObject({ prompt: expect.stringContaining(phrase) });
    }
    const rules = (await admin.get('/api/v1/admin/ota/rules').expect(200)).body as OtaRuleView[];
    expect(rules).toHaveLength(6);
    expect(rules.every((r) => r.enabled && r.currentVersionId)).toBe(true);
    expect(
      rules.every((r) => !('source' in r) && !('versions' in r) && !('guidance' in r.published!)),
    ).toBe(true);
    expect(rules.every((r) => !r.published!.title.includes('内置'))).toBe(true);
    await admin.get('/api/v1/admin/ota/rules/' + rules[0]!.id + '/source').expect(404);
    await user.get('/api/v1/admin/ota/rules').expect(403);
    await request(f.app.getHttpServer()).get('/api/v1/ota/catalog').expect(401);
    await user.post('/api/v1/ota/creations').send({}).expect(403);
  });
  it('活动分析已下线，旧模板、记录和预填入口均不可使用且不产生收费请求', async () => {
    const retired = await f.database.otaTemplate.findUniqueOrThrow({
      where: { scene: 'campaign' },
    });
    const work = await f.database.otaCreation.create({
      data: { userId, scene: 'campaign', title: '历史活动分析' },
    });
    const revisionId = randomUUID();
    const revision = await f.database.otaRevision.create({
      data: {
        id: revisionId,
        userId,
        creationId: work.id,
        templateVersionId: retired.currentVersionId!,
        platform: 'ctrip',
        idempotencyKey: randomUUID(),
        sequence: 1,
        source: 'EDIT',
        encryptedSnapshot: ota.encode(revisionId, {
          form: {
            ...form('review'),
            templateVersionId: retired.currentVersionId,
            campaign: { price: '399', discount: '80', cost: '210', commission: '10' },
          },
          output: { summary: '历史活动建议' },
          instruction: '',
          fingerprint: 'retired',
        }),
      },
    });
    const before = upstream.state.calls.length;
    const requests = await f.database.aiRequest.count();
    const ledger = await f.database.creditLedger.count();
    const history = (await user.get('/api/v1/ota/creations').expect(200)).body;
    expect(history.items.some((item: { id: string }) => item.id === work.id)).toBe(false);
    await user.get('/api/v1/ota/creations?scene=campaign').expect(400);
    await user.get('/api/v1/ota/creations/' + work.id).expect(404);
    await write(
      user,
      '/ota/creations/' + work.id + '/edits',
      {
        parentId: revision.id,
        idempotencyKey: randomUUID(),
        output: { summary: '不再提供分析' },
      },
      404,
    );
    await write(
      user,
      '/ota/creations/' + work.id + '/edits',
      {
        parentId: revision.id,
        idempotencyKey: revision.idempotencyKey,
        output: { summary: '不再提供分析' },
      },
      404,
    );
    await write(user, '/ota/creations/' + work.id, { title: '旧活动' }, 404, 'patch');
    await user.get('/api/v1/ota/revisions/' + randomUUID() + '/brief').expect(404);
    await write(
      user,
      '/ota/creations',
      {
        idempotencyKey: randomUUID(),
        form: { ...form('review'), templateVersionId: retired.currentVersionId },
      },
      404,
    );
    await write(
      user,
      '/ota/creations',
      {
        idempotencyKey: randomUUID(),
        form: {
          ...form('review'),
          campaign: { price: '399', discount: '80', cost: '210', commission: '10' },
        },
      },
      400,
    );
    await write(
      admin,
      '/admin/ota/templates/' + retired.id,
      {
        revision: retired.revision,
        enabled: true,
      },
      404,
      'patch',
    );
    expect(await f.database.aiRequest.count()).toBe(requests);
    expect(await f.database.creditLedger.count()).toBe(ledger);
    expect(upstream.state.calls).toHaveLength(before);
    expect(await f.database.otaCreation.count({ where: { id: work.id } })).toBe(1);
  });
  it('可新增带来源日期的申诉规则草稿', async () => {
    const body = {
      revision: 0,
      key: 'ota-new-reference',
      platform: 'ctrip',
      kind: 'APPEAL',
      config: {
        title: '测试申诉依据',
        sourceUrl: 'https://example.com/policy',
        publishedDate: '2026-01-01',
        effectiveFrom: '2026-01-01',
        effectiveUntil: null,
        content: '测试规则',
        assetIds: [],
        categories: [],
      },
    };
    const rows = (await write(admin, '/admin/ota/rules', body)).body as OtaRuleView[];
    expect(rows.some((r) => r.draft?.title === '测试申诉依据')).toBe(true);
  });
  it('初始化资料按普通规则发布校验；补齐来源日期后发布，旧快照和案例保留', async () => {
    let rule = ((await admin.get('/api/v1/admin/ota/rules')).body as OtaRuleView[]).find(
      (r) => r.platform === 'feizhu',
    )!;
    const initial = await f.database.otaRuleVersion.findUniqueOrThrow({
      where: { id: rule.currentVersionId! },
    });
    const initialConfig = rule.published!;
    const draftRows = (
      await write(admin, '/admin/ota/rules/' + rule.id + '/versions', {
        revision: rule.revision,
        config: initialConfig,
      })
    ).body as OtaRuleView[];
    rule = draftRows.find((r) => r.id === rule.id)!;
    await write(
      admin,
      '/admin/ota/rules/' + rule.id + '/publish',
      { revision: rule.revision },
      400,
    );

    await write(
      admin,
      '/admin/ota/rules',
      {
        revision: 0,
        key: 'builtin-normal-draft',
        platform: 'ctrip',
        kind: 'APPEAL',
        config: initialConfig,
      },
      201,
    );
    const config = {
      ...initialConfig,
      content: initialConfig.content + '\n酒店审核补充说明。',
      sourceUrl: 'https://example.com/verified-policy',
      publishedDate: '2026-01-01',
      effectiveFrom: '2026-01-01',
    };
    rule = (
      (
        await write(admin, '/admin/ota/rules/' + rule.id + '/versions', {
          revision: rule.revision,
          config,
        })
      ).body as OtaRuleView[]
    ).find((r) => r.id === rule.id)!;
    rule = (
      (await write(admin, '/admin/ota/rules/' + rule.id + '/publish', { revision: rule.revision }))
        .body as OtaRuleView[]
    ).find((r) => r.id === rule.id)!;
    expect(rule.published!.examples).toEqual(initialConfig.examples);
    expect(rule.published!.publishedDate).toBe('2026-01-01');
    expect(rule).not.toHaveProperty('versions');
    expect(
      (await f.database.otaRuleVersion.findUniqueOrThrow({ where: { id: initial.id } })).config,
    ).toEqual(initial.config);
    await write(admin, '/admin/ota/rules/' + rule.id + '/withdraw', { revision: rule.revision });
    expect((await ota.rules()).some((r) => r.platform === 'feizhu' && r.kind === 'APPEAL')).toBe(
      false,
    );
  });
  it('30张有序图片真实进入上游，31张与配置31被拒绝；SQL同样约束边界', async () => {
    const work = await create(
      'review',
      {
        publicReply: '谢谢反馈，我们会核实。',
        appealStatus: '暂不建议申诉',
        basis: '需补充订单沟通记录。',
      },
      { materialIds: imageIds },
    );
    const revision = work.revisions[0]!;
    expect(revision.generation?.status).toBe('SUCCEEDED');
    const messages = upstream.state.calls.at(-1)!.body!.messages as {
      content: { type: string }[];
    }[];
    expect(messages[0]!.content.filter((c) => c.type === 'image_url')).toHaveLength(30);
    const refs = await f.database.requestMaterial.findMany({
      where: { requestId: revision.generation!.id },
      orderBy: { position: 'asc' },
    });
    expect(refs.map((r) => r.materialId)).toEqual(imageIds);
    expect(refs.at(-1)!.position).toBe(29);
    await write(
      user,
      '/ota/creations',
      {
        idempotencyKey: randomUUID(),
        form: form('review', { materialIds: [...imageIds, randomUUID()] }),
      },
      400,
    );
    await expect(
      f.database.providerModel.update({
        where: { id: providerModelId },
        data: { maxReferenceImages: 31 },
      }),
    ).rejects.toThrow();
    expect(revision.output?.appealStatus).toBe('暂不建议申诉');
  });
  it('无订阅不能调用，即使免费；不属于本人的图片不能提交', async () => {
    await write(
      other,
      '/ota/creations',
      { idempotencyKey: randomUUID(), form: form('incident') },
      402,
    );
    const otherImage = (await upload(other)).body.id;
    await write(
      user,
      '/ota/creations',
      { idempotencyKey: randomUUID(), form: form('review', { materialIds: [otherImage] }) },
      400,
    );
  });
  it('无规则也保留申诉建议、分类和文案，支持幂等、跨会话读取与免费编辑', async () => {
    const advice = {
      publicReply: '感谢反馈，我们会核实。',
      appealStatus: '建议申诉',
      category: '评价与记录不符',
      appealContent: '请结合订单沟通记录复核评价。',
      basis: '一般申诉方向，未引用平台具体规定。',
      evidence: ['请准备订单沟通记录'],
    };
    upstream.state.otaResponse = JSON.stringify(advice);
    const input = { idempotencyKey: randomUUID(), form: form() };
    const one = (await write(user, '/ota/creations', input)).body;
    const two = (await write(user, '/ota/creations', input)).body;
    expect(two.generation.id).toBe(one.generation.id);
    await engine.execute(one.generation.id);
    await engine.execute(one.generation.id);
    const work = (await user.get('/api/v1/ota/creations/' + one.creationId).expect(200))
      .body as OtaCreation;
    expect(work.revisions[0]!.output).toMatchObject(advice);
    expect(JSON.stringify(upstream.state.calls.at(-1)!.body)).toContain(defaultPrompts.review);
    await other.get('/api/v1/ota/creations/' + work.id).expect(404);
    const before = await f.database.creditLedger.count();
    const edit = {
      parentId: work.revisions[0]!.id,
      idempotencyKey: randomUUID(),
      output: { ...work.revisions[0]!.output, publicReply: '人工修改后的公开回复。' },
    };
    const edited = (await write(user, '/ota/creations/' + work.id + '/edits', edit)).body;
    await write(user, '/ota/creations/' + work.id + '/edits', edit);
    expect(edited.revisions).toHaveLength(2);
    expect(edited.revisions[1].source).toBe('EDIT');
    expect(edited.revisions[1].output).toMatchObject({
      ...advice,
      publicReply: '人工修改后的公开回复。',
    });
    await write(
      user,
      '/ota/creations/' + work.id + '/edits',
      {
        ...edit,
        idempotencyKey: randomUUID(),
        output: { ...edit.output, appealStatus: '待核实' },
      },
      400,
    );
    expect(await f.database.creditLedger.count()).toBe(before);
    await expect(
      f.database.otaRevision.update({
        where: { id: work.revisions[0]!.id },
        data: { platform: 'meituan' },
      }),
    ).rejects.toThrow();
  });
  it('规则必须核验来源与日期才能发布；版本锁定、撤回不篡改历史', async () => {
    let rule = (
      (
        await write(admin, '/admin/ota/rules', {
          revision: 0,
          key: 'source-date-validation',
          platform: 'ctrip',
          kind: 'APPEAL',
          config: { title: '待补充来源的规则', content: '需真实证据。' },
        })
      ).body as OtaRuleView[]
    ).find((r) => r.draft?.title === '待补充来源的规则')!;
    await write(
      admin,
      '/admin/ota/rules/' + rule.id + '/publish',
      { revision: rule.revision },
      400,
    );
    const config = {
      title: '携程申诉测试依据',
      sourceUrl: 'https://example.com/policy',
      publishedDate: '2026-01-01',
      effectiveFrom: '2026-01-01',
      effectiveUntil: null,
      content: '仅此测试分类，需真实证据。',
      assetIds: [],
      categories: ['测试分类'],
    };
    rule = (
      (
        await write(admin, '/admin/ota/rules/' + rule.id + '/versions', {
          revision: rule.revision,
          config,
        })
      ).body as OtaRuleView[]
    ).find((r) => r.id === rule.id)!;
    await withdrawCurrent('ctrip', 'APPEAL');
    rule = (
      (await write(admin, '/admin/ota/rules/' + rule.id + '/publish', { revision: rule.revision }))
        .body as OtaRuleView[]
    ).find((r) => r.id === rule.id)!;
    const work = await create('review', {
      publicReply: '感谢反馈。',
      appealStatus: '暂不建议申诉',
      basis: '暂未提供符合测试依据的证据。',
    });
    const revision = work.revisions[0]!;
    expect(revision).not.toHaveProperty('rules');
    expect(
      await f.database.otaRevisionRule.findMany({ where: { revisionId: revision.id } }),
    ).toMatchObject([{ ruleVersionId: rule.currentVersionId }]);
    expect(JSON.stringify(work)).not.toContain(config.content);
    expect(JSON.stringify((await user.get('/api/v1/ota/catalog')).body)).not.toContain(
      config.title,
    );
    expect(JSON.stringify(upstream.state.calls.at(-1)!.body)).toContain('测试分类');
    const outside = await create('review', {
      publicReply: '感谢反馈。',
      appealStatus: '建议申诉',
      basis: '根据订单沟通记录提出一般申诉方向。',
      category: '规则库未收录的建议方向',
      appealContent: '请复核相关订单记录。',
      evidence: ['请提供沟通记录'],
    });
    expect(outside.revisions[0]!.output).toMatchObject({
      appealStatus: '建议申诉',
      category: '规则库未收录的建议方向',
      appealContent: '请复核相关订单记录。',
      evidence: ['请提供沟通记录'],
    });
    await write(admin, '/admin/ota/rules/' + rule.id + '/withdraw', { revision: rule.revision });
    await user.get('/api/v1/ota/rules').expect(404);
    const history = (await user.get('/api/v1/ota/creations/' + work.id).expect(200)).body;
    expect(history.revisions[0]).not.toHaveProperty('rules');
    expect(
      await f.database.otaRevisionRule.findMany({ where: { revisionId: revision.id } }),
    ).toMatchObject([{ ruleVersionId: rule.currentVersionId }]);
    await expect(
      f.database.otaRuleVersion.update({
        where: { id: rule.currentVersionId! },
        data: { config: {} },
      }),
    ).rejects.toThrow();
  });
  it('申诉规则可不填写参考分类；报备规则仍需提供分类', async () => {
    const config = {
      title: '申诉分析参考',
      sourceUrl: 'https://example.com/appeal-reference',
      publishedDate: '2026-01-01',
      effectiveFrom: '2026-01-01',
      content: '结合用户实际材料分析申诉方向。',
      categories: [],
    };
    const rows = (
      await write(admin, '/admin/ota/rules', {
        revision: 0,
        key: 'appeal-without-categories',
        platform: 'meituan',
        kind: 'APPEAL',
        config,
      })
    ).body as OtaRuleView[];
    const rule = rows.find((r) => r.draft?.title === config.title)!;
    await withdrawCurrent('meituan', 'APPEAL');
    const published = (
      await write(admin, '/admin/ota/rules/' + rule.id + '/publish', {
        revision: rule.revision,
      })
    ).body as OtaRuleView[];
    expect(published.find((r) => r.id === rule.id)!.enabled).toBe(true);
    const incidents = (
      await write(admin, '/admin/ota/rules', {
        revision: 0,
        key: 'incident-without-categories',
        platform: 'meituan',
        kind: 'INCIDENT',
        config,
      })
    ).body as OtaRuleView[];
    const incident = incidents.find(
      (r) => r.draft?.title === config.title && r.kind === 'INCIDENT',
    )!;
    await write(
      admin,
      '/admin/ota/rules/' + incident.id + '/publish',
      {
        revision: incident.revision,
      },
      400,
    );
  });
  it('平台规则截图发布前后均仅管理员可读，上传不占个人素材容量', async () => {
    const before = await f.database.material.count();
    const image = (await upload(admin, '/admin/ota/rule-assets')).body;
    await user.get('/api/v1/ota/rules/assets/' + image.id).expect(404);
    await admin.get('/api/v1/admin/ota/rule-assets/' + image.id).expect(200);
    await user.get('/api/v1/admin/ota/rule-assets/' + image.id).expect(403);
    const rows = (
      await write(admin, '/admin/ota/rules', {
        revision: 0,
        key: 'private-rule-asset',
        platform: 'feizhu',
        kind: 'APPEAL',
        config: {
          title: '仅AI读取的截图规则',
          content: '测试依据',
          publishedDate: '2026-01-01',
          effectiveFrom: '2026-01-01',
          assetIds: [image.id],
        },
      })
    ).body as OtaRuleView[];
    const rule = rows.find((item) => item.draft?.title === '仅AI读取的截图规则')!;
    await withdrawCurrent('feizhu', 'APPEAL');
    await write(admin, '/admin/ota/rules/' + rule.id + '/publish', { revision: rule.revision });
    await user.get('/api/v1/ota/rules/assets/' + image.id).expect(404);
    await admin.get('/api/v1/admin/ota/rule-assets/' + image.id).expect(200);
    expect(await f.database.material.count()).toBe(before);
  });
  it('新增资讯不能混入AI规则库，历史资讯保留供管理员整理但不能再发布为规则', async () => {
    const config = { title: '历史资讯', content: '管理员核对后再整理成面向用户的信息。' };
    await write(
      admin,
      '/admin/ota/rules',
      { revision: 0, key: 'new-news', platform: 'ctrip', kind: 'NEWS', config },
      400,
    );
    const legacy = await f.database.otaRule.create({
      data: {
        id: randomUUID(),
        key: 'legacy-news',
        platform: 'ctrip',
        kind: 'NEWS',
        draft: config,
      },
    });
    await write(
      admin,
      '/admin/ota/rules/' + legacy.id + '/publish',
      { revision: legacy.revision },
      400,
    );
    expect((await admin.get('/api/v1/admin/ota/rules').expect(200)).body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: legacy.id, kind: 'NEWS' })]),
    );
    expect(await f.database.announcement.count({ where: { channel: 'OTA' } })).toBe(0);
  });
  it('删除草稿和已发布内置规则：校验权限、CSRF及revision，停用新分析并保留历史引用', async () => {
    const builtin = ((await admin.get('/api/v1/admin/ota/rules')).body as OtaRuleView[]).find(
      (r) => r.platform === 'douyin',
    )!;
    const work = await create(
      'review',
      {
        publicReply: '谢谢反馈。',
        appealStatus: '暂不建议申诉',
        basis: '请补充材料。',
      },
      { platform: 'douyin' },
    );
    const before = await f.database.otaRuleVersion.findMany({ where: { ruleId: builtin.id } });
    const path = '/admin/ota/rules/' + builtin.id;
    await request(f.app.getHttpServer())
      .delete('/api/v1' + path)
      .set('Origin', 'http://localhost:3000')
      .send({ revision: builtin.revision })
      .expect(403);
    await admin
      .delete('/api/v1' + path)
      .set('Origin', 'http://localhost:3000')
      .send({ revision: builtin.revision })
      .expect(403);
    await write(user, path, { revision: builtin.revision }, 403, 'delete');
    await write(admin, path, { revision: builtin.revision + 1 }, 409, 'delete');
    const rows = (await write(admin, path, { revision: builtin.revision }, 200, 'delete'))
      .body as OtaRuleView[];
    expect(rows.some((r) => r.id === builtin.id)).toBe(false);
    expect((await ota.rules()).some((r) => r.id === builtin.id)).toBe(false);
    await admin.get('/api/v1' + path + '/source').expect(404);
    await write(admin, path, { revision: builtin.revision }, 404, 'delete');
    await write(
      admin,
      path + '/versions',
      { revision: builtin.revision + 1, config: builtin.published },
      404,
    );
    await write(admin, path + '/publish', { revision: builtin.revision + 1 }, 404);
    await write(admin, path + '/withdraw', { revision: builtin.revision + 1 }, 404);
    expect(await f.database.otaRuleVersion.findMany({ where: { ruleId: builtin.id } })).toEqual(
      before,
    );
    expect(
      await f.database.otaRevisionRule.findMany({ where: { revisionId: work.revisions[0]!.id } }),
    ).toMatchObject([{ ruleVersionId: builtin.currentVersionId }]);
    expect(
      (await user.get('/api/v1/ota/creations/' + work.id).expect(200)).body.revisions[0].output
        .publicReply,
    ).toBe('谢谢反馈。');
    await create(
      'review',
      { publicReply: '谢谢反馈。', appealStatus: '暂不建议申诉', basis: '资料不足。' },
      { platform: 'douyin' },
    );
    expect(JSON.stringify(upstream.state.calls.at(-1)!.body)).not.toContain(
      builtin.published!.title,
    );
    expect(
      await f.database.auditLog.count({
        where: { targetId: builtin.id, action: 'ota.rule.delete' },
      }),
    ).toBe(1);

    const draft = rows.find((r) => r.draft?.title === '测试申诉依据')!;
    await write(admin, '/admin/ota/rules/' + draft.id, { revision: draft.revision }, 200, 'delete');
    expect(
      (await admin.get('/api/v1/admin/ota/rules')).body.some((r: OtaRuleView) => r.id === draft.id),
    ).toBe(false);
  });
  it('完整6000字原文可发布并随2200字背景进入模型，旧解读写入被拒绝', async () => {
    const publicInput = { modelId, prompt: '文'.repeat(8001), idempotencyKey: randomUUID() };
    await write(user, '/generations', publicInput, 400);
    await write(user, '/generations', { ...publicInput, maxPromptChars: 20000 }, 400);
    const content = '完整原文条件'.repeat(1000);
    const config = {
      title: '完整原文边界测试',
      content,
      sourceUrl: 'https://example.com/rule',
      publishedDate: '2026-01-01',
      effectiveFrom: '2026-01-01',
    };
    const body = {
      revision: 0,
      key: 'full-original-rule',
      platform: 'douyin',
      kind: 'APPEAL',
      config,
    };
    await write(
      admin,
      '/admin/ota/rules',
      { ...body, config: { ...config, guidance: '不再支持' } },
      400,
    );
    const rule = ((await write(admin, '/admin/ota/rules', body)).body as OtaRuleView[]).find(
      (r) => r.draft?.title === config.title,
    )!;
    await write(admin, '/admin/ota/rules/' + rule.id + '/publish', { revision: rule.revision });
    await write(
      admin,
      '/admin/ota/rules/' + rule.id + '/publish',
      { revision: rule.revision + 1 },
      400,
    );
    await create(
      'review',
      { publicReply: '感谢反馈。', appealStatus: '暂不建议申诉', basis: '结合本次材料分析。' },
      { platform: 'douyin', context: '背景'.repeat(1100) },
    );
    expect(JSON.stringify(upstream.state.calls.at(-1)!.body)).toContain(content);
  });
  it('异常报备按平台校验分类，结构无效保留原文且不自动重调模型', async () => {
    const work = await create('incident', { category: '美团错误类别', reportScript: '客观事件。' });
    expect(work.revisions[0]!.formatError).toBe(true);
    expect(work.revisions[0]!.rawText).toContain('美团错误类别');
    expect(work.revisions[0]!.generation?.charged).not.toBe('0.00');
    const valid = await create('incident', {
      category: '扰乱公共秩序与安全',
      reportScript: '订单号XXXXXX，已提供事件如下。',
    });
    expect(valid.revisions[0]!.output?.reportScript).toContain('XXXXXX');
    await write(
      user,
      '/ota/creations',
      { idempotencyKey: randomUUID(), form: form('incident', { platform: 'douyin' }) },
      400,
    );
  });
  it('单板块补写空标题，仅分析该板块的勾选照片，兼容历史整页输出', async () => {
    const listing: ListingForm = {
      style: 'business',
      title: '真实酒店名称',
      description: '真实酒店背景',
      heroId: imageIds[0]!,
      galleryIds: [],
      sections: [
        {
          type: 'accommodation',
          title: '',
          description: '有大床房和亲子房。',
          highlights: [],
          materialIds: [imageIds[1]!],
        },
        {
          type: 'dining',
          title: '餐饮',
          description: '其他板块的专属原文',
          highlights: ['原餐饮卖点'],
          materialIds: [imageIds[2]!],
        },
      ],
    };
    const input = form('listing', { listing, materialIds: imageIds.slice(0, 3) });
    const scoped = listingOptimizationForm(input, 'accommodation').listing!;
    upstream.state.otaResponse = JSON.stringify({
      listing: {
        ...scoped,
        title: '不应采用的酒店名称',
        description: '不应采用的酒店介绍',
        sections: [
          {
            ...scoped.sections[0],
            title: '停驻时光',
            description: '新的住宿描述',
            highlights: ['真实房型'],
          },
        ],
      },
    });
    const submitted = (
      await write(user, '/ota/creations', {
        idempotencyKey: randomUUID(),
        mode: 'field',
        field: 'accommodation',
        form: input,
      })
    ).body;
    const before = upstream.state.calls.length;
    await engine.execute(submitted.generation.id);
    await engine.execute(submitted.generation.id);
    expect(upstream.state.calls).toHaveLength(before + 1);
    const call = upstream.state.calls.at(-1)!;
    const serialized = JSON.stringify(call.body);
    expect(serialized).toContain('本次仅优化酒店住宿');
    expect(serialized).not.toContain('其他板块的专属原文');
    expect(serialized).not.toContain(imageIds[0]!);
    expect(serialized).not.toContain(imageIds[2]!);
    const refs = await f.database.requestMaterial.findMany({
      where: { requestId: submitted.generation.id },
    });
    expect(refs.map((ref) => ref.materialId)).toEqual([imageIds[1]]);
    const result = (await user.get('/api/v1/ota/creations/' + submitted.creationId).expect(200))
      .body as OtaCreation;
    const revision = result.revisions[0]!;
    expect(revision).toMatchObject({ field: 'accommodation', formatError: false });
    expect(revision.form.listing?.sections[0]?.title).toBe('');
    expect(revision.output?.listing).toMatchObject({
      title: listing.title,
      description: listing.description,
      heroId: listing.heroId,
    });
    expect(revision.output?.listing?.sections[0]).toMatchObject({
      title: '停驻时光',
      description: '新的住宿描述',
      highlights: ['真实房型'],
    });
    expect(revision.output?.listing?.sections[1]).toEqual(listing.sections[1]);
    // Old stored field revisions used a full listing JSON; unrelated AI edits still never apply.
    upstream.state.otaResponse = JSON.stringify({
      listing: {
        ...listing,
        sections: listing.sections.map((s) => ({ ...s, description: '历史整页格式中的改写' })),
      },
    });
    const legacy = (
      await write(user, '/ota/creations/' + result.id + '/revisions', {
        idempotencyKey: randomUUID(),
        mode: 'field',
        field: 'accommodation',
        parentId: revision.id,
        form: input,
      })
    ).body;
    await engine.execute(legacy.generation.id);
    const legacyResult = (await user.get('/api/v1/ota/creations/' + result.id).expect(200))
      .body as OtaCreation;
    expect(legacyResult.revisions.at(-1)?.output?.listing?.sections[1]).toEqual(
      listing.sections[1],
    );
    const callsBeforeInvalid = upstream.state.calls.length;
    await write(
      user,
      '/ota/creations',
      {
        idempotencyKey: randomUUID(),
        mode: 'field',
        field: 'meetings',
        form: input,
      },
      400,
    );
    expect(upstream.state.calls).toHaveLength(callsBeforeInvalid);
  });
  it('无依据的模块标题可留空供用户补充，保存和生成排版仍要求模块标题', async () => {
    const listing: ListingForm = {
      style: 'business',
      title: '真实酒店名称',
      description: '已确认的酒店背景',
      heroId: null,
      galleryIds: [],
      sections: [{ type: 'dining', title: '', description: '', highlights: [], materialIds: [] }],
    };
    const creation = await create('listing', { listing }, { listing });
    const revision = creation.revisions[0]!;
    expect(revision).toMatchObject({ formatError: false, output: { listing } });
    await write(
      user,
      '/ota/creations',
      {
        idempotencyKey: randomUUID(),
        mode: 'draft',
        form: form('listing', { listing }),
      },
      400,
    );
    await write(
      user,
      '/ota/creations/' + creation.id + '/edits',
      {
        idempotencyKey: randomUUID(),
        parentId: revision.id,
        output: null,
      },
      400,
    );
    await write(
      user,
      '/ota/revisions/' + revision.id + '/renders',
      {
        idempotencyKey: randomUUID(),
        format: 'jpg',
      },
      409,
    );
    expect(await f.database.otaRender.count({ where: { revisionId: revision.id } })).toBe(0);
  });
  it('长图手工草稿与两个导出任务复用，真实成品入库且不产生AI费用', async () => {
    const listing = {
      style: 'business' as const,
      title: '安然入宿',
      description: '温润空间，照顾每一段旅途。',
      heroId: imageIds[0]!,
      galleryIds: imageIds.slice(1, 4),
      sections: [
        {
          type: 'accommodation' as const,
          title: '酒店住宿',
          description: '真实客房展示。',
          highlights: [],
          materialIds: imageIds.slice(4, 7),
        },
      ],
    };
    const before = upstream.state.calls.length,
      ledger = await f.database.creditLedger.count();
    const input = {
      idempotencyKey: randomUUID(),
      mode: 'draft',
      form: form('listing', { listing }),
    };
    const work = (await write(user, '/ota/creations', input)).body;
    expect((await write(user, '/ota/creations', input)).body.revisionId).toBe(work.revisionId);
    const body = { idempotencyKey: randomUUID(), format: 'jpg' };
    const task = (await write(user, '/ota/revisions/' + work.revisionId + '/renders', body)).body;
    expect(
      (
        await write(user, '/ota/revisions/' + work.revisionId + '/renders', {
          ...body,
          idempotencyKey: randomUUID(),
        })
      ).body.id,
    ).toBe(task.id);
    await write(user, '/materials/' + imageIds[0], {}, 409, 'delete');
    await Promise.all([renderer.process(task.id), renderer.process(task.id)]);
    const result = (await user.get('/api/v1/ota/renders/' + task.id).expect(200)).body;
    expect(result.status).toBe('SUCCEEDED');
    expect(result.materialId).toBeTruthy();
    const material = await f.database.material.findUniqueOrThrow({
      where: { id: result.materialId },
    });
    expect(material).toMatchObject({ source: 'OTA_RENDER', width: 1000, state: 'READY' });
    expect(await f.database.creditLedger.count()).toBe(ledger);
    expect(upstream.state.calls).toHaveLength(before);
    expect(
      (await user.get('/api/v1/materials/' + material.id + '/download').expect(200)).body.url,
    ).toBeTruthy();
    await other.get('/api/v1/ota/renders/' + task.id).expect(404);
    const account = await f.database.storageAccount.findUniqueOrThrow({ where: { userId } });
    expect(account.reservedBytes).toBe(0n);
    await renderer.process(task.id);
    expect(await f.database.material.count({ where: { id: material.id } })).toBe(1);
  }, 60000);
  it('排版保存后中断可恢复原成品；容量不足不遗留任务或预留', async () => {
    const draft = (
      await write(user, '/ota/creations', {
        idempotencyKey: randomUUID(),
        mode: 'draft',
        form: form('listing', {
          listing: {
            style: 'fashion',
            title: '恢复测试',
            description: '已确认文案',
            heroId: null,
            galleryIds: [],
            sections: [],
          },
        }),
      })
    ).body;
    const account = await f.database.storageAccount.findUniqueOrThrow({ where: { userId } });
    await f.database.storageAccount.update({ where: { userId }, data: { quotaOverride: 1n } });
    const count = await f.database.otaRender.count();
    await write(
      user,
      '/ota/revisions/' + draft.revisionId + '/renders',
      { idempotencyKey: randomUUID(), format: 'png' },
      413,
    );
    expect(await f.database.otaRender.count()).toBe(count);
    expect(
      (await f.database.storageAccount.findUniqueOrThrow({ where: { userId } })).reservedBytes,
    ).toBe(0n);
    await f.database.storageAccount.update({
      where: { userId },
      data: { quotaOverride: account.quotaOverride },
    });
    const task = (
      await write(user, '/ota/revisions/' + draft.revisionId + '/renders', {
        idempotencyKey: randomUUID(),
        format: 'png',
      })
    ).body;
    const save = engine.materials.saveOtaRender.bind(engine.materials);
    engine.materials.saveOtaRender = async (...args) => {
      await save(...args);
      throw new Error('fixture after-save interruption');
    };
    try {
      await renderer.process(task.id);
    } finally {
      engine.materials.saveOtaRender = save;
    }
    expect((await f.database.otaRender.findUniqueOrThrow({ where: { id: task.id } })).status).toBe(
      'PENDING',
    );
    await renderer.process(task.id);
    expect((await f.database.otaRender.findUniqueOrThrow({ where: { id: task.id } })).status).toBe(
      'SUCCEEDED',
    );
    expect(await f.database.material.count({ where: { id: task.id } })).toBe(1);
    expect(
      (await f.database.storageAccount.findUniqueOrThrow({ where: { userId } })).reservedBytes,
    ).toBe(0n);
  });
  it('有效订阅零余额可调用免费模型，未订阅与到期仍拒绝；历史免费编辑不受影响', async () => {
    await f.database.platformModel.update({
      where: { id: modelId },
      data: {
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '100000000',
          cachedInputPerMillion: '100000000',
          outputPerMillion: '100000000',
        },
      },
    });
    await create('incident', { category: '扰乱公共秩序与安全', reportScript: '已确认事实。' });
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('0.00');
    await write(
      user,
      '/ota/creations',
      { idempotencyKey: randomUUID(), form: form('incident') },
      402,
    );
    await f.database.platformModel.update({
      where: { id: modelId },
      data: {
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '0',
          cachedInputPerMillion: '0',
          outputPerMillion: '0',
        },
      },
    });
    const free = await create('incident', {
      category: '扰乱公共秩序与安全',
      reportScript: '零余额免费模型的真实结果。',
    });
    expect(free.revisions[0]!.generation?.charged).toBe('0.00');
    await write(
      other,
      '/ota/creations',
      { idempotencyKey: randomUUID(), form: form('incident') },
      402,
    );
    await f.database.subscription.updateMany({ where: { userId }, data: { status: 'EXPIRED' } });
    await write(
      user,
      '/ota/creations',
      { idempotencyKey: randomUUID(), form: form('incident') },
      402,
    );
    await write(user, '/ota/creations/' + free.id + '/edits', {
      parentId: free.revisions[0]!.id,
      idempotencyKey: randomUUID(),
      output: { ...free.revisions[0]!.output, reportScript: '到期后仍可免费编辑已保存结果。' },
    });
    await f.database.subscription.updateMany({ where: { userId }, data: { status: 'ACTIVE' } });
  });
  it('运营记录支持按标题检索、场景计数统计与跨用户隔离', async () => {
    const all = (await user.get('/api/v1/ota/creations').expect(200)).body;
    expect(all.total).toBeGreaterThan(0);
    expect(all.totalAll).toBe(all.total);
    expect(all.sceneCounts.review + all.sceneCounts.incident + all.sceneCounts.listing).toBe(
      all.totalAll,
    );
    const targetTitle = all.items[0]!.title as string;
    const renamed = 'OTA检索样本_AlphaTest';
    await write(user, '/ota/creations/' + all.items[0]!.id, { title: renamed }, 200, 'patch');
    try {
      const searched = (await user.get('/api/v1/ota/creations?search=alphatest').expect(200)).body;
      expect(searched.items.map((i: { id: string }) => i.id)).toEqual([all.items[0]!.id]);
      expect(searched.totalAll).toBe(1);
      const otherList = (await other.get('/api/v1/ota/creations?search=alphatest').expect(200))
        .body;
      expect(otherList.total).toBe(0);
    } finally {
      await write(user, '/ota/creations/' + all.items[0]!.id, { title: targetTitle }, 200, 'patch');
    }
  });
  it('模板发布有revision竞争保护，已发版/记录不可改写；删除记录保留素材与账务', async () => {
    let t = ((await admin.get('/api/v1/admin/ota/templates')).body as AdminOtaTemplate[]).find(
      (t) => t.scene === 'review',
    )!;
    const old = (await f.database.otaTemplate.findUniqueOrThrow({ where: { id: t.id } }))
      .currentVersionId!;
    const versionCount = await f.database.otaTemplateVersion.count({ where: { templateId: t.id } });
    const published = t.published;
    const config = { ...published!, name: '差评处理' };
    const rows = (
      await write(admin, '/admin/ota/templates/' + t.id + '/versions', {
        revision: t.revision,
        config,
      })
    ).body as AdminOtaTemplate[];
    await write(
      admin,
      '/admin/ota/templates/' + t.id + '/versions',
      { revision: t.revision, config },
      409,
    );
    t = rows.find((v) => v.id === t.id)!;
    const updated = (
      (await write(admin, '/admin/ota/templates/' + t.id + '/publish', { revision: t.revision }))
        .body as AdminOtaTemplate[]
    ).find((v) => v.id === t.id);
    expect(t).toMatchObject({ draft: config, published });
    expect(updated).toMatchObject({ draft: null, published: config });
    expect(updated).not.toHaveProperty('versions');
    expect(await f.database.otaTemplateVersion.count({ where: { templateId: t.id } })).toBe(
      versionCount + 1,
    );
    await expect(
      f.database.otaTemplateVersion.update({ where: { id: old }, data: { config: {} } }),
    ).rejects.toThrow();
    const creation = await f.database.otaCreation.findFirstOrThrow({
        where: { userId, scene: 'listing' },
      }),
      materials = await f.database.material.count(),
      ledger = await f.database.creditLedger.count();
    await write(user, '/ota/creations/' + creation.id, {}, 200, 'delete');
    await user.get('/api/v1/ota/creations/' + creation.id).expect(404);
    expect(await f.database.material.count()).toBe(materials);
    expect(await f.database.creditLedger.count()).toBe(ledger);
    await expect(
      f.database.otaCreation.update({ where: { id: creation.id }, data: { deletedAt: null } }),
    ).rejects.toThrow();
  });
});
