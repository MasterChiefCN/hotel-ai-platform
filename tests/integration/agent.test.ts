import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { readyMemory } from '../support/agent-memory';
import { testUpstream } from '../support/upstream';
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
    await write(admin, '/admin/agent/publish', {
      revision: 0,
      config: {
        ...defaultConfig,
        enabled: true,
        plannerModelId: modelId,
        copyModelId: modelId,
        imageModelId: imageId,
      },
    });
  });
  afterAll(async () => {
    await f?.close();
    await u?.close();
  });
  it('首次资料完成后可用；助手与运营资料隔离、版本检查和免费表单', async () => {
    await write(
      user,
      '/operations/profile',
      { facts: '运营常用资料：深圳商务酒店', revision: 0 },
      'patch',
      200,
    );
    const m = (await user.get('/api/v1/agent/memory').expect(200)).body as AgentMemoryView;
    expect(m.facts).toBe('');
    expect(m.profileRevision).toBe(0);
    expect(m.onboardingDismissed).toBe(false);
    const n = (
      await write(
        user,
        '/agent/memory',
        {
          ...readyMemory(m),
          facts: '杭州精品酒店，有庭院',
          preferences: ['自然可信'],
          onboardingDismissed: true,
        },
        'patch',
        200,
      )
    ).body;
    expect((await user.get('/api/v1/operations/profile')).body).toEqual({
      facts: '运营常用资料：深圳商务酒店',
      revision: 1,
    });
    expect(
      (await f.database.agentMemory.findUniqueOrThrow({ where: { userId } })).encryptedFacts,
    ).not.toContain('杭州');
    expect(u.state.calls).toHaveLength(0);
    await write(user, '/agent/memory', { ...m, onboardingDismissed: true }, 'patch', 409);
    expect((await other.get('/api/v1/agent/memory')).body.facts).toBe('');
    expect(n.revision).toBe(1);
    await user.get('/api/v1/admin/agent/settings').expect(403);
  });
  it('真实Pi执行工具循环，文案和配图复用现有作品与积分', async () => {
    u.state.agentResponses.push(
      { tools: [{ name: 'read_profile', arguments: {} }] },
      {
        tools: [
          {
            name: 'generate_copy',
            arguments: {
              scene: 'xiaohongshu',
              topic: '周末亲子陪伴',
              requirements: '不写价格',
              platform: '小红书',
            },
          },
        ],
      },
      {
        tools: [
          {
            name: 'generate_image',
            arguments: { description: '结合酒店资料制作周末亲子宣传图，不写价格', size: 'auto' },
          },
        ],
      },
      { content: '文案和配图已完成。' },
    );
    const body = {
      idempotencyKey: randomUUID(),
      message: '制作一篇小红书文案和一张周末亲子宣传图，不写价格',
      materialIds: [],
    };
    task = (await write(user, '/agent/tasks', body)).body;
    await settle(task.id);
    expect(task.runs[0]!.status, JSON.stringify(task.runs)).toBe('SUCCEEDED');
    expect(task.artifacts, JSON.stringify(task.runs)).toHaveLength(2);
    expect(task.artifacts.some((v) => v.operation)).toBe(true);
    expect(task.artifacts.some((v) => v.visual)).toBe(true);
    expect(task.artifacts.every((v) => v.runId === task.runs[0]!.id)).toBe(true);
    expect(task.messages.every((m) => m.runId === task.runs[0]!.id)).toBe(true);
    const imagePrompt = u.state.calls.find((c) => c.endpoint === 'images/generations')!.body!
      .prompt;
    expect(imagePrompt).toContain('杭州精品酒店');
    expect(imagePrompt).toContain('有庭院');
    expect(imagePrompt).toContain('自然可信');
    expect(imagePrompt).not.toContain('深圳商务酒店');
    const copyCall = u.state.calls.find(
      (c) => c.endpoint === 'chat/completions' && !c.body?.tools,
    )!;
    expect(JSON.stringify(copyCall.body)).toContain('杭州精品酒店');
    expect(JSON.stringify(copyCall.body)).toContain('有庭院');
    expect(JSON.stringify(copyCall.body)).toContain('自然可信');
    expect(JSON.stringify(copyCall.body)).not.toContain('深圳商务酒店');
    const before = u.state.calls.length;
    await write(user, '/agent/tasks', body);
    await a.runner.tick();
    expect(u.state.calls).toHaveLength(before);
    expect(await f.database.creditLedger.count({ where: { userId, kind: 'SETTLE' } })).toBe(6);
    await other.get('/api/v1/agent/tasks/' + task.id).expect(404);
  });
  it('独立运营及图片首版/调整请求不携带助手资料或偏好', async () => {
    const memory = (await user.get('/api/v1/agent/memory')).body as AgentMemoryView;
    const templates = (await user.get('/api/v1/operations/templates')).body.templates;
    const t = templates.find((v: { scene: string }) => v.scene === 'free');
    const operationForm = {
      templateVersionId: t.versionId,
      modelId,
      facts: '运营本次显式资料：珠海会展中心',
      style: t.defaultStyle,
      length: '标准',
      platform: '通用',
      duration: '30秒',
      values: { topic: '独立运营文案' },
      materialIds: [],
    };
    const assertIsolated = (body: unknown) => {
      const prompt = JSON.stringify(body);
      expect(prompt).not.toContain(memory.facts);
      for (const preference of memory.preferences) expect(prompt).not.toContain(preference);
    };
    const op = (
      await write(user, '/operations/creations', {
        idempotencyKey: randomUUID(),
        action: 'generate',
        instruction: '',
        form: operationForm,
      })
    ).body;
    await write(user, '/generations/' + op.generation.id + '/stream', {}, 'post', 200);
    assertIsolated(u.state.calls.at(-1)!.body);
    expect(JSON.stringify(u.state.calls.at(-1)!.body)).toContain(operationForm.facts);
    const refined = (
      await write(user, '/operations/creations/' + op.creationId + '/revisions', {
        idempotencyKey: randomUUID(),
        action: 'refine',
        parentId: op.revisionId,
        instruction: '更简洁',
        form: operationForm,
      })
    ).body;
    await write(user, '/generations/' + refined.generation.id + '/stream', {}, 'post', 200);
    assertIsolated(u.state.calls.at(-1)!.body);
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
    expect(JSON.stringify(u.state.calls.at(-1)!.body)).not.toContain('深圳商务酒店');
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
  it('修改运营常用资料不会改变助手快照或中止排队任务', async () => {
    const memory = (await user.get('/api/v1/agent/memory')).body;
    const pending = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '查看我的资料' })
    ).body as AgentTaskView;
    const profile = (await user.get('/api/v1/operations/profile')).body;
    await write(
      user,
      '/operations/profile',
      { facts: '运营更新：北京会议酒店', revision: profile.revision },
      'patch',
      200,
    );
    expect((await user.get('/api/v1/agent/memory')).body).toEqual(memory);
    await a.runner.process(pending.runs[0]!.id);
    const run = await f.database.agentRun.findUniqueOrThrow({ where: { id: pending.runs[0]!.id } });
    expect(run.status).toBe('SUCCEEDED');
    expect(run.stopRequested).toBe(false);
    const plannerBody = u.state.calls.at(-1)!.body as {
      messages: { role: string; content: string }[];
    };
    expect(plannerBody.messages[0]!.content).toContain(JSON.stringify(memory.facts).slice(1, -1));
    expect(JSON.stringify(u.state.calls.at(-1)!.body)).not.toContain('北京会议酒店');
  });
  it('仅改文案不产生图片调用；定向版本追加', async () => {
    const target = task.artifacts.find((v) => v.operation)!;
    const calls = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).length;
    u.state.agentResponses.push(
      {
        tools: [
          {
            name: 'revise_copy',
            arguments: { artifactId: target.id, instruction: '语言更自然，图片保持原样' },
          },
        ],
      },
      { content: '已更新文案，图片保持原样。' },
    );
    await write(user, '/agent/tasks/' + task.id + '/messages', {
      idempotencyKey: randomUUID(),
      message: '只把文案改得更自然，图片保持原样',
      targetArtifactId: target.id,
    });
    await settle(task.id);
    expect(task.runs[0]!.status, JSON.stringify(task.runs)).toBe('SUCCEEDED');
    expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(calls);
    expect(task.artifacts.find((v) => v.operation?.sequence === 2)).toBeTruthy();
    const revised = task.artifacts.find((v) => v.operation?.sequence === 2)!;
    expect(revised.runId).toBe(task.runs[0]!.id);
    expect(
      task.messages
        .filter((m) => m.runId === revised.runId)
        .some((m) => m.role === 'user' && m.content.includes('更自然')),
    ).toBe(true);
    expect(task.artifacts.filter((v) => v.visual).every((v) => v.runId !== revised.runId)).toBe(
      true,
    );
    const planning = u.state.calls
      .filter((c) => Array.isArray((c.body as { tools?: unknown })?.tools))
      .at(-1)!;
    expect(JSON.stringify(planning.body)).toContain('一张周末亲子宣传图，不写价格');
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
    expect(await f.database.agentArtifact.count()).toBe(3);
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
});
