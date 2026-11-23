import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream, fixturePng } from '../support/upstream';
import { configureTestModels } from '../support/global-models';
import { readyMemory } from '../support/agent-memory';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { encryptSecret } from '../../packages/security/src';
import { defaultConfig } from '../../packages/agent/src/config';
import { exportSkillMarkdown } from '../../packages/agent/src/skill-markdown';
import { skillSchema, type SkillDefinition } from '../../packages/contracts/src/agent-capabilities';
const fixtureSkill = skillSchema.parse({
  code: 'hotel-promotion',
  name: '测试推广方法',
  description: '测试管理员上传的方法',
  instructions: '核实事实后交付文案。',
  tools: ['read_profile', 'find_materials', 'generate_image', 'revise_image', 'propose_action'],
});
import { OtaRenderer } from '../../packages/ota/src/renderer';
import type { AgentTaskView } from '../../packages/contracts/src/agent';
import type { SkillView } from '../../packages/contracts/src/agent-capabilities';

describe('Agent阶段一、二：技能选择、计划、素材与OTA', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    u: Awaited<ReturnType<typeof testUpstream>>,
    a: AgentService;
  let admin: ReturnType<typeof request.agent>,
    user: ReturnType<typeof request.agent>,
    other: ReturnType<typeof request.agent>;
  let userId: string, sessionId: string, materialId: string, lastTask: AgentTaskView;
  async function write(
    client: typeof user,
    path: string,
    body: object = {},
    method = 'post',
    status = 201,
  ) {
    if (path.startsWith('/admin/agent/skills') && 'config' in body) {
      const input = body as { revision: number; config: SkillDefinition };
      body = {
        revision: input.revision,
        fileName: input.config.code + '.md',
        markdown: exportSkillMarkdown(input.config),
      };
    } else if (path === '/admin/agent/skills/preview' && 'code' in body) {
      const config = body as SkillDefinition;
      body = { fileName: config.code + '.md', markdown: exportSkillMarkdown(config) };
    }
    const token = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
    const call =
      method === 'patch'
        ? client.patch('/api/v1' + path)
        : method === 'delete'
          ? client.delete('/api/v1' + path)
          : client.post('/api/v1' + path);
    return call
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', token)
      .send(body)
      .expect(status);
  }
  async function setSkillStatus(
    id: string,
    revision: number,
    enabled: boolean,
    autoSelectable?: boolean,
  ) {
    await write(
      admin,
      '/admin/agent/skills/' + id + '/status',
      { revision, enabled, autoSelectable },
      'patch',
      200,
    );
  }
  const storedSkill = (id: string) => f.database.agentSkill.findUniqueOrThrow({ where: { id } });
  async function submit(
    message: string,
    materialIds: string[] = [],
    taskId?: string,
    skillIds: string[] = [],
  ) {
    const result = await write(
      user,
      taskId ? '/agent/tasks/' + taskId + '/messages' : '/agent/tasks',
      { idempotencyKey: randomUUID(), message, materialIds, skillIds, webSearch: false },
    );
    return result.body as AgentTaskView;
  }
  async function settle(id: string) {
    for (let i = 0; i < 20; i++) {
      await a.runner.tick();
      await a.platform.engine.dispatch((id) => a.platform.engine.execute(id));
      await new OtaRenderer(a.platform.ota).tick((id) =>
        new OtaRenderer(a.platform.ota).process(id),
      );
      lastTask = await a.platform.detail(userId, id);
      if (!['QUEUED', 'RUNNING', 'WAITING_TOOL'].includes(lastTask.runs[0]!.status)) break;
    }
    return lastTask;
  }
  beforeAll(async () => {
    u = await testUpstream();
    f = await testApplication({ transport: u.transport });
    a = f.app.get(AgentService);
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'cap_admin', password: fixturePassword });
    userId = (
      await write(user, '/auth/register', { username: 'cap_user', password: fixturePassword })
    ).body.user.id;
    await write(other, '/auth/register', { username: 'cap_other', password: fixturePassword });
    sessionId = (await f.database.session.findFirstOrThrow({ where: { userId } })).id;
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'capabilities',
        name: '能力测试',
        enabled: true,
        periodCredits: '100.00',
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
      reason: '测试收款',
    });
    const providerId = randomUUID();
    await f.database.provider.create({
      data: {
        id: providerId,
        name: '能力测试上游',
        baseUrl: 'https://api.example.com/v1',
        enabled: true,
        encryptedApiKey: encryptSecret(
          u.state.key,
          '1'.repeat(64),
          'provider:' + providerId + ':api-key:v1',
        ),
      },
    });
    const pm = await f.database.providerModel.create({
      data: {
        providerId,
        upstreamId: 'cap-text',
        protocol: 'chat_completions',
        capabilities: ['text'],
        enabled: true,
        imageInput: 'auto',
        maxReferenceImages: 9,
      },
    });
    await f.database.platformModel.create({
      data: {
        slug: 'cap-text',
        name: '测试文本',
        kind: 'text',
        enabled: true,
        routes: { create: { providerModelId: pm.id, enabled: true } },
        prices: {
          create: {
            version: 1,
            effectiveAt: new Date(Date.now() - 1000),
            creditRates: {
              schemaVersion: 1,
              kind: 'text',
              inputPerMillion: '1000',
              cachedInputPerMillion: '1000',
              outputPerMillion: '1000',
            },
          },
        },
      },
    });
    const imageProvider = await f.database.providerModel.create({
      data: {
        providerId,
        upstreamId: 'cap-image',
        protocol: 'images_generations',
        capabilities: ['image-generation'],
        enabled: true,
        maxReferenceImages: 9,
      },
    });
    await f.database.platformModel.create({
      data: {
        slug: 'cap-image',
        name: '测试图片',
        kind: 'image-generation',
        enabled: true,
        routes: { create: { providerModelId: imageProvider.id, enabled: true } },
        prices: {
          create: {
            version: 1,
            effectiveAt: new Date(Date.now() - 1000),
            creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '5.00' },
          },
        },
      },
    });
    await configureTestModels(f.database);
    await write(admin, '/admin/agent/publish', {
      revision: 0,
      config: { ...defaultConfig, enabled: true },
    });
    const memory = (await user.get('/api/v1/agent/memory')).body;
    await write(user, '/agent/memory', readyMemory(memory), 'patch', 200);
    materialId = (
      await a.platform.engine.materials.upload(userId, sessionId, Buffer.from(fixturePng, 'base64'))
    ).id;
  });
  afterAll(async () => {
    await f?.close();
    await u?.close();
  });

  it('管理员只保存当前内容，替换时清理旧批次并保留已交付消息', async () => {
    expect(await f.database.agentSkill.count()).toBe(0);
    await user.get('/api/v1/admin/agent/skills').expect(403);
    await write(admin, '/admin/agent/skills', { invalid: true }, 'post', 400);
    const config = {
      ...fixtureSkill,
      code: 'custom-hotel',
      name: '自定义业务',
      tools: ['find_materials'],
    };
    const { id, revision } = (await write(admin, '/admin/agent/skills', { revision: 0, config }))
      .body;
    const row = (await admin.get('/api/v1/admin/agent/skills')).body.items[0] as SkillView;
    expect(row).toMatchObject({ enabled: false, config: { name: config.name } });
    expect(row).not.toHaveProperty('versions');
    expect((await user.get('/api/v1/agent/skills')).body.items).toEqual([]);
    await write(admin, '/admin/agent/skills/' + id + '/publish', { revision, config }, 'post', 404);
    await setSkillStatus(id, revision, true);

    const old = await storedSkill(id);
    const edit = { revision: old.revision, config: { ...config, instructions: '当前工作方法。' } };
    await write(admin, '/admin/agent/skills/' + id, { ...edit, revision }, 'patch', 409);
    await write(admin, '/admin/agent/skills/preview', { ...config, tools: ['shell'] }, 'post', 400);
    await write(
      admin,
      '/admin/agent/skills/preview',
      { ...config, tools: ['constructor'] },
      'post',
      400,
    );
    await expect(
      f.database.agentSkill.update({
        where: { id },
        data: { config: edit.config, revision: { increment: 1 } },
      }),
    ).rejects.toThrow('content identity');

    const first = await submit('为我的酒店写推广文案', [], undefined, [id]);
    u.state.agentResponses = [
      { tools: [{ name: 'load_skill', arguments: { versionId: old.contentId } }] },
      { content: '本次已交付原先的工作方法。' },
    ];
    const done = await settle(first.id);
    expect(done.runs[0]!.status).toBe('SUCCEEDED');
    const runId = done.runs[0]!.id;
    const loaded = await f.database.agentRunSkill.findFirstOrThrow({ where: { runId } });
    expect(loaded.skillVersionId).toBe(old.contentId);
    await expect(f.database.agentRunSkill.delete({ where: { id: loaded.id } })).rejects.toThrow();
    const queued = await submit('请再写一条', [], first.id, [id]);
    const queuedId = queued.runs[0]!.id;
    await f.database.agentRun.update({ where: { id: queuedId }, data: { status: 'RUNNING' } });
    await write(admin, '/admin/agent/skills/' + id, edit, 'patch', 409);
    expect((await storedSkill(id)).contentId).toBe(old.contentId);
    await f.database.agentRun.update({ where: { id: queuedId }, data: { status: 'QUEUED' } });
    await write(admin, '/admin/agent/skills/' + id, edit, 'patch', 200);
    const current = await storedSkill(id);
    expect(current.enabled).toBe(true);
    expect(current.contentId).not.toBe(old.contentId);
    expect(current.config).toMatchObject({
      instructions: expect.stringContaining('当前工作方法。'),
    });
    expect(
      (await admin.get('/api/v1/admin/agent/skills/' + id + '/export')).body.markdown,
    ).toContain('当前工作方法。');
    expect(await f.database.agentRun.findUniqueOrThrow({ where: { id: queuedId } })).toMatchObject({
      status: 'STOPPED',
      errorCode: 'SKILL_CHANGED',
      skillCatalog: [],
    });
    expect(await f.database.agentRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
      status: 'SUCCEEDED',
      skillContextPurged: true,
      encryptedContext: null,
    });
    expect(await f.database.agentRunSkill.count({ where: { runId } })).toBe(0);
    expect(await f.database.agentStep.count({ where: { runId, name: 'load_skill' } })).toBe(0);
    expect((await a.platform.detail(userId, first.id)).messages).toEqual(
      expect.arrayContaining([expect.objectContaining({ content: '本次已交付原先的工作方法。' })]),
    );

    const fresh = await submit('再写一条酒店文案', [], first.id, [id]);
    u.state.agentResponses = [
      { tools: [{ name: 'load_skill', arguments: { versionId: current.contentId } }] },
      { content: '已按当前技能提供新文案。' },
    ];
    const next = (await settle(fresh.id)).runs[0]!;
    expect(next.status).toBe('SUCCEEDED');
    expect(next.skills?.[0]?.loaded).toBe(true);
    await setSkillStatus(id, current.revision, false);
    const run = await f.database.agentRun.findUniqueOrThrow({ where: { id: next.id } });
    await expect(f.database.$transaction((tx) => a.platform.skills.guard(tx, run))).rejects.toThrow(
      '停用',
    );
  });

  it('无内置导入，用户选择持久化且隔离，未选技能不能加载', async () => {
    await write(admin, '/admin/agent/skills/import-builtins', {}, 'post', 404);
    const created = (
      await write(admin, '/admin/agent/skills', { revision: 0, config: fixtureSkill })
    ).body;
    await setSkillStatus(created.id, created.revision, true);
    const available = (await user.get('/api/v1/agent/skills')).body;
    expect(available.selectedIds).toEqual([]);
    expect(available.items[0].userEnabled).toBe(false);
    await write(
      user,
      '/agent/skills/' + created.id + '/preference',
      { revision: 0, enabled: true },
      'patch',
      200,
    );
    expect((await user.get('/api/v1/agent/skills')).body.selectedIds).toEqual([created.id]);
    expect((await other.get('/api/v1/agent/skills')).body.selectedIds).toEqual([]);
    await write(
      user,
      '/agent/skills/' + created.id + '/preference',
      { revision: 0, enabled: false },
      'patch',
      409,
    );
    const task = await submit('普通问题');
    u.state.agentResponses = [
      {
        tools: [
          {
            name: 'load_skill',
            arguments: {
              versionId: (
                await f.database.agentSkill.findUniqueOrThrow({ where: { id: created.id } })
              ).contentId,
            },
          },
        ],
      },
    ];
    const done = await settle(task.id);
    expect(done.runs[0]!.status).toBe('PARTIAL');
  });

  it('普通Markdown导入、当前内容导出、同标识更新提示与权限校验', async () => {
    const document = {
      fileName: '自定义方法.md',
      markdown: '# 纯文案方法\n\n核对事实，直接交付。',
    };
    const preview = (await write(admin, '/admin/agent/skills/import-preview', document)).body;
    expect(preview.missingFields).toEqual(['code', 'description']);
    await write(user, '/admin/agent/skills/import-preview', document, 'post', 403);
    await write(admin, '/admin/agent/skills', { revision: 0, ...document }, 'post', 400);
    const body = { ...document, metadata: { code: 'plain-copy', description: '普通文件测试' } };
    const created = (await write(admin, '/admin/agent/skills', { revision: 0, ...body })).body;
    await setSkillStatus(created.id, created.revision, true);
    const repeated = (await write(admin, '/admin/agent/skills/import-preview', body)).body;
    expect(repeated.existingSkillId).toBe(created.id);
    await write(admin, '/admin/agent/skills', { revision: 0, ...body }, 'post', 409);
    const exported = (await admin.get('/api/v1/admin/agent/skills/' + created.id + '/export')).body;
    expect(exported.markdown).toContain('code: plain-copy');
    expect(
      (await write(admin, '/admin/agent/skills/import-preview', exported)).body.config.instructions,
    ).toBe(document.markdown);
    await user.get('/api/v1/admin/agent/skills/' + created.id + '/export').expect(403);
    await admin
      .get('/api/v1/admin/agent/skills/' + created.id + '/export?versionId=' + randomUUID())
      .expect(400);
    await write(
      user,
      '/agent/skills/' + created.id + '/preference',
      { enabled: true, revision: 0, userId: randomUUID() },
      'patch',
      400,
    );
    await write(
      user,
      '/agent/skills/' + created.id + '/preference',
      { enabled: true, revision: 0 },
      'patch',
      200,
    );
    const third = (
      await write(admin, '/admin/agent/skills', {
        revision: 0,
        config: { ...fixtureSkill, code: 'third-copy' },
      })
    ).body;
    await setSkillStatus(third.id, third.revision, true);
    await write(
      user,
      '/agent/skills/' + third.id + '/preference',
      { enabled: true, revision: 0 },
      'patch',
      409,
    );
    expect((await user.get('/api/v1/agent/skills?search=plain-copy')).body.items).toHaveLength(1);
    const key = randomUUID();
    const input = { message: '仅写一句推广文案', idempotencyKey: key, skillIds: [created.id] };
    const task = (await write(user, '/agent/tasks', input)).body as AgentTaskView;
    expect((await write(user, '/agent/tasks', input)).body.runs).toHaveLength(1);
    await write(user, '/agent/tasks', { ...input, skillIds: [] }, 'post', 409);
    u.state.agentResponses = [
      {
        tools: [
          {
            name: 'load_skill',
            arguments: {
              versionId: (
                await f.database.agentSkill.findUniqueOrThrow({ where: { id: created.id } })
              ).contentId,
            },
          },
        ],
      },
      { tools: [{ name: 'read_profile', arguments: {} }] },
      { content: '庭院小憩。' },
    ];
    const done = await settle(task.id);
    expect(done.runs[0]!.status).toBe('SUCCEEDED');
    expect(done.runs[0]!.skills?.[0]?.loaded).toBe(true);
    const run = await f.database.agentRun.findUniqueOrThrow({ where: { id: task.runs[0]!.id } });
    await expect(
      f.database.agentRun.update({ where: { id: run.id }, data: { skillSelectionVersion: 1 } }),
    ).rejects.toThrow();
    await expect(
      f.database.userAgentSkill.update({
        where: { userId_skillId: { userId, skillId: created.id } },
        data: { enabled: false },
      }),
    ).rejects.toThrow();
    await write(
      user,
      '/agent/skills/' + created.id + '/preference',
      { enabled: false, revision: 1 },
      'patch',
      200,
    );
    const original = await f.database.agentSkill.findUniqueOrThrow({
      where: { contentId: (run.skillCatalog as { versionId: string }[])[0]!.versionId },
    });
    expect(original.config).toEqual(
      expect.objectContaining({ schemaVersion: 2, sourceMarkdown: document.markdown }),
    );
  });

  it('停用技能使待批准建议失效，已批准批次继承技能且不能绕过停用', async () => {
    let skill = (await admin.get('/api/v1/admin/agent/skills')).body.items.find(
      (s: SkillView) => s.code === 'hotel-promotion',
    ) as SkillView;
    async function propose() {
      const task = await submit('帮我准备一个周末推广方案', [], undefined, [skill.id]);
      u.state.agentResponses = [
        {
          tools: [
            {
              name: 'load_skill',
              arguments: { versionId: (await storedSkill(skill.id)).contentId },
            },
          ],
        },
        {
          content: '已整理方案，建议配一张宣传图。',
          tools: [
            {
              name: 'propose_action',
              arguments: {
                title: '周末庭院宣传图',
                reason: '展示真实庭院卖点',
                action: {
                  tool: 'generate_image',
                  args: { description: '自然庭院宣传图', size: 'auto' },
                },
              },
            },
          ],
        },
      ];
      return settle(task.id);
    }
    let done = await propose();
    expect(done.runs[0]!.status, JSON.stringify(done.runs)).toBe('WAITING_APPROVAL');
    await write(
      admin,
      '/admin/agent/skills/' + skill.id + '/status',
      { revision: skill.revision, enabled: false },
      'patch',
      200,
    );
    const proposal = done.proposals[0]!;
    await write(
      user,
      `/agent/tasks/${done.id}/proposals/${proposal.id}/approve`,
      { revision: proposal.revision, idempotencyKey: randomUUID() },
      'post',
      409,
    );
    skill = (await admin.get('/api/v1/admin/agent/skills')).body.items.find(
      (s: SkillView) => s.id === skill.id,
    );
    await write(
      admin,
      '/admin/agent/skills/' + skill.id + '/status',
      { revision: skill.revision, enabled: true },
      'patch',
      200,
    );
    skill = (await admin.get('/api/v1/admin/agent/skills')).body.items.find(
      (s: SkillView) => s.id === skill.id,
    );
    done = await propose();
    const next = done.proposals[0]!;
    const approved = (
      await write(user, `/agent/tasks/${done.id}/proposals/${next.id}/approve`, {
        revision: next.revision,
        idempotencyKey: randomUUID(),
      })
    ).body as AgentTaskView;
    expect(
      (await f.database.agentRunSkill.findFirstOrThrow({ where: { runId: approved.runs[0]!.id } }))
        .skillVersionId,
    ).toBe((await storedSkill(skill.id)).contentId);
    await write(
      admin,
      '/admin/agent/skills/' + skill.id + '/status',
      { revision: skill.revision, enabled: false },
      'patch',
      200,
    );
    const before = u.state.calls.length;
    expect((await settle(done.id)).runs[0]!.status).toBe('PARTIAL');
    expect(u.state.calls.length).toBe(before);

    await setSkillStatus(skill.id, (await storedSkill(skill.id)).revision, true);
    const pending = await propose();
    expect(pending.runs[0]!.status).toBe('WAITING_APPROVAL');
    await write(
      admin,
      '/admin/agent/skills/' + skill.id,
      {
        revision: (await storedSkill(skill.id)).revision,
        config: { ...skill.config, instructions: '使用店方确认过的卖点。' },
      },
      'patch',
      200,
    );
    expect(
      await f.database.agentActionProposal.findUniqueOrThrow({
        where: { id: pending.proposals[0]!.id },
      }),
    ).toMatchObject({ status: 'STALE', approvedRunId: null });
    expect(
      await f.database.agentRun.findUniqueOrThrow({ where: { id: pending.runs[0]!.id } }),
    ).toMatchObject({ status: 'STOPPED', errorCode: 'SKILL_CHANGED' });
  });

  it('计划与完整正文同批交付，状态由凭据决定且不会追加付费规划', async () => {
    const task = await submit('写一条朋友圈，正文要简短，不需要图片');
    const before = u.state.calls.length;
    u.state.agentResponses = [
      {
        tools: [
          {
            name: 'update_task_plan',
            arguments: {
              revision: 0,
              goal: '交付朋友圈文案',
              constraints: ['不生成图片'],
              items: [
                {
                  id: 'copy',
                  kind: 'text',
                  title: '朋友圈',
                  criterion: '交付简短完整正文',
                  status: 'TODO',
                },
              ],
            },
          },
          {
            name: 'finish_run',
            arguments: {
              outcome: 'complete',
              response: '庭院小憩，让周末慢下来。',
              completedItemIds: ['copy'],
            },
          },
        ],
      },
    ];
    const done = await settle(task.id);
    expect(done.runs[0]!.status, JSON.stringify(done.runs)).toBe('SUCCEEDED');
    expect(done.plan?.items[0]?.status).toBe('DONE');
    expect(done.messages.some((m) => m.content === '庭院小憩，让周末慢下来。')).toBe(true);
    expect(u.state.calls.length - before).toBe(1);
    const metadata = (await admin.get('/api/v1/admin/agent/runs')).body[0];
    expect(metadata.completedCount).toBe(1);
    expect(metadata.deliveryCount).toBe(1);
    expect(JSON.stringify(metadata)).not.toContain('庭院小憩');
    expect((await other.get('/api/v1/agent/tasks/' + task.id)).status).toBe(404);
  });

  it('拒绝伪造完成凭据，并用结构化结果处理补问', async () => {
    let task = await submit('做一张海报');
    u.state.agentResponses = [
      {
        tools: [
          {
            name: 'update_task_plan',
            arguments: {
              revision: 0,
              goal: '海报',
              items: [
                {
                  id: 'image',
                  kind: 'image',
                  title: '海报',
                  criterion: '真实图片成果',
                  status: 'DONE',
                  evidenceStepIds: [randomUUID()],
                },
              ],
            },
          },
        ],
      },
    ];
    expect((await settle(task.id)).runs[0]!.status).toBe('PARTIAL');
    task = await submit('准备活动推广');
    u.state.agentResponses = [
      {
        tools: [
          {
            name: 'finish_run',
            arguments: { outcome: 'needs_input', response: '请补充活动日期与实际优惠条件。' },
          },
        ],
      },
    ];
    expect((await settle(task.id)).runs[0]!.status).toBe('WAITING_INPUT');
    task = await submit('给一句带问号的标题');
    u.state.agentResponses = [{ content: '周末，来庭院坐坐？' }];
    expect((await settle(task.id)).runs[0]!.status).toBe('SUCCEEDED');
  });

  it('经验接口、数据表和工具已经移除', async () => {
    await user.get('/api/v1/agent/experiences').expect(404);
    await write(user, '/agent/experiences', {}, 'post', 404);
    const tables = await f.database.$queryRaw<
      { name: string | null }[]
    >`SELECT to_regclass('"AgentExperience"')::text AS name`;
    expect(tables[0]!.name).toBeNull();
  });

  it('差评分析复用OTA版本和原请求；跨模块关联不能越权', async () => {
    u.state.agentResponses = [
      {
        tools: [
          {
            name: 'analyze_ota',
            arguments: {
              scene: 'review',
              platform: 'ctrip',
              context: '请基于实际截图分析，背景尚未核实。',
              materialIds: [materialId],
            },
          },
        ],
      },
      { content: '已完成差评分析，请核对回复和证据清单。' },
    ];
    const task = await submit('分析这张差评截图并准备公开回复', [materialId]);
    const done = await settle(task.id);
    expect(done.runs[0]!.status, JSON.stringify(done.runs)).toBe('SUCCEEDED');
    expect(done.otaResults).toHaveLength(1);
    const link = await f.database.agentOtaLink.findFirstOrThrow({ where: { taskId: task.id } });
    const step = await f.database.agentStep.findUniqueOrThrow({ where: { id: link.id } });
    const revision = await f.database.otaRevision.findUniqueOrThrow({
      where: { id: link.revisionId },
    });
    expect(step.requestId).toBe(revision.requestId);
    expect((await a.platform.ota.revision(userId, revision.id)).output?.publicReply).toContain(
      '感谢',
    );
    await expect(
      f.database.agentOtaLink.update({
        where: { id: link.id },
        data: { revisionId: randomUUID() },
      }),
    ).rejects.toThrow();
  });

  it('详情优化和免费排版沿原成果完成，不调用图片模型', async () => {
    const listing = {
      style: 'business',
      title: '庭院酒店',
      description: '安静庭院与城市停留。',
      heroId: materialId,
      galleryIds: [],
      sections: [],
    };
    const task = await submit('优化酒店详情页，完成后排版成长图', [materialId]);
    u.state.agentResponses = [
      {
        tools: [
          {
            name: 'analyze_ota',
            arguments: { scene: 'listing', platform: 'ctrip', listing, materialIds: [materialId] },
          },
        ],
      },
    ];
    // First process creates the original OTA request; the next one observes it without resubmitting.
    await a.runner.tick();
    const link = await f.database.agentOtaLink.findFirstOrThrow({ where: { taskId: task.id } });
    u.state.agentResponses = [
      {
        tools: [{ name: 'render_ota', arguments: { revisionId: link.revisionId, format: 'jpg' } }],
      },
      { content: '详情页长图已完成，可继续编辑或下载。' },
    ];
    const done = await settle(task.id);
    expect(done.runs[0]!.status, JSON.stringify(done.runs)).toBe('SUCCEEDED');
    expect(done.otaResults?.find((r) => r.renderId)?.materialId).toBeTruthy();
    const steps = await f.database.agentStep.findMany({ where: { runId: task.runs[0]!.id } });
    expect(steps.find((s) => s.name === 'render_ota')?.requestId).toBeNull();
    expect(u.state.calls.filter((c) => c.endpoint.startsWith('images/'))).toHaveLength(0);
  });

  it('读取OTA真实版本后定向修改标题，创建子版本且保留其他字段', async () => {
    const taskId = lastTask.id;
    const revisionId = lastTask.otaResults!.find((r) => r.scene === 'listing')!.revisionId;
    const base = await a.platform.ota.revision(userId, revisionId);
    u.state.otaResponse = JSON.stringify({
      listing: {
        ...base.output!.listing!,
        title: '仅修改后的标题',
        description: '模型额外修改的描述不应采用',
      },
    });
    const task = await submit('只修改标题，其他文字和照片都保留', [], taskId);
    u.state.agentResponses = [
      { tools: [{ name: 'read_ota', arguments: { revisionId } }] },
      {
        tools: [
          {
            name: 'analyze_ota',
            arguments: {
              scene: 'listing',
              platform: 'ctrip',
              revisionId,
              field: 'title',
              instruction: '仅修改标题，保留其他字段',
            },
          },
        ],
      },
      { content: '标题已修改，其他字段保留。' },
    ];
    const done = await settle(task.id);
    expect(done.runs[0]!.status, JSON.stringify(done.runs)).toBe('SUCCEEDED');
    const row = await f.database.otaRevision.findFirstOrThrow({
      where: { parentId: revisionId, userId },
    });
    const updated = await a.platform.ota.revision(userId, row.id);
    expect(updated.output?.listing?.title).toBe('仅修改后的标题');
    expect(updated.output?.listing?.description).toBe(base.output?.listing?.description);
    expect(updated.output?.listing?.heroId).toBe(base.output?.listing?.heroId);
    u.state.otaResponse = null;
  });

  it('数据库拒绝跨任务状态、批次外技能及快照改写', async () => {
    const run = await f.database.agentRun.findUniqueOrThrow({
      where: { id: lastTask.runs[0]!.id },
    });
    const old = await f.database.agentRun.findFirstOrThrow({
      where: { userId, taskId: { not: run.taskId } },
    });
    await expect(
      f.database.agentTaskState.create({
        data: {
          taskId: run.taskId,
          runId: old.id,
          userId,
          memoryRevision: run.memoryRevision,
          profileRevision: run.profileRevision,
          encryptedState: 'opaque',
        },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.agentRun.update({
        where: { id: run.id },
        data: { skillCatalog: [{ id: randomUUID() }] },
      }),
    ).rejects.toThrow();
    const skill = await f.database.agentSkill.findFirstOrThrow({
      where: { enabled: false },
    });
    await expect(
      f.database.agentRunSkill.create({
        data: { runId: run.id, userId, skillId: skill.id, skillVersionId: skill.contentId },
      }),
    ).rejects.toThrow();
  });

  it('图片请求没有成果时不能声明完整交付', async () => {
    const imageTask = await submit('生成一张海报');
    u.state.agentResponses = [
      {
        tools: [
          { name: 'finish_run', arguments: { outcome: 'complete', response: '我已完成海报。' } },
        ],
      },
    ];
    expect((await settle(imageTask.id)).runs[0]!.status).toBe('PARTIAL');
  });

  it('自动选用只加载获准的技能，永久删除同时清理已运行和排队批次的技能副本', async () => {
    const config = skillSchema.parse({
      code: 'review-appeal',
      name: 'OTA差评处理',
      description: '梳理差评证据并准备申诉',
      keywords: ['申诉', '差评'],
      instructions: '先核对平台规则，再按真实证据编写申诉。',
    });
    const create = async () =>
      (await write(admin, '/admin/agent/skills', { revision: 0, config })).body;
    const { id, revision } = await create();
    await setSkillStatus(id, revision, true);
    const { contentId: versionId, revision: enabledRevision } = await storedSkill(id);
    const auto = async (message: string, taskId?: string) =>
      (
        await write(user, taskId ? '/agent/tasks/' + taskId + '/messages' : '/agent/tasks', {
          idempotencyKey: randomUUID(),
          message,
          skillMode: 'auto',
        })
      ).body as AgentTaskView;
    const message = '客人给了差评，怎么申诉？';

    const disallowed = await auto(message);
    expect(disallowed.runs[0]!.skills).toEqual([]);
    u.state.agentResponses = [{ content: '请先核对差评内容。' }];
    await settle(disallowed.id);
    await write(
      admin,
      '/admin/agent/skills/' + id + '/status',
      {
        revision: enabledRevision,
        autoSelectable: true,
      },
      'patch',
      200,
    );
    const deletion = { revision: enabledRevision + 1 };
    await write(user, '/admin/agent/skills/' + id, deletion, 'delete', 403);
    await write(admin, '/admin/agent/skills/' + id, { revision: enabledRevision }, 'delete', 409);
    await write(
      user,
      '/agent/skills/' + id + '/preference',
      { revision: 0, enabled: true },
      'patch',
      200,
    );

    const ordinary = await auto('你好');
    expect(ordinary.runs[0]!.skills).toEqual([]);
    u.state.agentResponses = [{ content: '你好。' }];
    await settle(ordinary.id);

    const task = await auto(message);
    expect(task.runs[0]!.skills).toEqual([
      {
        id,
        name: config.name,
        loaded: false,
        selectionMode: 'auto',
        reason: '匹配：差评、申诉',
        matchedTerms: ['差评', '申诉'],
      },
    ]);
    u.state.agentResponses = [
      { tools: [{ name: 'load_skill', arguments: { versionId } }] },
      { content: '请提供订单号和可核实的证据。' },
    ];
    const delivered = await settle(task.id);
    const runId = delivered.runs[0]!.id;
    expect(delivered.runs[0]!.skills?.[0]?.loaded).toBe(true);
    expect(delivered.runs[0]!.status).toBe('SUCCEEDED');
    const planner = await f.database.agentStep.findFirstOrThrow({
      where: { runId, name: 'planner' },
    });
    const requestBefore = await f.database.aiRequest.findUniqueOrThrow({
      where: { id: planner.requestId! },
    });
    expect(requestBefore.encryptedInput).not.toBeNull();
    const queued = await auto(message, task.id);
    const queuedId = queued.runs[0]!.id;

    await expect(f.database.agentSkill.delete({ where: { id } })).rejects.toThrow();
    await write(admin, '/admin/agent/skills/' + id, deletion, 'delete', 200);
    const purged = await f.database.agentRun.findUniqueOrThrow({ where: { id: runId } });
    const stopped = await f.database.agentRun.findUniqueOrThrow({ where: { id: queuedId } });
    expect(purged).toMatchObject({
      skillCatalog: [],
      skillContextPurged: true,
      encryptedContext: null,
    });
    expect(stopped).toMatchObject({
      status: 'STOPPED',
      skillCatalog: [],
      errorCode: 'SKILL_DELETED',
    });
    await expect(a.platform.skills.assertReusable(purged)).rejects.toThrow('已永久删除');
    expect(await f.database.agentRunSkill.count({ where: { skillId: id } })).toBe(0);
    expect(await f.database.agentSkill.count({ where: { id } })).toBe(0);
    expect(await f.database.userAgentSkill.count({ where: { skillId: id } })).toBe(0);
    expect(await f.database.agentStep.count({ where: { runId, name: 'load_skill' } })).toBe(0);
    expect(
      await f.database.aiRequest.findUniqueOrThrow({ where: { id: requestBefore.id } }),
    ).toMatchObject({
      status: requestBefore.status,
      encryptedInput: null,
      encryptedResult: null,
    });
    expect((await a.platform.detail(userId, task.id)).messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ content: '请提供订单号和可核实的证据。' }),
      ]),
    );
    await admin.get('/api/v1/admin/agent/skills/' + id + '/export').expect(404);
    expect((await create()).id).not.toBe(id);
  });

  it('旧协议上下文不能恢复经验或旧技能，正常历史仍可读取', async () => {
    const row = await f.database.agentRun.findUniqueOrThrow({
      where: { id: lastTask.runs[0]!.id },
    });
    const legacy = {
      ...row,
      skillSelectionVersion: 1,
      skillCatalog: [],
      skillContextPurged: false,
      encryptedContext: null,
    };
    await expect(a.platform.skills.assertReusable(legacy)).resolves.toBeUndefined();
    for (const toolName of [
      'search_experiences',
      'save_experience',
      'delete_experience',
      'load_skill',
    ]) {
      const encryptedContext = a.platform.seal(row.id + ':context', [
        {
          role: 'toolResult',
          toolCallId: 'old',
          toolName,
          content: [{ type: 'text', text: '旧内容' }],
          isError: false,
          timestamp: Date.now(),
        },
      ]);
      await expect(
        a.platform.skills.assertReusable({ ...legacy, encryptedContext }),
      ).rejects.toThrow('请发送新消息');
    }
  });

  it('资料变更与素材删除仍沿原独立机制执行', async () => {
    const m = (await user.get('/api/v1/agent/memory')).body;
    await write(user, '/agent/memory', readyMemory(m, { name: '更新后的酒店' }), 'patch', 200);
    await a.platform.engine.materials.remove(userId, materialId, sessionId);
  });

  it('手动与自动模式可加载多个长技能，发送完整正文并展示真实的加载记录', async () => {
    const names = ['竹林推广文案', '竹林文案润色', '竹林渠道建议'];
    const configs = names.map((name, index) =>
      skillSchema.parse({
        schemaVersion: 2,
        code: 'bamboo-skill-' + index,
        name,
        description: '用于竹林套餐的推广',
        keywords: ['竹林套餐'],
        instructions: '根据事实编写，不补充未知细节。'.repeat(2300) + name,
      }),
    );
    const rows: SkillView[] = [];
    for (const config of configs) {
      const { id, revision } = (await write(admin, '/admin/agent/skills', { revision: 0, config }))
        .body;
      await setSkillStatus(id, revision, true, true);
      rows.push((await admin.get('/api/v1/admin/agent/skills/' + id).expect(200)).body);
    }
    const message = '请生成并润色竹林套餐推广文案';
    const selected = rows.slice(0, 2);

    for (const mode of ['manual', 'auto'] as const) {
      const task =
        mode === 'manual'
          ? await submit(
              message,
              [],
              undefined,
              selected.map((skill) => skill.id),
            )
          : ((
              await write(user, '/agent/tasks', {
                idempotencyKey: randomUUID(),
                message,
                skillMode: mode,
              })
            ).body as AgentTaskView);
      const candidates = mode === 'manual' ? selected : rows;
      expect(task.runs[0]?.skills).toHaveLength(candidates.length);
      u.state.agentResponses = [
        {
          tools: [
            {
              name: 'load_skill',
              arguments: {
                versionIds: await Promise.all(
                  candidates.map(async (skill) => (await storedSkill(skill.id)).contentId),
                ),
              },
            },
          ],
        },
        { content: '竹林套餐文案已完成。' },
      ];
      const callStart = u.state.calls.length;
      const result = await settle(task.id);
      const run = result.runs[0]!;
      expect(run.status).toBe('SUCCEEDED');
      expect(run.steps.find((step) => step.name === 'load_skill')?.detail).toBe(
        '已加载「竹林推广文案」、「竹林文案润色」',
      );
      expect(
        run.skills
          ?.filter((skill) => skill.loaded)
          .map((skill) => skill.name)
          .sort(),
      ).toEqual(names.slice(0, 2).sort());
      const planner = u.state.calls
        .slice(callStart)
        .filter((call) => call.endpoint === 'chat/completions')
        .at(-1);
      const messages = planner?.body?.messages as { role: string; content: string }[];
      const payload = JSON.parse(messages.find((item) => item.role === 'tool')!.content);
      const digest = (config: SkillDefinition) =>
        createHash('sha256').update(config.instructions).digest('hex');
      expect(
        payload.skills.map((item: { config: SkillDefinition }) => digest(item.config)),
      ).toEqual(configs.slice(0, 2).map(digest));
      expect(payload.unavailable).toHaveLength(mode === 'auto' ? 1 : 0);
    }

    const [first, second] = selected;
    await write(
      admin,
      '/admin/agent/skills/' + first!.id,
      { revision: first!.revision },
      'delete',
      200,
    );
    const runId = lastTask.runs[0]!.id;
    expect(await f.database.agentStep.count({ where: { runId, name: 'load_skill' } })).toBe(0);
    expect(await f.database.agentRunSkill.findFirst({ where: { runId } })).toMatchObject({
      skillId: second!.id,
    });
  });
});
