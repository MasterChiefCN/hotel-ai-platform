import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { defaultConfig } from '../../packages/agent/src/config';
import { encryptSecret } from '../../packages/security/src';
import { fixturePassword, testApplication } from '../support/application';

type TestAgent = ReturnType<typeof request.agent>;

const seal = (id: string, value: unknown) =>
  encryptSecret(JSON.stringify(value), '1'.repeat(64), `agent:${id}:v1`);

describe('游客模式开关、公开白名单接口、智能助手示例配置与安全边界', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let owner: TestAgent;
  let member: TestAgent;
  let guest: TestAgent;
  let ownerId: string;
  let memberId: string;

  const agent = () => request.agent(fixture.app.getHttpServer());

  async function req(
    client: TestAgent,
    path: string,
    body: object = {},
    method: 'post' | 'patch' | 'delete' = 'post',
    expected = 201,
  ) {
    const csrf = await client.get('/api/v1/auth/csrf').expect(200);
    return client[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf.body.csrfToken)
      .send(body)
      .expect(expected);
  }

  beforeAll(async () => {
    fixture = await testApplication();
    owner = agent();
    member = agent();
    guest = agent();
    const setupRes = await req(owner, '/auth/setup', {
      username: 'guest_owner',
      password: fixturePassword,
    });
    ownerId = setupRes.body.user.id;
    const regRes = await req(member, '/auth/register', {
      username: 'guest_member',
      password: fixturePassword,
    });
    memberId = regRes.body.user.id;
  });

  afterAll(async () => {
    await fixture?.close();
  });

  it('默认关闭游客模式：/auth/options 返回 guestModeEnabled=false 且 /public/* 返回 403', async () => {
    const options = await guest.get('/api/v1/auth/options').expect(200);
    expect(options.body).toMatchObject({
      setupRequired: false,
      guestModeEnabled: false,
      registrationTrialEnabled: false,
    });

    for (const path of [
      '/api/v1/public/announcements',
      '/api/v1/public/visual-factory/templates',
      '/api/v1/public/ota/catalog',
      '/api/v1/public/agent/showcase',
      '/api/v1/public/promotion/overview',
      '/api/v1/public/promotion/mall/products',
    ]) {
      await guest.get(path).expect(403);
    }
  });

  it('仅管理员可读写平台设置与游客示例配置，普通用户返回 403，且支持乐观锁与审计日志', async () => {
    await member.get('/api/v1/admin/platform-settings').expect(403);
    await member.get('/api/v1/admin/agent/guest-showcase').expect(403);
    await req(
      member,
      '/admin/platform-settings',
      { revision: 0, guestModeEnabled: true },
      'patch',
      403,
    );

    const initial = await owner.get('/api/v1/admin/platform-settings').expect(200);
    expect(initial.body).toEqual({ guestModeEnabled: false, revision: 0 });

    // Stale revision conflict
    await req(
      owner,
      '/admin/platform-settings',
      { revision: 99, guestModeEnabled: true },
      'patch',
      409,
    );

    const updated = await req(
      owner,
      '/admin/platform-settings',
      { revision: 0, guestModeEnabled: true },
      'patch',
      200,
    );
    expect(updated.body).toEqual({ guestModeEnabled: true, revision: 1 });

    const options = await guest.get('/api/v1/auth/options').expect(200);
    expect(options.body.guestModeEnabled).toBe(true);

    const audit = await fixture.database.auditLog.findFirst({
      where: { action: 'platform.guest-mode.updated', actorId: ownerId },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).not.toBeNull();
  });

  it('开启游客模式后，/public/* 仅返回脱敏白名单数据且拦截内部提示词/限制商品/私有接口', async () => {
    // 1. Announcements: published visible, draft hidden (404)
    const publishedAnnouncement = await fixture.database.announcement.create({
      data: {
        title: '公开系统公告测试',
        content: '公告正文测试内容',
        channel: 'SYSTEM',
        published: true,
        publishedAt: new Date(Date.now() - 60_000),
      },
    });
    const draftAnnouncement = await fixture.database.announcement.create({
      data: {
        title: '未发布草稿公告',
        content: '内部草稿不可访问',
        channel: 'SYSTEM',
        published: false,
        publishedAt: null,
      },
    });

    const annList = await guest.get('/api/v1/public/announcements').expect(200);
    expect(annList.body.items.map((a: { id: string }) => a.id)).toContain(publishedAnnouncement.id);
    expect(annList.body.items.map((a: { id: string }) => a.id)).not.toContain(draftAnnouncement.id);
    await guest.get(`/api/v1/public/announcements/${draftAnnouncement.id}`).expect(404);

    // 2. Visual Factory catalog without internal prompts or provider model details
    const vfRes = await guest.get('/api/v1/public/visual-factory/templates').expect(200);
    expect(Array.isArray(vfRes.body.templates)).toBe(true);
    expect(vfRes.body.templates.length).toBeGreaterThan(0);
    for (const tpl of vfRes.body.templates as Record<string, unknown>[]) {
      expect(tpl.prompt).toBeUndefined();
      expect(tpl.systemPrompt).toBeUndefined();
    }

    // 3. OTA catalog without internal rules library
    const otaRes = await guest.get('/api/v1/public/ota/catalog').expect(200);
    expect(Array.isArray(otaRes.body.templates)).toBe(true);
    expect(otaRes.body.templates.length).toBeGreaterThan(0);
    expect(otaRes.body.rules).toBeUndefined();

    // 4. Promotion overview & mall excludes restricted/inactive products
    const publicProduct = await fixture.database.promotionProduct.create({
      data: {
        id: randomUUID(),
        name: '公开兑换现金券',
        kind: 'CASH',
        cashMinor: 5000,
        pointCost: 5000n,
        image: Buffer.from('guest-public-img'),
        active: true,
        restricted: false,
      },
    });
    const restrictedProduct = await fixture.database.promotionProduct.create({
      data: {
        id: randomUUID(),
        name: '内部分组限购商品',
        kind: 'CASH',
        cashMinor: 1000,
        pointCost: 1000n,
        image: Buffer.from('guest-restricted-img'),
        active: true,
        restricted: true,
      },
    });
    const promoOverview = await guest.get('/api/v1/public/promotion/overview').expect(200);
    expect(typeof promoOverview.body.enabled).toBe('boolean');
    expect(promoOverview.body.rules).toBeDefined();

    const mallRes = await guest.get('/api/v1/public/promotion/mall/products').expect(200);
    const mallIds = (mallRes.body.items as { id: string }[]).map((p) => p.id);
    expect(mallIds).toContain(publicProduct.id);
    expect(mallIds).not.toContain(restrictedProduct.id);

    await guest.get(`/api/v1/public/promotion/mall/products/${publicProduct.id}/image`).expect(200);
    await guest
      .get(`/api/v1/public/promotion/mall/products/${restrictedProduct.id}/image`)
      .expect(404);

    // 5. Security redline: private & write endpoints still strictly return 401
    for (const privatePath of [
      '/api/v1/agent/tasks',
      '/api/v1/agent/memory',
      '/api/v1/materials',
      '/api/v1/visual-factory/creations',
      '/api/v1/ota/creations',
      '/api/v1/billing/summary',
      '/api/v1/promotion',
    ]) {
      await guest.get(privatePath).expect(401);
    }
  });

  it('管理员可配置智能助手游客示例（自定义对话或名下已完成任务），并阻止关联他人任务', async () => {
    const defaultShowcase = await guest.get('/api/v1/public/agent/showcase').expect(200);
    expect(defaultShowcase.body.sample).toBeNull();

    const adminShowcase = await owner.get('/api/v1/admin/agent/guest-showcase').expect(200);
    expect(adminShowcase.body.revision).toBe(0);
    expect(adminShowcase.body.config.enabled).toBe(false);

    // Custom showcase mode
    const customSaved = await req(
      owner,
      '/admin/agent/guest-showcase',
      {
        revision: 0,
        config: {
          enabled: true,
          mode: 'custom',
          taskId: null,
          customSample: {
            title: '行政酒廊下午茶推广样例',
            userPrompt: '帮我策划一条商务客群行政酒廊推广话术。',
            planSummary: '围绕商旅高频客群输出落地文案',
            steps: ['分析客群痛点', '撰写朋友圈与企微话术'],
            assistantReply: '### 行政酒廊推广建议\n\n- 突出安静办公区与高速 Wi-Fi。',
            proposalTitle: '商务下午茶竖版海报',
            proposalDescription: '暖金质感商务休息区画面',
          },
        },
      },
      'patch',
      200,
    );
    expect(customSaved.body.revision).toBe(1);

    const publicCustom = await guest.get('/api/v1/public/agent/showcase').expect(200);
    expect(publicCustom.body.sample).toMatchObject({
      source: 'custom',
      title: '行政酒廊下午茶推广样例',
      messages: [
        { role: 'user', content: '帮我策划一条商务客群行政酒廊推广话术。' },
        { role: 'assistant', content: '### 行政酒廊推广建议\n\n- 突出安静办公区与高速 Wi-Fi。' },
      ],
    });

    // Reject linking another user's task
    const otherTask = await fixture.database.agentTask.create({
      data: {
        userId: memberId,
        title: '普通用户的私有任务',
      },
    });
    await req(
      owner,
      '/admin/agent/guest-showcase',
      {
        revision: 1,
        config: {
          enabled: true,
          mode: 'task',
          taskId: otherTask.id,
          customSample: null,
        },
      },
      'patch',
      400,
    );

    // Create an admin-owned completed task and link it cleanly
    const ownerSession = await fixture.database.session.findFirstOrThrow({
      where: { userId: ownerId },
    });
    const cfgVersion = await fixture.database.agentConfigVersion.create({
      data: { version: 1, config: { ...defaultConfig } },
    });
    const adminTaskId = randomUUID();
    const adminRunId = randomUUID();
    const adminStepId = randomUUID();
    const userMsgId = randomUUID();
    const assistantMsgId = randomUUID();

    await fixture.database.agentTask.create({
      data: {
        id: adminTaskId,
        userId: ownerId,
        title: '管理员精选房型改造示例',
      },
    });
    await fixture.database.agentRun.create({
      data: {
        id: adminRunId,
        taskId: adminTaskId,
        userId: ownerId,
        sessionId: ownerSession.id,
        configVersionId: cfgVersion.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'a'.repeat(64),
        status: 'SUCCEEDED',
        encryptedInput: seal(adminRunId, { message: '帮我梳理房型升级亮点' }),
      },
    });
    await fixture.database.agentStep.create({
      data: {
        id: adminStepId,
        runId: adminRunId,
        userId: ownerId,
        key: 'step-1',
        name: 'read_profile',
        status: 'SUCCEEDED',
        encryptedInput: seal(adminStepId, {}),
      },
    });
    const messageCreatedAt = Date.now();
    await fixture.database.agentMessage.createMany({
      data: [
        {
          id: userMsgId,
          taskId: adminTaskId,
          userId: ownerId,
          key: `${adminRunId}:user:1`,
          role: 'user',
          encryptedContent: seal(userMsgId, '帮我梳理房型升级亮点'),
          createdAt: new Date(messageCreatedAt),
        },
        {
          id: assistantMsgId,
          taskId: adminTaskId,
          userId: ownerId,
          key: `${adminRunId}:assistant:1`,
          role: 'assistant',
          encryptedContent: seal(assistantMsgId, '建议重点突出全景落地窗与零压床垫。'),
          createdAt: new Date(messageCreatedAt + 1000),
        },
      ],
    });

    const taskSaved = await req(
      owner,
      '/admin/agent/guest-showcase',
      {
        revision: 1,
        config: {
          enabled: true,
          mode: 'task',
          taskId: adminTaskId,
          customSample: null,
        },
      },
      'patch',
      200,
    );
    expect(taskSaved.body.revision).toBe(2);

    const publicTask = await guest.get('/api/v1/public/agent/showcase').expect(200);
    expect(publicTask.body.sample).toMatchObject({
      source: 'task',
      title: '管理员精选房型改造示例',
      planGoal: '管理员精选房型改造示例',
      steps: [{ name: '读取酒店资料', status: 'SUCCEEDED' }],
      messages: [
        { role: 'user', content: '帮我梳理房型升级亮点' },
        { role: 'assistant', content: '建议重点突出全景落地窗与零压床垫。' },
      ],
    });

    // If admin deletes that task later, public showcase gracefully falls back to null (no 404/500)
    await fixture.database.agentTask.update({
      where: { id: adminTaskId },
      data: { deletedAt: new Date() },
    });
    const publicFallback = await guest.get('/api/v1/public/agent/showcase').expect(200);
    expect(publicFallback.body.sample).toBeNull();
  });
});
