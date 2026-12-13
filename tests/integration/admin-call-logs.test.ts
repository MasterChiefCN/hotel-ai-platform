import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminCallLogDetail,
  AdminCallLogPage,
} from '../../packages/contracts/src/admin-call-logs';
import { fixturePassword, testApplication } from '../support/application';

const root = '/api/v1';
const route = root + '/admin/call-logs';
const origin = 'http://localhost:3000';

describe('平台调用日志', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let http: ReturnType<typeof request>;
  let adminCookie: string;
  let userCookie: string;
  let taskId: string;
  let runId: string;
  let imageId: string;
  let videoId: string;
  let otaId: string;
  let modelRequestId: string;
  let adminTestId: string;

  async function account(action: 'setup' | 'register', username: string) {
    const {
      body: { csrfToken },
    } = await http.get(root + '/auth/csrf').expect(200);
    const response = await http
      .post(root + '/auth/' + action)
      .set('Origin', origin)
      .set('Cookie', 'hotel_csrf=' + csrfToken)
      .set('x-csrf-token', csrfToken)
      .send({ username, password: fixturePassword })
      .expect(201);
    const headers = response.headers['set-cookie'] as unknown as string[];
    const cookie = headers.find((line) => line.startsWith('hotel_session='))!.split(';')[0]!;
    return { id: String(response.body.user.id), cookie };
  }

  async function list(query = {}): Promise<AdminCallLogPage> {
    return (await http.get(route).set('Cookie', adminCookie).query(query).expect(200)).body;
  }

  beforeAll(async () => {
    fixture = await testApplication();
    await fixture.app.listen(0, '127.0.0.1');
    http = request(await fixture.app.getUrl());
    const admin = await account('setup', 'logs_admin');
    const member = await account('register', 'logs_member');
    adminCookie = admin.cookie;
    userCookie = member.cookie;
    const db = fixture.database;
    const now = new Date();
    const recent = (minute: number) => new Date(now.getTime() - minute * 60000);
    const old = new Date(now.getTime() - 35 * 86400000);
    const model = await db.platformModel.create({
      data: { slug: 'call-log-model', name: '测试平台模型', kind: 'text', enabled: true },
    });
    const imageModel = await db.platformModel.create({
      data: {
        slug: 'call-log-image',
        name: '测试图片模型',
        kind: 'image-generation',
        enabled: true,
      },
    });
    const provider = await db.provider.create({
      data: {
        name: '测试渠道',
        baseUrl: 'https://example.test/v1',
        encryptedApiKey: 'private-key',
      },
    });
    const upstream = await db.providerModel.create({
      data: { providerId: provider.id, upstreamId: 'test-upstream' },
    });
    function requestData(userId: string, createdAt: Date): Prisma.AiRequestCreateManyInput {
      return {
        userId,
        createdAt,
        platformModelId: model.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'a'.repeat(64),
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '1.00',
          cachedInputPerMillion: '1.00',
          outputPerMillion: '1.00',
        },
        encryptedInput: 'sensitive-prompt',
        encryptedResult: 'sensitive-result',
      };
    }
    const makeRequest = (
      userId: string,
      minute: number,
      changes: Partial<Prisma.AiRequestCreateManyInput>,
    ) => db.aiRequest.create({ data: { ...requestData(userId, recent(minute)), ...changes } });

    const child = await makeRequest(member.id, 5, { status: 'SUCCEEDED', completedAt: recent(4) });
    modelRequestId = child.id;
    await db.creditReservation.create({
      data: {
        userId: member.id,
        requestId: child.id,
        status: 'SETTLED',
        billingMode: 'POSTPAID',
        amount: 125n,
        settled: 125n,
        resolvedAt: recent(4),
      },
    });
    await db.aiAttempt.create({
      data: {
        userId: member.id,
        requestId: child.id,
        providerModelId: upstream.id,
        sequence: 1,
        latencyMs: 250,
        status: 'SUCCEEDED',
        routeSnapshot: { privateMarker: 'private-route-metadata' },
      },
    });

    const config = await db.agentConfigVersion.create({ data: { version: 1, config: {} } });
    const searchConfig = await db.searchConfigVersion.create({
      data: {
        version: 1,
        config: { enabled: true, creditsPerSearch: '0.30', maxSearches: 5, maxPages: 3 },
        encryptedApiKey: 'private-search-key',
      },
    });
    const task = await db.agentTask.create({
      data: { userId: member.id, title: 'private-task-title' },
    });
    taskId = task.id;
    const session = await db.session.findFirstOrThrow({ where: { userId: member.id } });
    const skill = await db.agentSkill.create({
      data: {
        code: 'logs-preview-skill',
        config: {
          code: 'logs-preview-skill',
          name: '日志测试技能',
          markdown: 'private-skill-body',
        },
      },
    });
    const run = await db.agentRun.create({
      data: {
        taskId,
        userId: member.id,
        sessionId: session.id,
        configVersionId: config.id,
        searchVersionId: searchConfig.id,
        idempotencyKey: randomUUID(),
        status: 'SUCCEEDED',
        turnCount: 3,
        toolCount: 2,
        imageCount: 1,
        skillCatalog: [
          {
            id: skill.id,
            versionId: skill.contentId,
            name: '日志测试技能',
            description: '',
            applicability: '',
            exclusions: '',
          },
        ],
        payloadHash: 'b'.repeat(64),
        encryptedInput: 'sensitive-agent-input',
        createdAt: recent(6),
      },
    });
    runId = run.id;
    await db.agentRunSkill.create({
      data: { runId, userId: member.id, skillId: skill.id, skillVersionId: skill.contentId },
    });
    await db.agentStep.create({
      data: {
        runId,
        userId: member.id,
        key: 'chat',
        name: 'model',
        encryptedInput: 'private-step',
        requestId: child.id,
        status: 'SUCCEEDED',
      },
    });
    const searchStep = await db.agentStep.create({
      data: {
        runId,
        userId: member.id,
        key: 'search',
        name: 'web_search',
        encryptedInput: 'private-search',
        status: 'SUCCEEDED',
      },
    });
    await db.searchRequest.create({
      data: {
        id: searchStep.id,
        userId: member.id,
        runId,
        configVersionId: searchConfig.id,
        queryHash: 'd'.repeat(64),
        status: 'SUCCEEDED',
        unitCredits: 30n,
        amount: 30n,
        settled: 30n,
        encryptedResult: 'private-search-result',
        completedAt: recent(4),
      },
    });

    const image = await makeRequest(member.id, 3, {
      platformModelId: imageModel.id,
      creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '1.25' },
      status: 'FAILED',
      completedAt: recent(2),
      errorCode: 'UPSTREAM_TIMEOUT',
    });
    imageId = image.id;
    const template = await db.visualTemplate.findUniqueOrThrow({ where: { key: 'room-daylight' } });
    const visual = await db.visualCreation.create({
      data: { userId: member.id, scene: 'room', title: 'private-visual-title', deletedAt: now },
    });
    await db.visualRevision.create({
      data: {
        userId: member.id,
        creationId: visual.id,
        templateVersionId: template.currentVersionId!,
        requestId: imageId,
        sequence: 1,
        encryptedForm: 'private-image-input',
      },
    });
    async function attachOtaScene(requestId: string, userId: string, scene: string) {
      const otaTemplate = await db.otaTemplate.findUniqueOrThrow({ where: { scene } });
      const creation = await db.otaCreation.create({
        data: { userId, scene, title: 'private-ota-title' },
      });
      await db.otaRevision.create({
        data: {
          userId,
          creationId: creation.id,
          templateVersionId: otaTemplate.currentVersionId!,
          requestId,
          platform: 'ctrip',
          idempotencyKey: randomUUID(),
          sequence: 1,
          source: 'AI',
          encryptedSnapshot: 'private-ota-data',
        },
      });
    }
    const ota = await makeRequest(admin.id, 2, { status: 'SUCCEEDED', completedAt: recent(1) });
    otaId = ota.id;
    await attachOtaScene(otaId, admin.id, 'review');
    await attachOtaScene(child.id, member.id, 'incident');
    for (const scene of ['listing', 'campaign']) {
      const historical = await db.aiRequest.create({
        data: { ...requestData(admin.id, old), status: 'SUCCEEDED', completedAt: old },
      });
      await attachOtaScene(historical.id, admin.id, scene);
    }
    const video = await makeRequest(admin.id, 1, {
      status: 'RUNNING',
      purpose: 'visual-video',
      visualHistoryDeletedAt: now,
    });
    videoId = video.id;
    adminTestId = (await makeRequest(admin.id, 0, { status: 'FAILED', purpose: 'admin-test' })).id;
    await db.aiRequest.createMany({
      data: Array.from({ length: 19 }, () => requestData(admin.id, old)),
    });
  });

  afterAll(async () => {
    await fixture?.close();
  });

  it('仅管理员可查询，拒绝无效筛选与后台测试请求', async () => {
    await http.get(route).expect(401);
    await http.get(route).set('Cookie', userCookie).expect(403);
    await http.get(`${route}/assistant/${runId}`).set('Cookie', userCookie).expect(403);
    await http.get(route).set('Cookie', adminCookie).query({ feature: 'invalid' }).expect(400);
    await http.get(`${route}/generation/${adminTestId}`).set('Cookie', adminCookie).expect(404);
  });

  it('汇总历史调用，精确筛选、稳定分页且助手子请求只在详情出现', async () => {
    const recent = await list();
    expect(recent).toMatchObject({ total: 4, failed: 1, uniqueUsers: 2, page: 1 });
    expect(recent.items.map(({ id, feature }) => [id, feature])).toEqual([
      [videoId, 'video'],
      [otaId, 'ota'],
      [imageId, 'image'],
      [runId, 'assistant'],
    ]);
    expect(recent.items.at(-1)).toMatchObject({ username: 'logs_member', taskId, charged: '1.55' });
    expect((await list({ feature: 'ota' })).items).toMatchObject([
      { id: otaId, otaScene: 'review' },
    ]);
    const otaHistory = await list({ feature: 'ota', range: 'all' });
    expect(otaHistory.items.map(({ otaScene }) => otaScene).sort()).toEqual([
      'campaign',
      'listing',
      'review',
    ]);
    const failed = await list({
      feature: 'studio',
      status: 'failed',
      search: 'MEMBER',
      range: '1',
    });
    expect(failed).toMatchObject({
      total: 1,
      failed: 1,
      uniqueUsers: 1,
      items: [{ id: imageId, charged: '0.00' }],
    });
    expect((await list({ feature: 'video' })).items.map(({ id }) => id)).toEqual([videoId]);
    expect((await list({ search: taskId })).items.map(({ id }) => id)).toEqual([runId]);
    expect((await list({ search: videoId })).items.map(({ id }) => id)).toEqual([videoId]);
    expect(await list({ search: '%_no-account' })).toMatchObject({
      items: [],
      total: 0,
      uniqueUsers: 0,
    });
    const firstPage = await list({ range: 'all' });
    const secondPage = await list({ range: 'all', page: '2' });
    expect(firstPage).toMatchObject({ total: 25, uniqueUsers: 2 });
    expect(firstPage.items).toHaveLength(20);
    expect(secondPage.items).toHaveLength(5);
    expect(new Set([...firstPage.items, ...secondPage.items].map(({ id }) => id)).size).toBe(25);
    expect(await list({ range: 'all', page: '3' })).toMatchObject({
      page: 3,
      total: 25,
      items: [],
    });
  });

  it('详情包含模型、耗时、结算及安全错误码，省去提示词和结果', async () => {
    const result = await http
      .get(`${route}/assistant/${runId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    const detail: AdminCallLogDetail = result.body;
    const assistantRun = {
      turnCount: 3,
      toolCount: 2,
      imageCount: 1,
      skills: [{ name: '日志测试技能' }],
    };
    expect(detail.assistantRun).toEqual(assistantRun);
    const oldRuns = await http
      .get(root + '/admin/agent/runs')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(oldRuns.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: runId, ...assistantRun })]),
    );
    expect(detail.requests).toMatchObject([
      {
        id: modelRequestId,
        model: '测试平台模型',
        otaScene: 'incident',
        charged: '1.25',
        attempts: [
          { channel: '测试渠道', model: 'test-upstream', latencyMs: 250, status: 'SUCCEEDED' },
        ],
      },
    ]);
    expect(detail.searches).toMatchObject([{ charged: '0.30', status: 'SUCCEEDED' }]);
    expect(result.text).not.toMatch(/private-|sensitive-/);
    const image = await http
      .get(`${route}/generation/${imageId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(image.body).toMatchObject({
      errorCode: 'UPSTREAM_TIMEOUT',
      assistantRun: null,
      requests: [{ id: imageId }],
    });
    expect(image.text).not.toContain('sensitive-');
    const ota = await http
      .get(`${route}/generation/${otaId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(ota.body.requests).toMatchObject([{ id: otaId, otaScene: 'review' }]);
    expect(ota.text).not.toMatch(/private-|sensitive-/);
  });
});
