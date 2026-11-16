import { configureTestModels } from '../support/global-models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { encryptSecret } from '../../packages/security/src';
import {
  operationScenes,
  type OperationsCatalog,
  type OperationForm,
  type OperationCreation,
  type AdminOperationTemplate,
} from '../../packages/contracts/src/operations';
import type { VisualCatalog } from '../../packages/contracts/src/visual-factory';
import { operationFixture } from '../support/operations';
type Agent = ReturnType<typeof request.agent>;
describe('运营策划：六场景、真实文本调用、版本和模板事务', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    upstream: Awaited<ReturnType<typeof testUpstream>>,
    engine: GenerationService['engine'];
  let admin: Agent,
    user: Agent,
    other: Agent,
    userId: string,
    otherId: string,
    modelId: string,
    imageId: string,
    catalog: OperationsCatalog;
  const works = new Map<
    string,
    { creationId: string; revisionId: string; generation: { id: string } }
  >();
  let original: ReturnType<typeof input>;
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
  function input(scene = 'marketing', patch: Partial<OperationForm> = {}) {
    const t = catalog.templates.find((t) => t.scene === scene)!;
    return {
      idempotencyKey: randomUUID(),
      action: 'generate',
      instruction: '',
      form: {
        templateVersionId: t.versionId,
        modelId,
        style: t.defaultStyle,
        facts: '示例客房，含双早，其他设施未提供。',
        length: '标准',
        platform: scene === 'video' ? '抖音' : '通用',
        duration: '30秒',
        values: { topic: '周末酒店推广', product: '亲子房一晚含双早，699元' },
        materialIds: [],
        ...patch,
      },
    };
  }
  async function detail(id: string) {
    return (await user.get('/api/v1/operations/creations/' + id).expect(200))
      .body as OperationCreation;
  }
  beforeAll(async () => {
    upstream = await testUpstream();
    f = await testApplication({ transport: upstream.transport });
    engine = f.app.get(GenerationService).engine;
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'operations_admin', password: fixturePassword });
    userId = (
      await write(user, '/auth/register', {
        username: 'operations_user',
        password: fixturePassword,
      })
    ).body.user.id;
    otherId = (
      await write(other, '/auth/register', {
        username: 'operations_other',
        password: fixturePassword,
      })
    ).body.user.id;
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'operations',
        name: '运营测试',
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
      reason: '运营模块测试收款',
    });
    const id = randomUUID();
    await f.database.provider.create({
      data: {
        id,
        name: '运营上游',
        enabled: true,
        baseUrl: 'https://api.example.com/v1',
        encryptedApiKey: encryptSecret(
          upstream.state.key,
          '1'.repeat(64),
          'provider:' + id + ':api-key:v1',
        ),
      },
    });
    for (const kind of ['text', 'image-generation']) {
      const pm = await f.database.providerModel.create({
        data: {
          providerId: id,
          upstreamId: 'operations-' + kind,
          protocol: kind === 'text' ? 'chat_completions' : 'images_generations',
          capabilities: [kind],
          enabled: true,
          imageInput: 'auto',
          maxReferenceImages: 9,
        },
      });
      const m = await f.database.platformModel.create({
        data: {
          slug: 'operations-' + kind,
          name: '运营' + kind,
          kind,
          enabled: true,
          routes: { create: { providerModelId: pm.id, enabled: true } },
          prices: {
            create: {
              version: 1,
              effectiveAt: new Date(Date.now() - 1000),
              creditRates:
                kind === 'text'
                  ? {
                      schemaVersion: 1,
                      kind: 'text',
                      inputPerMillion: '10000',
                      cachedInputPerMillion: '10000',
                      outputPerMillion: '10000',
                    }
                  : { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '5' },
            },
          },
        },
      });
      if (kind === 'text') modelId = m.id;
      else imageId = m.id;
    }
    await configureTestModels(f.database);
    catalog = (await user.get('/api/v1/operations/templates').expect(200)).body;
  });
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });
  it('六个真实模板与营销节点可用，用户拿不到系统提示词，所有入口有认证和角色保护', async () => {
    expect(catalog.templates.map((t) => t.scene).sort()).toEqual(
      operationScenes.map((s) => s.id).sort(),
    );
    expect(catalog.generation?.kind).toBe('text');
    expect(catalog).not.toHaveProperty('models');
    expect(catalog.nodes).toHaveLength(25);
    expect(catalog.nodes.every((n) => n.date !== null)).toBe(true);
    expect(JSON.stringify(catalog)).not.toContain('只能把');
    expect(catalog.templates.every((t) => !('prompt' in t))).toBe(true);
    await request(f.app.getHttpServer()).get('/api/v1/operations/templates').expect(401);
    await user.get('/api/v1/admin/operations/templates').expect(403);
    await user.post('/api/v1/operations/creations').send(input()).expect(403);
    await write(other, '/operations/creations', input(), 402);
  });
  it('常用资料按用户保存、加密、版本校验；不影响已提交快照', async () => {
    const saved = (
      await write(
        user,
        '/operations/profile',
        { facts: '含双早，不含接送。', revision: 0 },
        200,
        'patch',
      )
    ).body;
    expect(saved.revision).toBe(1);
    expect((await other.get('/api/v1/operations/profile')).body.facts).toBe('');
    expect(
      (await f.database.operationsProfile.findUniqueOrThrow({ where: { userId } })).encryptedFacts,
    ).not.toContain('双早');
    await write(user, '/operations/profile', { facts: '过期修改', revision: 0 }, 409, 'patch');
  });
  it('六场景分别经过真实流式 HTTP 上游，重复提交、重复执行只调用并扣款一次', async () => {
    for (const s of operationScenes) {
      const body = input(s.id, { modelId: imageId });
      if (s.id === 'marketing') original = body;
      const token = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
      const send = () =>
        user
          .post('/api/v1/operations/creations')
          .set('Origin', 'http://localhost:3000')
          .set('x-csrf-token', token)
          .send(body)
          .expect(201);
      const [a, b] = await Promise.all([send(), send()]);
      expect(a.body.creationId).toBe(b.body.creationId);
      expect(a.body.generation.id).toBe(b.body.generation.id);
      works.set(s.id, a.body);
      const before = upstream.state.calls.length;
      await write(user, '/generations/' + a.body.generation.id + '/stream', {}, 200);
      await engine.execute(a.body.generation.id);
      expect(upstream.state.calls).toHaveLength(before + 1);
      expect(upstream.state.calls.at(-1)!.body).toMatchObject({
        messages: [
          {
            role: 'user',
            content: expect.stringContaining('交付用途（公共规则'),
          },
        ],
      });
      const w = await detail(a.body.creationId);
      expect(w.revisions).toHaveLength(1);
      expect(w.revisions[0]!.generation?.charged).toBe('0.14');
      expect(w.revisions[0]!.output?.title).toBe('酒店营销方案');
      expect(w.revisions[0]!.output?.shots).toEqual([]);
    }
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('999.16');
    const first = works.get('marketing')!;
    await other.get('/api/v1/operations/creations/' + first.creationId).expect(404);
    await write(
      user,
      '/operations/creations',
      { ...original, form: { ...original.form, values: { topic: '不同内容' } } },
      409,
    );
  });
  it('手动编辑不创建请求或扣费，重复保存幂等，旧版本及资料保持不变', async () => {
    const first = works.get('marketing')!,
      before = await f.database.aiRequest.count(),
      balance = (await user.get('/api/v1/billing/summary')).body.available;
    const body = {
      parentId: first.revisionId,
      idempotencyKey: randomUUID(),
      output: { ...operationFixture(), title: '手工编辑标题' },
    };
    await write(other, '/operations/creations/' + first.creationId + '/edits', body, 404);
    await write(user, '/operations/creations/' + first.creationId + '/edits', body);
    await write(user, '/operations/creations/' + first.creationId + '/edits', body);
    await write(
      user,
      '/operations/creations',
      { ...input(), idempotencyKey: body.idempotencyKey },
      409,
    );
    await write(
      user,
      '/operations/creations/' + first.creationId + '/edits',
      { ...body, output: { ...body.output, title: '变更内容' } },
      409,
    );
    const w = await detail(first.creationId);
    expect(w.revisions).toHaveLength(2);
    expect(w.revisions[1]!.source).toBe('EDIT');
    expect(w.revisions[1]!.generation).toBeNull();
    expect(w.revisions[0]!.output?.title).toBe('酒店营销方案');
    expect(await f.database.aiRequest.count()).toBe(before);
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe(balance);
    await write(
      user,
      '/operations/profile',
      { facts: '现已修改常用资料', revision: 1 },
      200,
      'patch',
    );
    expect((await detail(first.creationId)).revisions[0]!.form.facts).toContain('示例客房');
  });
  it('基于选定版本继续调整与分镜分别创建新请求，页面查询不隐含生成', async () => {
    const first = works.get('video')!,
      before = upstream.state.calls.length;
    const body = { ...input('video'), parentId: first.revisionId, action: 'storyboard' };
    const result = (
      await write(user, '/operations/creations/' + first.creationId + '/revisions', body)
    ).body;
    expect(upstream.state.calls).toHaveLength(before);
    await engine.execute(result.generation.id);
    let w = await detail(first.creationId);
    expect(w.revisions[1]!.output?.shots).toHaveLength(1);
    expect(w.revisions[1]!.parentId).toBe(first.revisionId);
    await user.get('/api/v1/operations/templates');
    await detail(first.creationId);
    expect(upstream.state.calls).toHaveLength(before + 1);
    const revise = (
      await write(user, '/operations/creations/' + first.creationId + '/revisions', {
        ...input('video'),
        parentId: first.revisionId,
        action: 'refine',
        instruction: '缩短口播，保留早餐内容',
      })
    ).body;
    await engine.execute(revise.generation.id);
    w = await detail(first.creationId);
    expect(w.revisions[2]!.parentId).toBe(first.revisionId);
    expect(w.revisions[2]!.sequence).toBe(3);
    expect(upstream.state.calls.at(-1)!.body).toMatchObject({
      messages: [
        {
          content: expect.stringContaining('改正其中混入的创作指导'),
        },
      ],
    });
    await write(
      user,
      '/operations/creations/' + works.get('free')!.creationId + '/revisions',
      { ...input('free'), parentId: works.get('free')!.revisionId, action: 'storyboard' },
      400,
    );
  });
  it('后台草稿预览无模型调用，发布版本不可变、旧提交幂等、过期新提交拒绝', async () => {
    const before = upstream.state.calls.length;
    let templates = (await admin.get('/api/v1/admin/operations/templates'))
      .body as AdminOperationTemplate[];
    let t = templates.find((t) => t.scene === 'marketing')!;
    const existingVersions = t.versions.length;
    const config = { ...t.versions[0]!.config, name: '营销方案新版本', defaultModelId: modelId };
    expect(
      (await write(admin, '/admin/operations/templates/preview', { scene: t.scene, config })).body
        .prompt,
    ).toContain('智宿AI运营结果');
    templates = (
      await write(admin, '/admin/operations/templates/' + t.id + '/versions', {
        revision: t.revision,
        config,
      })
    ).body;
    t = templates.find((r) => r.id === t.id)!;
    templates = (
      await write(admin, '/admin/operations/templates/' + t.id + '/publish', {
        revision: t.revision,
      })
    ).body;
    t = templates.find((r) => r.id === t.id)!;
    expect(t.versions).toHaveLength(existingVersions + 1);
    await write(
      admin,
      '/admin/operations/templates/' + t.id,
      { revision: t.revision - 1, enabled: false, sort: 0 },
      409,
      'patch',
    );
    await write(user, '/operations/creations', input(), 409);
    expect((await write(user, '/operations/creations', original)).body.generation.id).toBe(
      works.get('marketing')!.generation.id,
    );
    expect((await detail(works.get('marketing')!.creationId)).revisions[0]!.template.name).toBe(
      '营销活动',
    );
    expect(upstream.state.calls).toHaveLength(before);
    catalog = (await user.get('/api/v1/operations/templates')).body;
    await expect(
      f.database.operationTemplateVersion.update({
        where: { id: t.versions[0]!.id },
        data: { config: config as unknown as Prisma.InputJsonValue },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.operationTemplate.update({
        where: { id: t.id },
        data: { currentVersionId: catalog.templates.find((t) => t.scene === 'video')!.versionId },
      }),
    ).rejects.toThrow();
    const node = catalog.nodes.find((n) => n.name === '情人节')!;
    // date 由后端换算得出，保存请求只带可编辑字段
    const values = {
      name: node.name,
      description: node.description,
      month: node.month,
      day: node.day,
      rule: node.rule,
      brief: node.brief,
      enabled: node.enabled,
      sort: node.sort,
    };
    await write(
      admin,
      '/admin/operations/nodes/' + node.id,
      { ...values, revision: node.revision, month: 2, day: 30 },
      400,
      'patch',
    );
    await write(
      admin,
      '/admin/operations/nodes/' + node.id,
      { ...values, revision: node.revision, description: '测试节点说明' },
      200,
      'patch',
    );
  });
  it('自定义发布模板复用公共交付规则，完整资料与仅主题均沿原链执行且思考不进入成品', async () => {
    let templates = (await admin.get('/api/v1/admin/operations/templates'))
      .body as AdminOperationTemplate[];
    let t = templates.find((t) => t.scene === 'xiaohongshu')!;
    const config = {
      ...t.versions[0]!.config,
      prompt: '自定义风格：语言简短，保留用户提供的价格与权益。',
      sections: ['备选标题', '发布正文', '投放说明'],
    };
    const calls = upstream.state.calls.length;
    const preview = (
      await write(admin, '/admin/operations/templates/preview', { scene: t.scene, config })
    ).body;
    expect(preview.prompt).toContain(config.prompt);
    expect(preview.prompt).toContain('可直接发布的小红书成稿');
    expect(preview.sections).toEqual(config.sections);
    expect(upstream.state.calls).toHaveLength(calls);
    templates = (
      await write(admin, '/admin/operations/templates/' + t.id + '/versions', {
        revision: t.revision,
        config,
      })
    ).body;
    t = templates.find((r) => r.id === t.id)!;
    await write(admin, '/admin/operations/templates/' + t.id + '/publish', {
      revision: t.revision,
    });
    catalog = (await user.get('/api/v1/operations/templates')).body;

    for (const sample of [
      {
        facts: '亲子房699元一晚，含双早。',
        values: { topic: '周末带娃住酒店', product: '亲子房含双早，699元' },
        body: '周末带娃换个节奏。亲子房699元一晚，含双早。',
      },
      {
        facts: '',
        values: { topic: '给消费者写亲子房选购攻略', product: '', source: ' ' },
        body: '带娃选房，建议先核对床型、可住人数和早餐份数，再按自己的出行需要选择。',
      },
    ]) {
      const output = {
        ...operationFixture(false, false),
        sections: [{ heading: '发布正文', body: sample.body }],
      };
      upstream.state.operationResponse = JSON.stringify(output);
      upstream.state.reasoningChunks = [
        { field: 'reasoning_content', text: 'private-delivery-thinking' },
        { field: 'reasoning', text: 'private-generic-thinking' },
      ];
      const before = upstream.state.calls.length;
      const body = input('xiaohongshu', { facts: sample.facts, values: sample.values });
      let partial = '';
      try {
        const created = (await write(user, '/operations/creations', body)).body;
        await engine.execute(created.generation.id, (text) => (partial += text));
        await engine.execute(created.generation.id);
        expect(upstream.state.calls).toHaveLength(before + 1);
        const prompt = (
          upstream.state.calls.at(-1)!.body!.messages as { role: string; content: string }[]
        )[0]!.content;
        expect(prompt).toContain(config.prompt);
        expect(prompt).toContain('可直接发布的小红书成稿');
        expect(prompt).toContain('分段结构：' + config.sections.join('、'));
        expect(prompt).toContain(sample.values.topic);
        expect(prompt).not.toContain('未提供');
        expect(prompt).not.toContain('现已修改常用资料');
        if (sample.facts) {
          expect(prompt).toContain(sample.facts);
          expect(prompt.indexOf('当前需求：')).toBeLessThan(prompt.indexOf('背景资料（'));
        } else expect(prompt).not.toContain('背景资料（');
        const revision = (await detail(created.creationId)).revisions[0]!;
        expect(revision.form.facts).toBe(sample.facts);
        expect(revision.output).toEqual(output);
        expect(revision.generation?.charged).toBe('0.14');
        expect(partial).toBe(JSON.stringify(output));
        expect(JSON.stringify(revision)).not.toContain('private-');
      } finally {
        upstream.state.operationResponse = null;
        upstream.state.reasoningChunks = [];
      }
    }
    templates = (await admin.get('/api/v1/admin/operations/templates')).body;
    expect(templates.find((r) => r.id === t.id)!.versions[0]!.config).toEqual(config);
    expect(
      (await detail(works.get('xiaohongshu')!.creationId)).revisions[0]!.template.versionId,
    ).not.toBe(catalog.templates.find((r) => r.scene === 'xiaohongshu')!.versionId);
  });
  it('营销节点拒绝无效日期规则，允许保留无日期的停用节点', async () => {
    const nodes = (await admin.get('/api/v1/admin/operations/nodes'))
      .body as OperationsCatalog['nodes'];
    const { id, date: _date, ...values } = nodes.find((n) => n.name === '情人节')!;
    void _date;
    for (const rule of [
      {},
      { type: 'lunar', month: 5, day: 31 },
      { type: 'range', from: { month: 2, day: 30 }, to: { month: 3, day: 1 } },
      { type: 'term', month: 5, startDay: 1, endDay: 3, term: '清明' },
    ])
      await write(
        admin,
        '/admin/operations/nodes/' + id,
        { ...values, month: null, day: null, rule },
        400,
        'patch',
      );
    const saved = (
      await write(
        admin,
        '/admin/operations/nodes/' + id,
        { ...values, month: null, day: null, rule: null, enabled: false },
        200,
        'patch',
      )
    ).body as OperationsCatalog['nodes'];
    expect(saved.find((n) => n.id === id)).toMatchObject({ date: null, enabled: false });
    await write(
      admin,
      '/admin/operations/nodes/' + id,
      { ...values, revision: values.revision + 1 },
      200,
      'patch',
    );
  });
  it('排版失败保留原文与真实费用，缺失用量失败免收，不假装成功或自动重试', async () => {
    upstream.state.operationResponse = '非 JSON 原文 <script>alert(1)</script>';
    const malformed = (await write(user, '/operations/creations', input('free'))).body;
    try {
      await engine.execute(malformed.generation.id);
    } finally {
      upstream.state.operationResponse = null;
    }
    const r = (await detail(malformed.creationId)).revisions[0]!;
    expect(r.formatError).toBe(true);
    expect(r.rawText).toContain('<script>');
    expect(r.generation?.charged).toBe('0.14');
    upstream.state.missingUsage = true;
    const unknown = (await write(user, '/operations/creations', input('free'))).body;
    try {
      await engine.execute(unknown.generation.id);
    } finally {
      upstream.state.missingUsage = false;
    }
    const u = (await detail(unknown.creationId)).revisions[0]!;
    expect(u.generation?.status).toBe('FAILED');
    expect(u.output).toBeNull();
    await write(
      user,
      '/operations/creations/' + unknown.creationId + '/revisions',
      { ...input('free'), parentId: u.id, action: 'refine', instruction: '再写一次' },
      409,
    );
    await user.get('/api/v1/operations/revisions/' + u.id + '/brief').expect(409);
    const retryBody = { revisionId: u.id, idempotencyKey: randomUUID() };
    const retry = (
      await write(user, '/operations/creations/' + unknown.creationId + '/retry', retryBody)
    ).body;
    const duplicate = (
      await write(user, '/operations/creations/' + unknown.creationId + '/retry', retryBody)
    ).body;
    expect(duplicate.generation.id).toBe(retry.generation.id);
    await engine.execute(retry.generation.id);
    const retried = (await detail(unknown.creationId)).revisions;
    expect(retried[1]!.generation?.status).toBe('SUCCEEDED');
    expect(retried[0]!.generation?.charged).toBe('0.00');
    expect(retried[1]!.form).toEqual(u.form);
  });
  it('配图跳转仅返回预填资料，显式生图保存来源；来源归属和数据库约束生效', async () => {
    const first = works.get('marketing')!,
      calls = upstream.state.calls.length;
    const brief = (
      await user.get('/api/v1/operations/revisions/' + first.revisionId + '/brief').expect(200)
    ).body;
    expect(brief.description).toContain('真实客房');
    expect(upstream.state.calls).toHaveLength(calls);
    await other.get('/api/v1/operations/revisions/' + first.revisionId + '/brief').expect(404);
    const visual = (await user.get('/api/v1/visual-factory/templates')).body as VisualCatalog,
      t = visual.templates.find((t) => t.key === 'free-general')!;
    const body = {
      form: {
        templateVersionId: t.versionId,
        modelId: imageId,
        style: t.defaultStyle,
        description: brief.description,
        headline: '真实客房',
        copy: '',
        size: 'auto',
        materialIds: [],
        instruction: '',
      },
      idempotencyKey: randomUUID(),
      sourceOperationRevisionId: first.revisionId,
    };
    const result = (await write(user, '/visual-factory/creations', body)).body;
    expect(upstream.state.calls).toHaveLength(calls);
    await engine.execute(result.generation.id);
    expect(upstream.state.calls.at(-1)!.body?.prompt).not.toContain('制作酒店客房促销海报');
    expect(
      (await f.database.visualCreation.findUniqueOrThrow({ where: { id: result.creationId } }))
        .scene,
    ).toBe('free');
    expect(
      (await f.database.visualCreation.findUniqueOrThrow({ where: { id: result.creationId } }))
        .sourceOperationRevisionId,
    ).toBe(first.revisionId);
    await expect(
      f.database.visualCreation.update({
        where: { id: result.creationId },
        data: { sourceOperationRevisionId: null },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.operationRevision.update({
        where: { id: first.revisionId },
        data: { encryptedSnapshot: 'replace' },
      }),
    ).rejects.toThrow();
    const otherWork = await f.database.operationCreation.create({
      data: { userId: otherId, title: '隔离作品', scene: 'marketing' },
    });
    await expect(
      f.database.operationRevision.create({
        data: {
          userId: otherId,
          creationId: otherWork.id,
          parentId: first.revisionId,
          templateVersionId: catalog.templates.find((t) => t.scene === 'marketing')!.versionId,
          sequence: 2,
          source: 'EDIT',
          action: 'edit',
          encryptedSnapshot: 'invalid',
          idempotencyKey: randomUUID(),
        },
      }),
    ).rejects.toThrow();
  });
  it('删除幂等且不可撤销，保留请求/费用/图片，未执行任务仍可按原请求完成', async () => {
    const pending = (await write(user, '/operations/creations', input('free'))).body;
    await write(other, '/operations/creations/' + pending.creationId, {}, 404, 'delete');
    await write(user, '/operations/creations/' + pending.creationId, {}, 200, 'delete');
    await write(user, '/operations/creations/' + pending.creationId, {}, 200, 'delete');
    await engine.execute(pending.generation.id);
    expect((await engine.view(pending.generation.id, userId)).status).toBe('SUCCEEDED');
    await user.get('/api/v1/operations/creations/' + pending.creationId).expect(404);
    expect(
      (await user.get('/api/v1/operations/creations')).body.items.some(
        (w: { id: string }) => w.id === pending.creationId,
      ),
    ).toBe(false);
    await expect(
      f.database.operationCreation.update({
        where: { id: pending.creationId },
        data: { deletedAt: null },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.operationCreation.delete({ where: { id: pending.creationId } }),
    ).rejects.toThrow();
    await write(
      user,
      '/operations/creations/' + pending.creationId + '/revisions',
      { ...input('free'), parentId: pending.revisionId, action: 'refine', instruction: '继续' },
      404,
    );
    expect(
      await f.database.operationRevision.count({ where: { creationId: pending.creationId } }),
    ).toBe(1);
  });
});
