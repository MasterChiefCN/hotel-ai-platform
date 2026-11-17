import { configureTestModels } from '../support/global-models';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { readyMemory } from '../support/agent-memory';
import { fixturePng, testUpstream } from '../support/upstream';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { encryptSecret } from '../../packages/security/src';
import { defaultConfig } from '../../packages/agent/src/config';
import type { AgentTaskView, AgentMemoryView } from '../../packages/contracts/src/agent';
import { imageReferences } from '../../packages/agent/src/image-references';
import { taskHistory } from '../../packages/agent/src/history';
type Client = ReturnType<typeof request.agent>;
describe('助手Logo与完整对话上下文', () => {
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
  let logoId: string, sceneId: string;
  const memory = async () =>
    (await user.get('/api/v1/agent/memory').expect(200)).body as AgentMemoryView;
  async function upload(c = user) {
    const csrf = (await c.get('/api/v1/auth/csrf')).body.csrfToken;
    return (
      await c
        .post('/api/v1/materials')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .attach('file', Buffer.from(fixturePng, 'base64'), {
          filename: 'logo.png',
          contentType: 'image/png',
        })
        .expect(201)
    ).body.id as string;
  }
  async function image(message: string, useHotelLogo = true, tid?: string, artifactId?: string) {
    u.state.agentResponses.push(
      {
        tools: [
          {
            name: artifactId ? 'revise_image' : 'generate_image',
            arguments: artifactId
              ? { artifactId, instruction: message, useHotelLogo }
              : { description: message, useHotelLogo, materialIds: [sceneId] },
          },
        ],
      },
      { content: '图片已完成。' },
    );
    const t = (
      await write(user, tid ? '/agent/tasks/' + tid + '/messages' : '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message,
        ...(artifactId ? { targetArtifactId: artifactId } : {}),
      })
    ).body as AgentTaskView;
    await settle(t.id);
    expect(task.runs[0]!.status, JSON.stringify(task.runs)).toBe('SUCCEEDED');
    return task;
  }
  it('保存真实素材关联，不复制文件；API与数据库均拒绝他人的Logo，并保留版本检查', async () => {
    logoId = await upload();
    sceneId = await upload();
    const foreign = await upload(other),
      m = await memory();
    expect(m.logoMaterialId).toBeNull();
    await write(user, '/agent/memory', { ...m, logoMaterialId: foreign }, 'patch', 400);
    const before = await f.database.materialFile.count();
    const saved = (
      await write(
        user,
        '/agent/memory',
        {
          ...readyMemory(m, { name: '真实酒店资料' }),
          logoMaterialId: logoId,
          facts: '真实酒店资料',
          preferences: ['自然'],
          onboardingDismissed: true,
        },
        'patch',
        200,
      )
    ).body;
    expect(saved.logoMaterialId).toBe(logoId);
    expect(await f.database.materialFile.count()).toBe(before);
    await write(user, '/agent/memory', { ...m, logoMaterialId: sceneId }, 'patch', 409);
    await expect(
      f.database.agentMemory.update({ where: { userId }, data: { logoMaterialId: foreign } }),
    ).rejects.toThrow();
    expect((await other.get('/api/v1/agent/memory')).body.logoMaterialId).toBeNull();
  });
  it('Logo和场景有明确顺序，排队保护源文件，恢复不重复派发生图', async () => {
    u.state.agentResponses.push(
      {
        tools: [
          {
            name: 'generate_image',
            arguments: { description: '酒店宣传图', materialIds: [sceneId] },
          },
        ],
      },
      { content: '品牌图已完成' },
    );
    const t = (
      await write(user, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: '制作一张酒店宣传图',
      })
    ).body as AgentTaskView;
    await a.runner.process(t.runs[0]!.id);
    const step = await f.database.agentStep.findFirstOrThrow({
      where: { runId: t.runs[0]!.id, name: 'generate_image' },
    });
    expect(step.requestId).toBeTruthy();
    expect(
      (
        await f.database.requestMaterial.findMany({
          where: { requestId: step.requestId! },
          orderBy: { position: 'asc' },
        })
      ).map((r) => r.materialId),
    ).toEqual([sceneId, logoId]);
    await write(user, '/materials/' + logoId, {}, 'delete', 409);
    await settle(t.id);
    const call = u.state.calls.filter((c) => c.endpoint === 'images/edits').at(-1)!;
    expect(call.body!.prompt).toContain('第2张参考图是酒店真实 Logo');
    expect(call.body!.images).toHaveLength(2);
    const before = u.state.calls.length;
    await a.runner.process(t.runs[0]!.id);
    expect(u.state.calls).toHaveLength(before);
    const target = task.artifacts.find((v) => v.visual)!;
    const revised = await image('调整一下，让 Logo 更小', true, t.id, target.id);
    const next = revised.artifacts.find((v) => v.visual?.sequence === 2)!;
    expect(next.visual!.form.materialIds).toEqual([
      target.visual!.generation.assets[0]!.id,
      logoId,
    ]);
    expect(
      u.state.calls.filter((c) => c.endpoint === 'images/edits').at(-1)!.body!.prompt,
    ).toContain('第1张参考图是当前选中的基准图片');
  });
  it('后台auto/CDN、Base64和multipart配置控制Logo传输，图片费用仍按张结算', async () => {
    const providerModel = await f.database.providerModel.findFirstOrThrow({
      where: { upstreamId: 'agent-image-generation' },
    });
    const original = f.storage.forAsset.bind(f.storage);
    const spy = vi.spyOn(f.storage, 'forAsset').mockImplementation(async (asset) => {
      const store = await original(asset);
      return {
        publicDownloads: true,
        signedDownloadUrl: async (key: string) => 'https://cdn.example.test/' + key,
        get: store.get?.bind(store),
        put: store.put.bind(store),
        delete: store.delete.bind(store),
      };
    });
    try {
      for (const mode of ['auto', 'base64', 'multipart']) {
        await f.database.providerModel.update({
          where: { id: providerModel.id },
          data: { imageInput: mode },
        });
        const t = await image('制作一张品牌宣传图片');
        const view = t.artifacts[0]!.visual!.generation;
        expect(view.charged).toBe('5.00');
        const call = u.state.calls.filter((c) => c.endpoint === 'images/edits').at(-1)!;
        if (mode === 'multipart') {
          expect(call.body).not.toHaveProperty('images');
          expect(call.files).toHaveLength(2);
          expect(call.files![1]!.bytes).toEqual(Buffer.from(fixturePng, 'base64'));
        } else {
          const images = call.body!.images as { image_url: string }[];
          expect(images[1]!.image_url).toMatch(
            mode === 'auto' ? /^https:\/\/cdn.example.test\// : /^data:image\/png;base64,/,
          );
        }
      }
    } finally {
      spy.mockRestore();
      await f.database.providerModel.update({
        where: { id: providerModel.id },
        data: { imageInput: 'auto' },
      });
    }
  });
  it('用户不加Logo优先于工具参数；纯照片可关闭；超限绝不截掉参考图', async () => {
    await image('制作一张酒店宣传图片，不要加 Logo', true);
    const call = u.state.calls.filter((c) => c.endpoint.startsWith('images/')).at(-1)!;
    expect(call.body!.prompt).toContain('不得凭酒店名称或历史内容自行编造品牌标志');
    expect(call.body!.images).toHaveLength(1);
    await image('生成一张纯客房照片', false);
    expect(
      u.state.calls.filter((c) => c.endpoint.startsWith('images/')).at(-1)!.body!.images,
    ).toHaveLength(1);
    const providerModel = await f.database.providerModel.findFirstOrThrow({
      where: { upstreamId: 'agent-image-generation' },
    });
    await f.database.providerModel.update({
      where: { id: providerModel.id },
      data: { maxReferenceImages: 2 },
    });
    const before = u.state.calls.length;
    await expect(
      imageReferences(a.platform, userId, imageId, [sceneId, randomUUID()], logoId, true),
    ).rejects.toThrow('最多添加 2');
    expect(u.state.calls).toHaveLength(before);
    await f.database.providerModel.update({
      where: { id: providerModel.id },
      data: { maxReferenceImages: 9 },
    });
    expect(
      (await imageReferences(a.platform, userId, imageId, [logoId, sceneId], logoId, true))
        .materialIds,
    ).toEqual([sceneId, logoId]);
  });
  it('直接更换或清空Logo停止旧记忆后续步骤；删除素材不凭空造标志', async () => {
    const pending = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '制作酒店宣传图' })
    ).body as AgentTaskView;
    const m = await memory();
    await write(user, '/agent/memory', { ...m, logoMaterialId: sceneId }, 'patch', 200);
    const before = u.state.calls.length;
    await settle(pending.id);
    expect(task.runs[0]!.status).toBe('STOPPED');
    expect(u.state.calls).toHaveLength(before);
    await write(user, '/materials/' + sceneId, {}, 'delete', 200);
    await expect(imageReferences(a.platform, userId, imageId, [], sceneId, true)).rejects.toThrow(
      'Logo 已删除',
    );
    const saved = await memory();
    await write(user, '/agent/memory', { ...saved, saveMode: 'clear' }, 'patch', 200);
    expect((await memory()).logoMaterialId).toBeNull();
    expect((await f.database.material.findUniqueOrThrow({ where: { id: logoId } })).state).toBe(
      'READY',
    );
  });
  it('新批次携带同一任务最近六轮用户与助手回复，不带旧工具调用或其他对话', async () => {
    await write(user, '/agent/memory', readyMemory(await memory()), 'patch', 200);
    let tid = '';
    for (let n = 0; n <= 7; n++) {
      u.state.agentResponses.push({ content: '唯一助手回复-' + n });
      const t = (
        await write(user, tid ? '/agent/tasks/' + tid + '/messages' : '/agent/tasks', {
          idempotencyKey: randomUUID(),
          message: '唯一用户要求-' + n,
        })
      ).body as AgentTaskView;
      tid = t.id;
      await settle(tid);
      expect(task.runs[0]!.status).toBe('SUCCEEDED');
    }
    const messages = u.state.calls.at(-1)!.body!.messages as { role: string; content: string }[];
    for (let n = 1; n <= 6; n++)
      expect(messages).toContainEqual({ role: 'assistant', content: '唯一助手回复-' + n });
    expect(JSON.stringify(messages)).not.toContain('唯一助手回复-0');
    expect(messages.at(-1)).toEqual({ role: 'user', content: '唯一用户要求-7' });
    const run = await f.database.agentRun.findUniqueOrThrow({ where: { id: task.runs[0]!.id } });
    expect((await taskHistory(a.platform, run, await memory())).rounds).toHaveLength(6);
    u.state.agentResponses.push({ content: '新对话' });
    const next = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '新对话' })
    ).body as AgentTaskView;
    await settle(next.id);
    expect(JSON.stringify(u.state.calls.at(-1)!.body)).not.toContain('唯一助手回复');
  });
  it('清空资料后同一对话不从历史回复带回旧酒店事实，上下文总长度有上限', async () => {
    const m = await memory();
    await write(
      user,
      '/agent/memory',
      { ...readyMemory(m, { name: '待清空的酒店' }), logoMaterialId: null },
      'patch',
      200,
    );
    u.state.agentResponses.push({ content: '旧资料：待清空的酒店' + 'long reply '.repeat(600) });
    const t = (
      await write(user, '/agent/tasks', { idempotencyKey: randomUUID(), message: '查看资料' })
    ).body as AgentTaskView;
    await settle(t.id);
    const current = await memory();
    await write(user, '/agent/memory', { ...current, saveMode: 'clear' }, 'patch', 200);
    await write(
      user,
      '/agent/memory',
      readyMemory(await memory(), { name: '全新确认的酒店' }),
      'patch',
      200,
    );
    await write(user, '/agent/tasks/' + t.id + '/messages', {
      idempotencyKey: randomUUID(),
      message: '你好',
    });
    await settle(t.id);
    expect(JSON.stringify(u.state.calls.at(-1)!.body)).not.toContain('待清空的酒店');
    // Exercise the actual bounded history reader using persisted, long visible replies.
    for (let n = 0; n < 6; n++) {
      u.state.agentResponses.push({ content: 'long visible reply '.repeat(300) });
      await write(user, '/agent/tasks/' + t.id + '/messages', {
        idempotencyKey: randomUUID(),
        message: 'long requirement '.repeat(140),
      });
      await settle(t.id);
    }
    const r = await f.database.agentRun.findUniqueOrThrow({ where: { id: task.runs[0]!.id } });
    const h = await taskHistory(a.platform, r, await memory());
    expect(
      h.rounds.reduce((sum, round) => sum + round.user.length + round.assistant.length, 0),
    ).toBeLessThanOrEqual(18000);
    expect(h.rounds.some((r) => r.assistant.includes('历史回复已截短'))).toBe(true);
    expect(
      h.earlier.length,
      JSON.stringify({
        run: r.id,
        rounds: h.rounds.map((v) => ({
          status: v.status,
          user: v.user.length,
          assistant: v.assistant.length,
        })),
        runs: task.runs.map((v) => ({ id: v.id, status: v.status, error: v.errorCode })),
      }),
    ).toBeGreaterThan(0);
  });
});
