import {
  generationLimitsSchema,
  generationPolicySchema,
} from '../../packages/contracts/src/generation-limits';
import { configureTestModels } from '../support/global-models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { readyMemory } from '../support/agent-memory';
import { testUpstream, fixturePng } from '../support/upstream';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { encryptSecret } from '../../packages/security/src';
import { defaultConfig } from '../../packages/agent/src/config';
import type { AgentTaskView, AgentMemoryView } from '../../packages/contracts/src/agent';
type Client = ReturnType<typeof request.agent>;
describe('智能助手：Pi循环、本人资料、任务恢复与实际结算', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    u: Awaited<ReturnType<typeof testUpstream>>,
    a: AgentService,
    admin: Client,
    user: Client,
    other: Client,
    userId: string,
    modelId: string,
    imageId: string,
    task: AgentTaskView;
  async function write(c: Client, path: string, body: object = {}, method = 'post', status = 201) {
    const csrf = (await c.get('/api/v1/auth/csrf')).body.csrfToken;
    return (
      method === 'patch'
        ? c.patch('/api/v1' + path)
        : method === 'delete'
          ? c.delete('/api/v1' + path)
          : c.post('/api/v1' + path)
    )
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  async function settle(id: string) {
    for (let i = 0; i < 15; i++) {
      await a.runner.tick();
      await a.platform.engine.dispatch((id) => a.platform.engine.execute(id));
      task = await a.platform.detail(userId, id);
      if (!['QUEUED', 'RUNNING', 'WAITING_TOOL'].includes(task.runs[0]!.status)) break;
    }
    return task;
  }
  beforeAll(async () => {
    u = await testUpstream();
    f = await testApplication({ transport: u.transport });
    a = f.app.get(AgentService);
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'agent_admin', password: fixturePassword });
    userId = (
      await write(user, '/auth/register', { username: 'agent_user', password: fixturePassword })
    ).body.user.id;
    await write(other, '/auth/register', { username: 'agent_other', password: fixturePassword });
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'agent',
        name: '助手测试',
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
      reason: '助手测试收款',
    });
    const providerId = randomUUID();
    await f.database.provider.create({
      data: {
        id: providerId,
        name: 'Agent上游',
        baseUrl: 'https://api.example.com/v1',
        enabled: true,
        encryptedApiKey: encryptSecret(
          u.state.key,
          '1'.repeat(64),
          'provider:' + providerId + ':api-key:v1',
        ),
      },
    });
    for (const kind of ['text', 'image-generation']) {
      const pm = await f.database.providerModel.create({
        data: {
          providerId,
          upstreamId: 'agent-' + kind,
          protocol: kind === 'text' ? 'chat_completions' : 'images_generations',
          capabilities: [kind],
          enabled: true,
          imageInput: 'auto',
          maxReferenceImages: 9,
        },
      });
      const m = await f.database.platformModel.create({
        data: {
          slug: 'agent-' + kind,
          name: '助手' + kind,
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
    await write(admin, '/admin/agent/publish', {
      revision: 0,
      config: {
        ...defaultConfig,
        enabled: true,
        plannerModelId: modelId,
        imageModelId: imageId,
      },
    });
  });
  afterAll(async () => {
    await f?.close();
    await u?.close();
  });
  it('运营页面对应的用户与后台API均已移除', async () => {
    await user.get('/api/v1/operations/templates').expect(404);
    await user.get('/api/v1/operations/profile').expect(404);
    await user.get('/api/v1/operations/creations').expect(404);
    await admin.get('/api/v1/admin/operations/templates').expect(404);
    await admin.get('/api/v1/admin/operations/nodes').expect(404);
    await write(user, '/operations/creations', { idempotencyKey: randomUUID() }, 'post', 404);
  });
  it('首次资料完成后可用；资料加密、版本检查和免费表单', async () => {
    const m = (await user.get('/api/v1/agent/memory').expect(200)).body as AgentMemoryView;
    expect(m.facts).toBe('');
    expect(m.profileRevision).toBe(0);
    expect(m.onboardingDismissed).toBe(false);
    const n = (
      await write(
        user,
        '/agent/memory',
        {
          ...readyMemory(m, { types: ['商务酒店', '度假酒店'], starRating: '舒适型' }),
          facts: '杭州精品酒店，有庭院',
          preferences: ['自然可信'],
          onboardingDismissed: true,
        },
        'patch',
        200,
      )
    ).body;
    expect(
      (await f.database.agentMemory.findUniqueOrThrow({ where: { userId } })).encryptedFacts,
    ).not.toContain('杭州');
    expect(u.state.calls).toHaveLength(0);
    await write(user, '/agent/memory', { ...m, onboardingDismissed: true }, 'patch', 409);
    expect((await other.get('/api/v1/agent/memory')).body.facts).toBe('');
    expect(n.revision).toBe(1);
    await user.get('/api/v1/admin/agent/settings').expect(403);
  });
  it('真实Pi直接交付文案，图片工具复用现有版本与积分', async () => {
    u.state.agentResponses.push(
      { tools: [{ name: 'read_profile', arguments: {} }] },
      {
        tools: [
          {
            name: 'generate_image',
            arguments: { description: '结合酒店资料制作周末亲子宣传图，不写价格', size: 'auto' },
          },
        ],
      },
      { content: '## 周末亲子陪伴\n\n在有庭院的杭州精品酒店，留一段家人相伴的时光。配图已完成。' },
    );
    const body = {
      idempotencyKey: randomUUID(),
      message: '制作一篇小红书文案和一张周末亲子宣传图，不写价格',
      materialIds: [],
    };
    task = (await write(user, '/agent/tasks', body)).body;
    const run = await f.database.agentRun.findUniqueOrThrow({ where: { id: task.runs[0]!.id } });
    expect(run.generationPolicy).toHaveProperty('limits.textMaxOutputTokens', 4096);
    await expect(
      f.database.agentRun.update({
        where: { id: run.id },
        data: {
          generationPolicy: {
            ...generationPolicySchema.parse(run.generationPolicy),
            revision: 999,
          },
        },
      }),
    ).rejects.toThrow();
    expect(run.modelSnapshot).toEqual({ textModelId: modelId, imageModelId: imageId });
    await expect(
      f.database.agentRun.update({
        where: { id: run.id },
        data: { modelSnapshot: { textModelId: null, imageModelId: null } },
      }),
    ).rejects.toThrow();
    const sourceModel = await f.database.platformModel.findUniqueOrThrow({
      where: { id: modelId },
      include: { routes: true, prices: true },
    });
    const nextModel = await f.database.platformModel.create({
      data: {
        slug: 'agent-global-switch',
        name: '切换后的统一文本模型',
        kind: 'text',
        enabled: true,
        routes: {
          create: { providerModelId: sourceModel.routes[0]!.providerModelId, enabled: true },
        },
        prices: {
          create: {
            version: 1,
            effectiveAt: new Date(Date.now() - 1000),
            creditRates: sourceModel.prices[0]!.creditRates!,
          },
        },
      },
    });
    const originalLimits = generationLimitsSchema.parse(
      (await f.database.platformSettings.findUniqueOrThrow({ where: { id: 'default' } }))
        .generationLimits,
    );
    await f.database.platformSettings.update({
      where: { id: 'default' },
      data: {
        generationLimits: { ...originalLimits, textMaxOutputTokens: 8192 },
        generationRevision: { increment: 1 },
      },
    });
    await configureTestModels(f.database, { textModelId: nextModel.id });
    expect((await a.platform.published())?.config.plannerModelId).toBe(nextModel.id);
    await configureTestModels(f.database, { textModelId: null });
    await settle(task.id);
    const steps = await f.database.agentStep.findMany({
      where: { runId: run.id, requestId: { not: null } },
    });
    const requests = await f.database.aiRequest.findMany({
      where: { id: { in: steps.map((s) => s.requestId!) } },
    });
    expect(
      requests.filter((r) => r.platformModelId === modelId).length,
      JSON.stringify(task.runs),
    ).toBeGreaterThan(0);
    expect(requests.some((r) => r.platformModelId === nextModel.id)).toBe(false);
    await configureTestModels(f.database, { textModelId: modelId });
    await f.database.platformSettings.update({
      where: { id: 'default' },
      data: { generationLimits: originalLimits, generationRevision: { increment: 1 } },
    });
    expect(
      u.state.calls
        .filter((c) => c.endpoint === 'chat/completions')
        .every((c) => c.body?.max_tokens === 4096),
    ).toBe(true);
    expect(task.runs[0]!.status, JSON.stringify(task.runs)).toBe('SUCCEEDED');
    expect(task.artifacts, JSON.stringify(task.runs)).toHaveLength(1);
    expect(
      task.messages.some((m) => m.role === 'assistant' && m.content.includes('周末亲子陪伴')),
    ).toBe(true);
    expect(task.artifacts.some((v) => v.visual)).toBe(true);
    expect(task.artifacts.every((v) => v.runId === task.runs[0]!.id)).toBe(true);
    expect(task.messages.every((m) => m.runId === task.runs[0]!.id)).toBe(true);
    const imagePrompt = u.state.calls.find((c) => c.endpoint === 'images/generations')!.body!
      .prompt;
    expect(imagePrompt).toContain('杭州精品酒店');
    expect(imagePrompt).toContain('酒店类型：商务酒店、度假酒店');
    expect(imagePrompt).toContain('星级档次：舒适型');
    expect(imagePrompt).toContain('有庭院');
    expect(imagePrompt).toContain('自然可信');
    const plannerCalls = u.state.calls.filter((c) => c.endpoint === 'chat/completions');
    expect(plannerCalls.every((c) => Array.isArray(c.body?.tools))).toBe(true);
    expect(JSON.stringify(plannerCalls[0]!.body)).toContain('杭州精品酒店');
    expect(JSON.stringify(plannerCalls[0]!.body)).toContain('自然可信');
    expect(
      plannerCalls
        .flatMap((c) => c.body?.tools as { function: { name: string } }[])
        .map((t) => t.function.name),
    ).not.toContain('generate_copy');
    const before = u.state.calls.length;
    await write(user, '/agent/tasks', body);
    await a.runner.tick();
    expect(u.state.calls).toHaveLength(before);
    expect(await f.database.creditLedger.count({ where: { userId, kind: 'SETTLE' } })).toBe(4);
    await other.get('/api/v1/agent/tasks/' + task.id).expect(404);
  });
  it('独立图片首版及调整请求不携带助手资料或偏好', async () => {
    const memory = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    const assertIsolated = (body: unknown) => {
      const prompt = JSON.stringify(body);
      expect(prompt).not.toContain(memory.facts);
      for (const preference of memory.preferences) expect(prompt).not.toContain(preference);
    };
    const visualTemplates = (await user.get('/api/v1/visual-factory/templates')).body.templates;
    const v = visualTemplates.find((v: { scene: string }) => v.scene === 'free');
    const form = {
      templateVersionId: v.versionId,
      modelId: imageId,
      style: v.defaultStyle,
      description: '独立创作一张图片',
      headline: '',
      copy: '',
      size: 'auto',
      materialIds: [],
      instruction: '',
    };
    const image = (
      await write(user, '/visual-factory/creations', { idempotencyKey: randomUUID(), form })
    ).body;
    await a.platform.engine.execute(image.generation.id);
    assertIsolated(u.state.calls.at(-1)!.body);
    const done = (await a.platform.visual.detail(userId, image.creationId)).revisions[0]!;
    const next = (
      await write(user, '/visual-factory/creations/' + image.creationId + '/revisions', {
        idempotencyKey: randomUUID(),
        parentId: image.revisionId,
        form: { ...form, materialIds: [done.generation.assets[0]!.id], instruction: '调整光线' },
      })
    ).body;
    await a.platform.engine.execute(next.generation.id);
    expect(u.state.calls.at(-1)!.endpoint).toBe('images/edits');
    assertIsolated(u.state.calls.at(-1)!.body);
    expect((await user.get('/api/v1/agent/memory')).body).toEqual(memory);
  });
  it('只改文案直接追加对话，不创建图片请求或独立成果，刷新可读取正文', async () => {
    const calls = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).length;
    const artifacts = task.artifacts.length;
    u.state.agentResponses.push({ content: '在庭院里慢下来，和家人一起享受周末。' });
    const body = { idempotencyKey: randomUUID(), message: '只把文案改得更自然，图片保持原样' };
    await write(user, '/agent/tasks/' + task.id + '/messages', body);
    await settle(task.id);
    expect(task.runs[0]!.status).toBe('SUCCEEDED');
    expect(task.artifacts).toHaveLength(artifacts);
    expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(calls);
    expect(
      task.messages.some((m) => m.role === 'assistant' && m.content.includes('在庭院里慢下来')),
    ).toBe(true);
    const persisted = (await user.get('/api/v1/agent/tasks/' + task.id).expect(200))
      .body as AgentTaskView;
    expect(persisted.messages).toEqual(task.messages);
    const before = u.state.calls.length;
    await write(user, '/agent/tasks/' + task.id + '/messages', body);
    await a.runner.tick();
    expect(u.state.calls).toHaveLength(before);
  });
  it('删除记忆后新任务不注入旧资料；清空不删除已有成果', async () => {
    const m = (await user.get('/api/v1/agent/memory')).body;
    await write(user, '/agent/memory', { ...m, saveMode: 'clear' }, 'patch', 200);
    await write(
      user,
      '/agent/tasks',
      { idempotencyKey: randomUUID(), message: '你好' },
      'post',
      409,
    );
    const cleared = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    await write(
      user,
      '/agent/memory',
      readyMemory(cleared, { name: '苏州花园酒店', city: '苏州市', district: '姑苏区' }),
      'patch',
      200,
    );
    const t = (await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '你好' }))
      .body as AgentTaskView;
    await settle(t.id);
    const call = u.state.calls
      .filter((c) => Array.isArray((c.body as { tools?: unknown })?.tools))
      .at(-1)!;
    expect(JSON.stringify(call.body)).not.toContain('杭州精品酒店');
    expect(await f.database.agentArtifact.count()).toBe(1);
  });
  it('自然语言资料与偏好复用同一规划轮；临时风格不进入记忆', async () => {
    const m = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    u.state.agentResponses.push(
      {
        tools: [
          {
            name: 'update_profile',
            arguments: {
              sourceQuote: '我们是一家杭州的精品酒店',
              mode: 'append',
              revision: m.profileRevision,
            },
          },
          {
            name: 'update_preferences',
            arguments: {
              sourceQuote: '以后都用自然口吻',
              mode: 'append',
              revision: m.revision + 1,
            },
          },
        ],
      },
      { content: '已记入酒店资料，后续创作会参考。' },
    );
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '我们是一家杭州的精品酒店，以后都用自然口吻',
      })
    ).body as AgentTaskView;
    await settle(t.id);
    expect(task.runs[0]!.status, JSON.stringify(task.runs)).toBe('SUCCEEDED');
    const saved = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    expect(saved.facts).toContain('我们是一家杭州的精品酒店');
    expect(saved.preferences).toContain('以后都用自然口吻');
    u.state.agentResponses.push(
      {
        tools: [
          {
            name: 'update_preferences',
            arguments: { sourceQuote: '活泼口吻', mode: 'append', revision: saved.revision },
          },
        ],
      },
      { content: '本次要求仅用于当前任务。' },
    );
    const temp = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '我们这次用活泼口吻',
      })
    ).body as AgentTaskView;
    await settle(temp.id);
    expect((await user.get('/api/v1/agent/memory')).body.preferences).toEqual(saved.preferences);
    u.state.agentResponses.push(
      {
        tools: [
          {
            name: 'update_profile',
            arguments: { sourceQuote: '海边酒店', mode: 'append', revision: saved.profileRevision },
          },
        ],
      },
      { content: '案例信息仅用于本次任务。' },
    );
    const hypothetical = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '假设这是一家海边酒店，给客户案例使用',
      })
    ).body as AgentTaskView;
    await settle(hypothetical.id);
    expect((await user.get('/api/v1/agent/memory')).body.facts).toEqual(saved.facts);
  });
  it('局部改酒店资料与偏好时保留其他事实和偏好', async () => {
    const m = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    const initial = (
      await write(
        user,
        '/agent/memory',
        {
          ...readyMemory(
            m,
            {
              ...m.hotelProfile!,
              background: [m.hotelProfile!.background, '共有40间客房，提供早餐']
                .filter(Boolean)
                .join('\n'),
            },
            {
              ...m.creativePreferences,
              additional: [...m.creativePreferences.additional, '不使用夸张广告词'],
            },
          ),
        },
        'patch',
        200,
      )
    ).body as AgentMemoryView;
    u.state.agentResponses.push(
      {
        tools: [
          {
            name: 'update_profile',
            arguments: {
              sourceQuote: '50间客房',
              previousText: '40间客房',
              mode: 'edit',
              revision: initial.profileRevision,
            },
          },
          {
            name: 'update_preferences',
            arguments: {
              sourceQuote: '以后都用简洁口吻',
              value: '以后都用自然口吻',
              mode: 'replace',
              revision: initial.revision + 1,
            },
          },
        ],
      },
      { content: '已更新客房数量和口吻偏好。' },
    );
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '把客房数量修改为50间客房，以后都用简洁口吻，替换原来的自然口吻',
      })
    ).body as AgentTaskView;
    await settle(t.id);
    const saved = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    expect(task.runs[0]!.status, JSON.stringify(task.runs)).toBe('SUCCEEDED');
    expect(saved.facts).toContain('杭州的精品酒店');
    expect(saved.facts).toContain('50间客房，提供早餐');
    expect(saved.facts).not.toContain('40间客房');
    expect(saved.preferences).toEqual(
      expect.arrayContaining(['以后都用简洁口吻', '不使用夸张广告词']),
    );
  });
  it('进程在落库回复前中断后沿原规划请求恢复，不重复调用或扣费', async () => {
    u.state.agentResponses.push(
      { tools: [{ name: 'read_profile', arguments: {} }] },
      { content: '已读取酒店资料。' },
    );
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '查看我的酒店资料',
      })
    ).body as AgentTaskView;
    await a.runner.process(t.runs[0]!.id);
    const before = u.state.calls.length;
    await f.database.agentRun.update({
      where: { id: t.runs[0]!.id },
      data: { encryptedContext: null },
    });
    await a.runner.process(t.runs[0]!.id);
    expect(u.state.calls).toHaveLength(before);
    await settle(t.id);
    expect(task.runs[0]!.status, JSON.stringify(task.runs)).toBe('SUCCEEDED');
    expect(u.state.calls).toHaveLength(before + 1);
  });
  it('停止排队任务不调模型；数据库阻止换用户及修改历史', async () => {
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '不要执行的测试任务',
      })
    ).body as AgentTaskView;
    const before = u.state.calls.length;
    await write(user, '/agent/tasks/' + t.id + '/stop');
    await settle(t.id);
    expect(task.runs[0]!.status).toBe('STOPPED');
    expect(u.state.calls).toHaveLength(before);
    await expect(
      f.database.agentTask.update({ where: { id: t.id }, data: { userId: randomUUID() } }),
    ).rejects.toThrow();
    const version = await f.database.agentConfigVersion.findFirstOrThrow();
    await expect(
      f.database.agentConfigVersion.update({ where: { id: version.id }, data: { config: {} } }),
    ).rejects.toThrow();
  });
  it('并发Worker只执行一次规划；撤销会话后不启动排队步骤', async () => {
    await user
      .post('/api/v1/agent/tasks')
      .set('Origin', 'http://localhost:3000')
      .send({ message: '无凭证' })
      .expect(403);
    u.state.agentResponses.push({ content: '你好，请描述创作需求。' });
    const t = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '并发调度测试' })
    ).body as AgentTaskView;
    const before = u.state.calls.length;
    await Promise.all([a.runner.process(t.runs[0]!.id), a.runner.process(t.runs[0]!.id)]);
    expect(u.state.calls).toHaveLength(before + 1);
    const expired = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '撤销会话测试' })
    ).body as AgentTaskView;
    await f.database.session.update({
      where: {
        id: (await f.database.agentRun.findUniqueOrThrow({ where: { id: expired.runs[0]!.id } }))
          .sessionId,
      },
      data: { revokedAt: new Date() },
    });
    await a.runner.tick();
    expect(u.state.calls).toHaveLength(before + 1);
    await write(
      user,
      '/auth/login',
      { identifier: 'agent_user', password: fixturePassword },
      'post',
      200,
    );
  });
  it('图片失败释放账号，只重试失败步骤并保留已成功规划，双击幂等且不能越权', async () => {
    u.state.agentResponses.push({
      tools: [{ name: 'generate_image', arguments: { description: '重试配图测试', size: 'auto' } }],
    });
    const original = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '制作一张宣传配图',
      })
    ).body as AgentTaskView;
    await a.runner.process(original.runs[0]!.id);
    u.state.status = 503;
    try {
      await a.platform.engine.dispatch((id) => a.platform.engine.execute(id));
    } finally {
      u.state.status = 200;
    }
    await a.runner.process(original.runs[0]!.id);
    const failed = await a.platform.detail(userId, original.id);
    expect(failed.runs[0]!.status).toBe('FAILED');
    const before = u.state.calls.length;
    const newTask = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '现在可以继续新建任务',
      })
    ).body as AgentTaskView;
    await write(user, '/agent/tasks/' + newTask.id + '/stop');
    const body = { runId: original.runs[0]!.id, idempotencyKey: randomUUID() };
    await write(other, '/agent/tasks/' + original.id + '/retry', body, 'post', 409);
    const retry = (await write(user, '/agent/tasks/' + original.id + '/retry', body))
      .body as AgentTaskView;
    const duplicate = (await write(user, '/agent/tasks/' + original.id + '/retry', body))
      .body as AgentTaskView;
    expect(duplicate.runs.map((r) => r.id)).toEqual(retry.runs.map((r) => r.id));
    await settle(original.id);
    expect(task.runs[0]!.status).toBe('SUCCEEDED');
    expect(task.artifacts).toHaveLength(1);
    expect(u.state.calls.slice(before).map((c) => c.endpoint)).toEqual(['images/generations']);
    expect(task.runs[1]!.steps.find((s) => s.name === 'planner')?.status).toBe('SUCCEEDED');
    const pointer = await f.database.agentRun.findUniqueOrThrow({
      where: { id: task.runs[0]!.id },
    });
    expect(pointer.retryStepId).toBeTruthy();
    await expect(
      f.database.agentRun.update({ where: { id: pointer.id }, data: { retryStepId: null } }),
    ).rejects.toThrow();
  });
  it('后续规划失败重试恢复原对话上下文，不重新执行已完成工具；旧核对状态不锁账号', async () => {
    u.state.agentResponses.push({ tools: [{ name: 'read_profile', arguments: {} }] });
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '读取酒店资料后给我建议',
      })
    ).body as AgentTaskView;
    await a.runner.process(t.runs[0]!.id);
    u.state.missingUsage = true;
    try {
      await a.runner.process(t.runs[0]!.id);
    } finally {
      u.state.missingUsage = false;
    }
    const failed = await a.platform.detail(userId, t.id);
    expect(failed.runs[0]!.status).toBe('FAILED');
    u.state.agentResponses.push({ content: '基于刚才已读取的资料继续回答。' });
    const next = (
      await write(user, '/agent/tasks/' + t.id + '/retry', {
        runId: t.runs[0]!.id,
        idempotencyKey: randomUUID(),
      })
    ).body as AgentTaskView;
    const calls = u.state.calls.length;
    await a.runner.process(next.runs[0]!.id);
    const complete = await a.platform.detail(userId, t.id);
    expect(complete.runs[0]!.status).toBe('SUCCEEDED');
    expect(complete.runs[0]!.steps.map((s) => s.name)).toEqual(['planner']);
    expect(u.state.calls.length - calls).toBe(1);
    const legacy = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '旧核对记录' })
    ).body as AgentTaskView;
    await f.database.agentRun.update({
      where: { id: legacy.runs[0]!.id },
      data: { status: 'RECONCILIATION' },
    });
    const fresh = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '旧记录不影响新任务',
      })
    ).body as AgentTaskView;
    await write(user, '/agent/tasks/' + fresh.id + '/stop');
    const count = u.state.calls.length;
    await a.runner.tick();
    expect((await a.platform.detail(userId, legacy.id)).runs[0]!.status).toBe('FAILED');
    expect(u.state.calls).toHaveLength(count);
  });
  it('剩余一分时规划实际费用封顶扣除，余额归零不再启动生图', async () => {
    await write(
      other,
      '/agent/memory',
      readyMemory((await other.get('/api/v1/agent/memory')).body),
      'patch',
      200,
    );
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'agent-one',
        name: '一分测试',
        enabled: true,
        periodCredits: '1.00',
        priceMinor: '100',
      })
    ).body.find((p: { code: string }) => p.code === 'agent-one');
    const order = (
      await write(other, '/billing/orders', {
        planVersionId: plan.versions[0].id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body;
    await write(admin, '/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '100',
      reason: '低余额测试',
    });
    await f.database.modelPriceVersion.create({
      data: {
        platformModelId: modelId,
        version: 2,
        effectiveAt: new Date(Date.now() - 1000),
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '200000',
          cachedInputPerMillion: '200000',
          outputPerMillion: '200000',
        },
      },
    });
    u.state.agentResponses.push({
      tools: [{ name: 'generate_image', arguments: { description: '一张宣传图', size: 'auto' } }],
    });
    const t = (
      await write(other, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '生成一张宣传图片',
      })
    ).body as AgentTaskView;
    const before = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).length;
    await a.runner.tick();
    const balance = (await other.get('/api/v1/billing/summary')).body;
    expect(balance.available).toBe('0.00');
    expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(before);
    const planner = await f.database.agentStep.findFirstOrThrow({
      where: { runId: t.runs[0]!.id, name: 'planner' },
    });
    const reservation = await f.database.creditReservation.findUniqueOrThrow({
      where: { requestId: planner.requestId! },
    });
    expect(reservation.amount).toBeGreaterThan(100n);
    expect(reservation.settled).toBe(100n);
    await write(other, '/agent/tasks/' + t.id + '/stop');
    await a.runner.tick();
  });
  it('缺失用量失败免收并释放账号，多次派发不重新调用上游', async () => {
    u.state.missingUsage = true;
    u.state.agentResponses.push({
      tools: [{ name: 'generate_image', arguments: { description: '不应执行的图', size: 'auto' } }],
    });
    const t = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '制作一张图片' })
    ).body as AgentTaskView;
    await a.runner.process(t.runs[0]!.id);
    u.state.missingUsage = false;
    const before = u.state.calls.length;
    await a.runner.tick();
    await a.runner.tick();
    const current = await a.platform.detail(userId, t.id);
    expect(current.runs[0]!.status, JSON.stringify(current.runs)).toBe('FAILED');
    expect(u.state.calls).toHaveLength(before);
    expect(current.artifacts).toHaveLength(0);
    const step = await f.database.agentStep.findFirstOrThrow({
      where: { runId: t.runs[0]!.id, name: 'planner' },
    });
    expect(
      (await f.database.aiRequest.findUniqueOrThrow({ where: { id: step.requestId! } })).status,
    ).toBe('FAILED');
  });
  it.each([
    ['默认排序', '制作一张中秋餐饮套餐宣传图，不要客房和住宿促销'],
    ['多图组合排首位', '制作一张婚宴服务宣传图，不要客房促销'],
    ['全部停用', '制作一张菜品照片，不加文字或酒店Logo'],
  ])('自动配图使用中性模板，不受营销卡%s影响', async (mode, description) => {
    const heads = await f.database.visualTemplate.findMany({ where: { scene: 'promo' } });
    u.state.agentResponses.length = 0;
    try {
      if (mode === '多图组合排首位')
        await f.database.visualTemplate.update({
          where: { key: 'brand-collage' },
          data: { sort: 0 },
        });
      if (mode === '全部停用')
        await f.database.visualTemplate.updateMany({
          where: { scene: 'promo' },
          data: { enabled: false },
        });
      u.state.agentResponses.push(
        {
          tools: [{ name: 'generate_image', arguments: { description, size: 'auto' } }],
        },
        { content: '已完成。' },
      );
      const created = (
        await write(user, '/agent/tasks', {
          idempotencyKey: randomUUID(),
          message: description,
          materialIds: [],
        })
      ).body as AgentTaskView;
      const completed = await settle(created.id);
      expect(completed.runs[0]!.status, JSON.stringify(completed.runs)).toBe('SUCCEEDED');
      const image = completed.artifacts.find((artifact) => artifact.visual)!.visual!;
      expect(image.template.key).toBe('free-general');
      expect(image.generation.charged).toBe('5.00');
      const prompt = u.state.calls.filter((call) => call.endpoint === 'images/generations').at(-1)!
        .body!.prompt;
      expect(prompt).toContain(description);
      expect(prompt).not.toContain('制作酒店客房促销海报');
      expect(prompt).not.toContain('所有参考图共同参与合成');
    } finally {
      for (const head of heads)
        await f.database.visualTemplate.update({
          where: { id: head.id },
          data: { sort: head.sort, enabled: head.enabled },
        });
    }
  });
  describe('主动建议与批准', () => {
    let user: Client, userId: string, task: AgentTaskView;
    beforeAll(async () => {
      user = request.agent(f.app.getHttpServer());
      userId = (
        await write(user, '/auth/register', {
          username: 'agent_proposals_user',
          password: fixturePassword,
        })
      ).body.user.id;
      const plan = await f.database.plan.findUniqueOrThrow({
        where: { code: 'agent' },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      });
      const order = (
        await write(user, '/billing/orders', {
          planVersionId: plan.versions[0]!.id,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        })
      ).body;
      await write(admin, '/admin/billing/orders/' + order.id + '/confirm', {
        amountMinor: '100',
        reason: '动作提案独立测试账号',
      });
      const memory = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
      await write(user, '/agent/memory', readyMemory(memory), 'patch', 200);
    });
    async function settle(id: string) {
      for (let i = 0; i < 15; i++) {
        await a.runner.tick();
        await a.platform.engine.dispatch((id) => a.platform.engine.execute(id));
        task = await a.platform.detail(userId, id);
        if (!['QUEUED', 'RUNNING', 'WAITING_TOOL'].includes(task.runs[0]!.status)) break;
      }
      return task;
    }
    async function suggest(fallback = false) {
      u.state.agentResponses.length = 0;
      u.state.agentResponses.push({
        content: '建议配一张周末主题宣传图，确认后再制作。',
        tools: [
          {
            name: fallback ? 'generate_image' : 'propose_action',
            arguments: fallback
              ? { description: '周末庭院宣传图', size: 'auto' }
              : {
                  title: '制作周末庭院宣传图',
                  reason: '用酒店真实庭院素材呈现周末放松主题。',
                  action: {
                    tool: 'generate_image',
                    args: { description: '周末庭院宣传图，简洁明亮', size: 'auto' },
                  },
                },
          },
        ],
      });
      const created = (
        await write(user, '/agent/tasks', {
          idempotencyKey: randomUUID(),
          message: '帮我改善周末宣传效果',
        })
      ).body as AgentTaskView;
      const current = await settle(created.id);
      expect(current.runs[0]!.status, JSON.stringify(current.runs)).toBe('WAITING_APPROVAL');
      expect(current.proposals).toHaveLength(1);
      return current;
    }
    let proposedImage: AgentTaskView['artifacts'][number];
    it('模糊目标形成对话建议，等待期间不生图、不占图片次数，编辑后按批准参数仅执行一次', async () => {
      const images = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).length;
      const t = await suggest(),
        p = t.proposals[0]!;
      expect(p).toMatchObject({
        status: 'PENDING',
        creditsPerImage: '5.00',
        size: 'auto',
        tool: 'generate_image',
      });
      const row = await f.database.agentActionProposal.findUniqueOrThrow({ where: { id: p.id } });
      expect(row.encryptedContent).not.toContain('庭院');
      expect(
        (await f.database.agentRun.findUniqueOrThrow({ where: { id: p.runId } })).imageCount,
      ).toBe(0);
      const beforeWait = u.state.calls.length;
      await a.runner.tick();
      await a.runner.tick();
      expect(u.state.calls.length).toBe(beforeWait);
      expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(images);
      const path = '/agent/tasks/' + t.id + '/proposals/' + p.id;
      await write(
        other,
        path + '/approve',
        { revision: 1, idempotencyKey: randomUUID() },
        'post',
        404,
      );
      await write(
        user,
        path,
        { revision: 1, direction: '自然温暖，保留真实酒店庭院，不出现价格' },
        'patch',
        200,
      );
      await write(
        user,
        path,
        { revision: 1, direction: '自然温暖，保留真实酒店庭院，不出现价格' },
        'patch',
        200,
      );
      await write(
        user,
        path + '/approve',
        { revision: 1, idempotencyKey: randomUUID() },
        'post',
        409,
      );
      const body = { revision: 2, idempotencyKey: randomUUID() };
      await write(
        user,
        path + '/approve',
        { ...body, action: { tool: 'generate_image' } },
        'post',
        400,
      );
      const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
      const responses = await Promise.all(
        [0, 1].map(() =>
          user
            .post('/api/v1' + path + '/approve')
            .set('Origin', 'http://localhost:3000')
            .set('x-csrf-token', csrf)
            .send(body)
            .expect(201),
        ),
      );
      const approved = responses[0]!.body as AgentTaskView;
      await write(user, path + '/approve', body);
      await write(user, path + '/approve', { ...body, idempotencyKey: randomUUID() });
      expect(approved.runs).toHaveLength(2);
      const completed = await settle(t.id);
      expect(completed.runs[0]!.status, JSON.stringify(completed.runs)).toBe('SUCCEEDED');
      expect(completed.artifacts).toHaveLength(1);
      expect(u.state.calls.slice(beforeWait).map((c) => c.endpoint)).toEqual([
        'images/generations',
      ]);
      expect(u.state.calls.at(-1)!.body!.prompt).toContain(
        '自然温暖，保留真实酒店庭院，不出现价格',
      );
      expect(await f.database.agentRun.count({ where: { taskId: t.id } })).toBe(2);
      proposedImage = completed.artifacts[0]!;
    });
    it('聊天回复可以绑定唯一提案，重复发送和恢复不重复生图，等待不消耗原批次执行时限', async () => {
      const t = await suggest(),
        p = t.proposals[0]!;
      await f.database.agentRun.update({
        where: { id: p.runId },
        data: { createdAt: new Date(Date.now() - 86400000) },
      });
      const body = { message: '可以', idempotencyKey: randomUUID() };
      const next = (await write(user, '/agent/tasks/' + t.id + '/messages', body))
        .body as AgentTaskView;
      await write(user, '/agent/tasks/' + t.id + '/messages', body);
      expect(next.runs).toHaveLength(2);
      const before = u.state.calls.length;
      const completed = await settle(t.id);
      expect(completed.runs[0]!.status).toBe('SUCCEEDED');
      expect(u.state.calls.slice(before).map((c) => c.endpoint)).toEqual(['images/generations']);
    });
    it('用户跳过后不生图、不自动追问，下一条新要求使旧建议失效', async () => {
      const t = await suggest(),
        p = t.proposals[0]!;
      const before = u.state.calls.length;
      const body = { revision: p.revision, idempotencyKey: randomUUID() };
      await write(user, '/agent/tasks/' + t.id + '/proposals/' + p.id + '/reject', body);
      await write(user, '/agent/tasks/' + t.id + '/proposals/' + p.id + '/reject', body);
      await a.runner.tick();
      expect(u.state.calls.length).toBe(before);
      expect((await a.platform.detail(userId, t.id)).proposals[0]!.status).toBe('REJECTED');
      const newer = await suggest();
      u.state.agentResponses.push({ content: '可以先把宣传文字写得自然一些。' });
      await write(user, '/agent/tasks/' + newer.id + '/messages', {
        idempotencyKey: randomUUID(),
        message: '这次只讨论文案方向，不要图片',
      });
      await settle(newer.id);
      expect(task.proposals[0]!.status).toBe('STALE');
      expect(task.artifacts).toHaveLength(0);
    });
    it('模型直接尝试未授权图片时自动形成建议；明确只要文案时不建议也不生图', async () => {
      const t = await suggest(true);
      await write(user, '/agent/tasks/' + t.id + '/proposals/' + t.proposals[0]!.id + '/reject', {
        revision: 1,
        idempotencyKey: randomUUID(),
      });
      const before = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).length;
      u.state.agentResponses.push({
        tools: [
          { name: 'generate_image', arguments: { description: '不得自动生成', size: 'auto' } },
        ],
      });
      const onlyCopy = (
        await write(user, '/agent/tasks', {
          idempotencyKey: randomUUID(),
          message: '只要文案，不要配图',
        })
      ).body as AgentTaskView;
      const completed = await settle(onlyCopy.id);
      expect(completed.proposals).toHaveLength(0);
      expect(completed.artifacts).toHaveLength(0);
      expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(before);
    });
    it('改图提案绑定本人当前对话的成果版本，批准后追加版本且不再调用规划模型', async () => {
      u.state.agentResponses.length = 0;
      u.state.agentResponses.push({
        tools: [
          {
            name: 'propose_action',
            arguments: {
              title: '让周末配图更自然',
              reason: '减少装饰，保持原酒店实景。',
              action: {
                tool: 'revise_image',
                args: {
                  artifactId: proposedImage.id,
                  instruction: '减少装饰，突出自然庭院',
                  size: 'auto',
                },
              },
            },
          },
        ],
      });
      const origin = await f.database.agentArtifact.findUniqueOrThrow({
        where: { id: proposedImage.id },
      });
      await write(user, '/agent/tasks/' + origin.taskId + '/messages', {
        idempotencyKey: randomUUID(),
        message: '这张图还有提升空间吗',
        targetArtifactId: proposedImage.id,
      });
      const t = await settle(origin.taskId),
        p = t.proposals.find((v) => v.status === 'PENDING')!;
      expect(p.tool).toBe('revise_image');
      await write(
        user,
        '/agent/tasks/' + t.id + '/proposals/' + p.id,
        { revision: 1, direction: '长'.repeat(1201) },
        'patch',
        400,
      );
      const before = u.state.calls.length;
      await write(user, '/agent/tasks/' + t.id + '/proposals/' + p.id + '/approve', {
        revision: 1,
        idempotencyKey: randomUUID(),
      });
      const completed = await settle(t.id);
      expect(completed.runs[0]!.status, JSON.stringify(completed.runs)).toBe('SUCCEEDED');
      expect(completed.artifacts).toHaveLength(2);
      expect(u.state.calls.slice(before).map((c) => c.endpoint)).toEqual(['images/edits']);
    });
    it('提案数据库约束保护归属、单价、修订与最终决定，不允许跨任务或删除授权记录', async () => {
      const t = await suggest(),
        p = t.proposals[0]!;
      await expect(
        f.database.agentActionProposal.update({
          where: { id: p.id },
          data: { creditsPerImage: 0n },
        }),
      ).rejects.toThrow();
      await expect(
        f.database.agentActionProposal.update({
          where: { id: p.id },
          data: { taskId: randomUUID() },
        }),
      ).rejects.toThrow();
      await expect(
        f.database.agentActionProposal.update({ where: { id: p.id }, data: { revision: 2 } }),
      ).rejects.toThrow();
      await expect(
        f.database.agentActionProposal.update({
          where: { id: p.id },
          data: { status: 'APPROVED' },
        }),
      ).rejects.toThrow();
      await expect(
        f.database.agentActionProposal.delete({ where: { id: p.id } }),
      ).rejects.toThrow();
      await write(user, '/agent/tasks/' + t.id + '/proposals/' + p.id + '/reject', {
        revision: 1,
        idempotencyKey: randomUUID(),
      });
      await expect(
        f.database.agentActionProposal.update({
          where: { id: p.id },
          data: { status: 'PENDING', decisionKey: null },
        }),
      ).rejects.toThrow();
    });
    it('全局图片配置变化使未批准建议失效，批准不触发生图', async () => {
      const t = await suggest(),
        p = t.proposals[0]!;
      const before = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).length;
      await configureTestModels(f.database, { imageModelId: null });
      expect((await a.platform.detail(userId, t.id)).proposals[0]!.status).toBe('STALE');
      await write(
        user,
        '/agent/tasks/' + t.id + '/proposals/' + p.id + '/approve',
        { revision: p.revision, idempotencyKey: randomUUID() },
        'post',
        409,
      );
      expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(before);
      await configureTestModels(f.database, { imageModelId: imageId });
    });
    it('生成参数变更使待批准建议失效，已批准批次沿原参数完成', async () => {
      const settings = await f.database.platformSettings.findUniqueOrThrow({
        where: { id: 'default' },
      });
      const limits = generationLimitsSchema.parse(settings.generationLimits);
      const change = (small: boolean) =>
        f.database.platformSettings.update({
          where: { id: 'default' },
          data: {
            generationLimits: small
              ? { ...limits, imagePromptChars: 1, imageDescriptionChars: 1 }
              : limits,
            generationRevision: { increment: 1 },
          },
        });
      try {
        const pending = await suggest(),
          proposal = pending.proposals[0]!;
        await change(true);
        expect((await a.platform.detail(userId, pending.id)).proposals[0]!.status).toBe('STALE');
        await write(
          user,
          '/agent/tasks/' + pending.id + '/proposals/' + proposal.id + '/approve',
          { revision: proposal.revision, idempotencyKey: randomUUID() },
          'post',
          409,
        );
        await change(false);
        const next = await suggest(),
          approved = next.proposals[0]!;
        await write(user, '/agent/tasks/' + next.id + '/proposals/' + approved.id + '/approve', {
          revision: approved.revision,
          idempotencyKey: randomUUID(),
        });
        await change(true);
        const completed = await settle(next.id);
        expect(completed.runs[0]!.status, JSON.stringify(completed.runs)).toBe('SUCCEEDED');
        expect(completed.artifacts).toHaveLength(1);
      } finally {
        await change(false);
      }
    });
    it('酒店资料变化使提案失效；模型调价后批准或派发均不能沿用旧价格生成', async () => {
      const t = await suggest(),
        p = t.proposals[0]!;
      const memory = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
      await write(user, '/agent/memory', readyMemory(memory), 'patch', 200);
      expect((await a.platform.detail(userId, t.id)).proposals[0]!.status).toBe('STALE');
      await write(
        user,
        '/agent/tasks/' + t.id + '/proposals/' + p.id + '/approve',
        { revision: 1, idempotencyKey: randomUUID() },
        'post',
        409,
      );
      const priced = await suggest(),
        item = priced.proposals[0]!;
      const before = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).length;
      const price = await f.database.modelPriceVersion.findFirstOrThrow({
        where: { platformModelId: imageId },
        orderBy: { version: 'desc' },
      });
      await f.database.modelPriceVersion.create({
        data: {
          platformModelId: imageId,
          version: price.version + 1,
          effectiveAt: new Date(),
          creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '6.00' },
        },
      });
      await write(
        user,
        '/agent/tasks/' + priced.id + '/proposals/' + item.id + '/approve',
        { revision: 1, idempotencyKey: randomUUID() },
        'post',
        409,
      );
      expect((await a.platform.detail(userId, priced.id)).proposals[0]!.status).toBe('STALE');
      const approved = await suggest(),
        approval = approved.proposals[0]!;
      await write(user, '/agent/tasks/' + approved.id + '/proposals/' + approval.id + '/approve', {
        revision: 1,
        idempotencyKey: randomUUID(),
      });
      await f.database.modelPriceVersion.create({
        data: {
          platformModelId: imageId,
          version: price.version + 2,
          effectiveAt: new Date(),
          creditRates: price.creditRates!,
        },
      });
      await settle(approved.id);
      expect(task.artifacts).toHaveLength(0);
      expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(before);
    });
    it('提案批准后的图片失败可显式重试，保持已批准参数且不再次规划', async () => {
      const t = await suggest(),
        p = t.proposals[0]!;
      const approved = (
        await write(user, '/agent/tasks/' + t.id + '/proposals/' + p.id + '/approve', {
          revision: 1,
          idempotencyKey: randomUUID(),
        })
      ).body as AgentTaskView;
      await a.runner.process(approved.runs[0]!.id);
      u.state.status = 503;
      try {
        await a.platform.engine.dispatch((id) => a.platform.engine.execute(id));
      } finally {
        u.state.status = 200;
      }
      await a.runner.process(approved.runs[0]!.id);
      expect((await a.platform.detail(userId, t.id)).runs[0]!.status).toBe('FAILED');
      const before = u.state.calls.length;
      await write(user, '/agent/tasks/' + t.id + '/retry', {
        runId: approved.runs[0]!.id,
        idempotencyKey: randomUUID(),
      });
      const completed = await settle(t.id);
      expect(completed.runs[0]!.status, JSON.stringify(completed.runs)).toBe('SUCCEEDED');
      expect(completed.artifacts).toHaveLength(1);
      expect(u.state.calls.slice(before).map((c) => c.endpoint)).toEqual(['images/generations']);
    });
  });
  it('思考模型工具循环完整回传私有思考字段，查询和用户正文不泄露思考', async () => {
    const marker = 'private-reasoning-for-tool-turn';
    const before = u.state.calls.length;
    u.state.agentResponses.length = 0;
    u.state.agentResponses.push(
      {
        reasoningContent: marker,
        reasoning: 'private-gateway-reasoning',
        tools: [{ name: 'read_profile', arguments: {} }],
      },
      { reasoningContent: '', tools: [{ name: 'read_profile', arguments: {} }] },
      { reasoningContent: 'private-final-reasoning', content: '已读取酒店资料。' },
    );
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '读取酒店资料并简短确认',
      })
    ).body as AgentTaskView;
    const completed = await settle(t.id);
    expect(completed.runs[0]!.status).toBe('SUCCEEDED');
    const calls = u.state.calls.slice(before);
    expect(calls).toHaveLength(3);
    expect(calls[1]!.body!.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'assistant',
          reasoning_content: marker,
          reasoning: 'private-gateway-reasoning',
        }),
      ]),
    );
    expect(calls[2]!.body!.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'assistant', reasoning_content: '' }),
      ]),
    );
    for (const call of calls)
      for (const key of ['thinking', 'enable_thinking', 'reasoning_effort', 'thinking_budget'])
        expect(call.body).not.toHaveProperty(key);
    expect(JSON.stringify(completed)).not.toContain('private-');
    const step = completed.runs[0]!.steps.find((s) => s.name === 'planner')!;
    const view = await user.get('/api/v1/generations/' + step.requestId).expect(200);
    expect(JSON.stringify(view.body)).not.toContain('private-');
    await other.get('/api/v1/generations/' + step.requestId).expect(404);
    await a.runner.process(t.runs[0]!.id);
    expect(u.state.calls.length - before).toBe(3);
  });
  it('对话中清空资料会完成清除并暂停等待设置，不继续调用模型或恢复原有资料', async () => {
    const m = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    const before = u.state.calls.length;
    u.state.agentResponses.length = 0;
    u.state.agentResponses.push({
      tools: [
        {
          name: 'update_profile',
          arguments: {
            sourceQuote: '清空全部酒店资料',
            mode: 'clear',
            revision: m.profileRevision,
          },
        },
      ],
    });
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '请清空全部酒店资料',
      })
    ).body as AgentTaskView;
    await settle(t.id);
    expect(task.runs[0]!.status).toBe('WAITING_INPUT');
    expect(task.runs[0]!.steps.find((s) => s.name === 'update_profile')?.status).toBe('SUCCEEDED');
    expect(u.state.calls.length - before).toBe(1);
    const next = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    expect(next.readiness).toBe('DRAFT');
    expect(next.facts).toBe('');
    expect(next.legacyFacts).toBe('');
    await write(
      user,
      '/agent/tasks',
      { idempotencyKey: randomUUID(), message: '你好' },
      'post',
      409,
    );
  });
  it('完成任务后可提交反馈并在任务详情中恢复，其他用户不能越权', async () => {
    const completed = await f.database.agentTask.findFirstOrThrow({
      where: { userId, deletedAt: null, runs: { some: { status: 'SUCCEEDED' } } },
      orderBy: { updatedAt: 'desc' },
    });
    const first = await write(
      user,
      '/agent/tasks/' + completed.id + '/feedback',
      { rating: 'not_helpful', reason: 'INCOMPLETE', comment: '希望补充执行摘要' },
      'post',
      201,
    );
    expect(first.body.feedback).toMatchObject({
      rating: 'not_helpful',
      reason: 'INCOMPLETE',
      comment: '希望补充执行摘要',
    });
    const updated = await write(
      user,
      '/agent/tasks/' + completed.id + '/feedback',
      { rating: 'helpful', reason: null, comment: null },
      'post',
      201,
    );
    expect(updated.body.feedback).toMatchObject({ rating: 'helpful', reason: null, comment: null });
    expect((await user.get('/api/v1/agent/tasks/' + completed.id)).body.feedback.rating).toBe(
      'helpful',
    );
    const stats = await admin.get('/api/v1/admin/agent/feedback').expect(200);
    expect(stats.body.total).toBeGreaterThanOrEqual(1);
    expect(stats.body.ratings.helpful).toBeGreaterThanOrEqual(1);
    await write(
      other,
      '/agent/tasks/' + completed.id + '/feedback',
      { rating: 'helpful' },
      'post',
      404,
    );
  });
  it('历史对话支持服务端关键词搜索，任务详情回显参考图并在删除素材后降级占位', async () => {
    await write(
      user,
      '/agent/memory',
      readyMemory((await user.get('/api/v1/agent/memory')).body),
      'patch',
      200,
    );
    const sessionRow = await f.database.session.findFirstOrThrow({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const mat = await a.platform.engine.materials.upload(
      userId,
      sessionRow.id,
      Buffer.from(fixturePng, 'base64'),
    );
    u.state.agentResponses.length = 0;
    u.state.agentResponses.push(
      { content: '已查收参考图并完成温泉文案撰写。' },
      { content: '已完成亲子房型建议。' },
    );
    const withImage = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '搜索过滤与参考图·温泉套餐',
        materialIds: [mat.id],
      })
    ).body as AgentTaskView;
    await settle(withImage.id);
    const withoutImage = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '搜索过滤·亲子庭院房型',
        materialIds: [],
      })
    ).body as AgentTaskView;
    await settle(withoutImage.id);

    const matched = await user
      .get('/api/v1/agent/tasks')
      .query({ page: 1, search: '温泉套餐' })
      .expect(200);
    expect(matched.body.total).toBe(1);
    expect(matched.body.items).toHaveLength(1);
    expect(matched.body.items[0].id).toBe(withImage.id);

    const isolated = await other
      .get('/api/v1/agent/tasks')
      .query({ page: 1, search: '温泉套餐' })
      .expect(200);
    expect(isolated.body.total).toBe(0);
    expect(isolated.body.items).toHaveLength(0);

    const detailBefore = (await user.get('/api/v1/agent/tasks/' + withImage.id).expect(200))
      .body as AgentTaskView;
    expect(detailBefore.runs[0]!.attachments).toHaveLength(1);
    expect(detailBefore.runs[0]!.attachments![0]).toMatchObject({
      id: mat.id,
      available: true,
    });
    expect(detailBefore.runs[0]!.attachments![0]!.thumbnailUrl).toBeTruthy();

    await write(user, '/materials/' + mat.id, {}, 'delete', 200);
    const detailAfter = (await user.get('/api/v1/agent/tasks/' + withImage.id).expect(200))
      .body as AgentTaskView;
    expect(detailAfter.runs[0]!.attachments).toHaveLength(1);
    expect(detailAfter.runs[0]!.attachments![0]).toMatchObject({
      id: mat.id,
      available: false,
      thumbnailUrl: null,
    });
  });
});
