import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { testApplication, fixturePassword } from '../support/application';
import { VideoToolsService } from '../../apps/api/src/modules/visual-factory/video-tools.controller';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import * as videoMedia from '../../packages/materials/src/video';
import { defaultConfig } from '../../packages/agent/src/config';
import { encryptSecret } from '../../packages/security/src';
import { testUpstream } from '../support/upstream';
import { OpenAiTransport, UpstreamError } from '../../packages/providers/src/transport';
import type { AgentTaskView } from '../../packages/contracts/src/agent';
import type { GlobalGenerationSettings } from '../../packages/contracts/src/generation';
import {
  MAX_VIDEO_PROFILES,
  roomLightingOptionIds,
  videoDurations,
  videoRatios,
  type VideoProfile,
  type VideoTaskView,
  type VideoToolView,
} from '../../packages/contracts/src/video-tools';

type Agent = ReturnType<typeof request.agent>;
const adminSettings = '/admin/generation-settings';
const adminVideoTools = '/admin/visual-factory/video-tools';
const privateVideoPrompt = '后台镜头规范仅管理员可见';

function mp4Box(type: string, ...payload: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.reduce((sum, part) => sum + part.length, 0));
  header.write(type, 4);
  return Buffer.concat([header, ...payload]);
}

function containerFixture() {
  const track = Buffer.alloc(84);
  track.writeUInt32BE(640 << 16, 76);
  track.writeUInt32BE(360 << 16, 80);
  const handler = Buffer.alloc(12);
  handler.write('vide', 8);
  return Buffer.concat([
    mp4Box('ftyp', Buffer.from('isom\0\0\0\0')),
    mp4Box('moov', mp4Box('trak', mp4Box('tkhd', track), mp4Box('mdia', mp4Box('hdlr', handler)))),
    mp4Box('mdat', Buffer.from([0, 1])),
  ]);
}

describe('全平台视频模型和任务', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let planner: Awaited<ReturnType<typeof testUpstream>>;
  let admin: Agent, member: Agent, other: Agent;
  let modelA: string, modelB: string, materialId: string;
  const transport = new OpenAiTransport();
  const video = readFileSync('tests/fixtures/playable.mp4');
  const json = vi.spyOn(transport, 'json').mockImplementation(async ({ endpoint, body }) => {
    if (endpoint === 'contents/generations/tasks') return { id: 'ark-job' };
    if (endpoint === 'contents/generations/tasks/ark-job')
      return {
        id: 'ark-job',
        status: 'succeeded',
        content: { video_url: 'https://cdn.example.test/ark.mp4' },
      };
    if (endpoint.endsWith('video-synthesis') && body) return { output: { task_id: 'wan-job' } };
    if (endpoint === 'tasks/wan-job')
      return { output: { task_id: 'wan-job', task_status: 'FAILED' } };
    throw new Error(`Unexpected endpoint ${endpoint}`);
  });
  const download = vi.fn<NonNullable<OpenAiTransport['download']>>().mockResolvedValue(video);
  transport.download = download;

  async function write(
    agent: Agent,
    path: string,
    data: object,
    method: 'post' | 'patch' | 'delete' = 'post',
    status = 201,
  ) {
    const csrf = (await agent.get('/api/v1/auth/csrf').expect(200)).body.csrfToken as string;
    return (
      await agent[method](`/api/v1${path}`)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send(data)
        .expect(status)
    ).body;
  }

  async function connect(name: string, protocol: string, videoProfiles: VideoProfile[]) {
    const channel = await write(admin, '/admin/channels', {
      name,
      baseUrl: `https://${name}.example.com/v1`,
      apiKey: `key-${name}`,
      enabled: true,
    });
    const upstream = await write(admin, `/admin/channels/${channel.id}/models`, {
      configurationVersion: channel.configurationVersion,
      model: {
        upstreamId: name,
        protocol,
        capabilities: ['video-generation'],
        videoProfiles,
        enabled: true,
      },
    });
    const model = await write(admin, '/admin/models', {
      slug: name,
      name,
      kind: 'video-generation',
    });
    await write(admin, `/admin/models/${model.id}/routes`, {
      providerModelId: upstream.id,
      priority: 100,
      enabled: true,
    });
    await write(admin, `/admin/models/${model.id}`, { enabled: true }, 'patch', 200);
    return model.id as string;
  }

  async function useModel(videoModelId: string | null) {
    const { body } = await admin.get(`/api/v1${adminSettings}`).expect(200);
    return (await write(
      admin,
      adminSettings,
      { revision: body.revision, textModelId: null, imageModelId: null, videoModelId },
      'patch',
      200,
    )) as GlobalGenerationSettings;
  }

  async function tick(id: string) {
    const tasks = fixture.app.get(VideoToolsService).tasks;
    const job = await fixture.database.generationJob.update({
      where: { requestId: id },
      data: { nextVideoActionAt: new Date(Date.now() - 1000) },
    });
    const due = job.nextVideoActionAt!;
    const dispatches: string[] = [];
    await tasks.dispatch(async (requestId, actionAt) => {
      if (requestId !== id) return;
      expect(actionAt).toEqual(due);
      dispatches.push(requestId);
    });
    expect(dispatches).toEqual([id]);
    await tasks.process(id, due);
    await tasks.process(id, due);
  }

  beforeAll(async () => {
    planner = await testUpstream();
    transport.stream = planner.transport.stream!;
    fixture = await testApplication({ transport });
    admin = request.agent(fixture.app.getHttpServer());
    member = request.agent(fixture.app.getHttpServer());
    other = request.agent(fixture.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'video_admin', password: fixturePassword });
    for (const [agent, username] of [
      [member, 'video_member'],
      [other, 'video_other'],
    ] as const) {
      await write(agent, '/auth/register', { username, password: fixturePassword });
    }
    const [plan] = await write(admin, '/admin/billing/plans', {
      code: 'video',
      name: '视频测试套餐',
      enabled: true,
      periodCredits: '15.00',
      priceMinor: '100',
    });
    const order = await write(member, '/billing/orders', {
      planId: plan.id,
      planRevision: plan.revision,
      acceptBillingRules: true,
      idempotencyKey: randomUUID(),
    });
    await write(admin, `/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: '100',
      reason: '视频测试收款',
    });
    const restrictedPlans = await write(admin, '/admin/billing/plans', {
      code: 'video_off',
      name: '视频关闭测试套餐',
      enabled: true,
      periodCredits: '15.00',
      priceMinor: '100',
      features: { batchRetouchLimit: null, videoEnabled: false },
    });
    const restrictedPlan = restrictedPlans.find(
      (row: { code: string }) => row.code === 'video_off',
    );
    const restrictedOrder = await write(other, '/billing/orders', {
      planId: restrictedPlan.id,
      planRevision: restrictedPlan.revision,
      acceptBillingRules: true,
      idempotencyKey: randomUUID(),
    });
    await write(admin, `/admin/billing/orders/${restrictedOrder.id}/confirm`, {
      amountMinor: '100',
      reason: '视频权益测试收款',
    });
    const csrf = (await member.get('/api/v1/auth/csrf').expect(200)).body.csrfToken;
    const png = await sharp({
      create: { width: 640, height: 360, channels: 3, background: '#aabbcc' },
    })
      .png()
      .toBuffer();
    materialId = (
      await member
        .post('/api/v1/materials')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .attach('file', png, 'video-input.png')
        .expect(201)
    ).body.id;
    const settings = {
      revision: 1,
      prices: { 5: '2.50', 10: '4.00', 15: null },
      disclaimer: { enabled: true, text: '发布前核对实景' },
      promptTemplate: privateVideoPrompt,
    };
    await write(member, adminVideoTools + '/prompt', settings, 'patch', 403);
    const saved = await write(admin, adminVideoTools + '/prompt', settings, 'patch', 200);
    expect(saved).toMatchObject({ revision: 2, promptTemplate: privateVideoPrompt });
    modelA = await connect('ark-seedance', 'ark_video', [
      { duration: 5, ratio: '16:9', maxImages: 1, mode: 'first_frame' },
      { duration: 5, ratio: '16:9', maxImages: 0, mode: 'text' },
    ]);
    modelB = await connect('wan-video', 'dashscope_video', [
      { duration: 10, ratio: '16:9', maxImages: 5, mode: 'reference' },
    ]);
  });
  afterAll(async () => {
    await fixture?.close();
    await planner?.close();
  });

  it('同时接入两个模型，切换全平台模型只影响新任务，且成片入库后仅结算一次', async () => {
    await member.get('/api/v1' + adminVideoTools).expect(403);
    const adminTools = (await admin.get('/api/v1' + adminVideoTools).expect(200)).body;
    expect(adminTools).toContainEqual(
      expect.objectContaining({ id: 'prompt', promptTemplate: privateVideoPrompt }),
    );
    expect(adminTools).toContainEqual(
      expect.objectContaining({
        id: 'room',
        promptOptions: [
          expect.objectContaining({
            id: roomLightingOptionIds.window,
            prompt: expect.stringContaining('使用自然扫光'),
          }),
          expect.objectContaining({
            id: roomLightingOptionIds['no-window'],
            prompt: expect.stringContaining('避免扫光'),
          }),
        ],
      }),
    );
    const first = await useModel(modelA);
    expect(first.videoModels?.map((model) => model.id)).toEqual([modelA, modelB]);
    const options = (await member.get('/api/v1/visual-factory/video-tools').expect(200))
      .body as VideoToolView[];
    expect(options[0]).toMatchObject({
      id: 'prompt',
      options: [{ duration: 5, ratio: '16:9', maxImages: 1 }],
      disclaimer: '发布前核对实景',
    });
    expect(options[1]?.options).toEqual([]);
    expect(options.every((tool) => !('promptTemplate' in tool))).toBe(true);
    expect(JSON.stringify(options)).not.toContain(privateVideoPrompt);
    const body = {
      tool: 'prompt',
      prompt: '展示客房环境',
      duration: 5,
      ratio: '16:9',
      materialIds: [materialId],
      idempotencyKey: randomUUID(),
      modelRevision: first.revision,
      expectedCredits: '2.50',
    };
    const a = (await write(member, '/video-jobs', body, 'post', 202)) as VideoTaskView;
    expect(a).toMatchObject({ status: 'PENDING', charged: '0.00' });
    const next = await useModel(modelB);
    expect(next.videoModelId).toBe(modelB);
    expect((await write(member, '/video-jobs', body, 'post', 202)).id).toBe(a.id);
    await write(member, '/video-jobs', { ...body, idempotencyKey: randomUUID() }, 'post', 409);
    await write(
      member,
      '/video-jobs',
      { ...body, idempotencyKey: randomUUID(), modelRevision: next.revision },
      'post',
      400,
    );
    const b = (await write(
      member,
      '/video-jobs',
      {
        ...body,
        idempotencyKey: randomUUID(),
        duration: 10,
        expectedCredits: '4.00',
        modelRevision: next.revision,
      },
      'post',
      202,
    )) as VideoTaskView;
    await other.get(`/api/v1/video-jobs/${a.id}`).expect(404);
    await tick(a.id);
    await tick(b.id);
    expect(
      json.mock.calls.map(([input]) =>
        input.body && 'model' in input.body ? input.body.model : null,
      ),
    ).toEqual(['ark-seedance', 'wan-video']);
    expect(json.mock.calls[0]?.[0].body).toMatchObject({
      content: [
        { type: 'text', text: privateVideoPrompt + '\n\n' + body.prompt },
        { role: 'first_frame' },
      ],
    });
    expect(json.mock.calls[1]?.[0].body).toMatchObject({
      input: { media: [{ type: 'reference_image' }] },
    });
    await tick(a.id);
    await tick(b.id);
    const completed = (await member.get(`/api/v1/video-jobs/${a.id}`).expect(200))
      .body as VideoTaskView;
    expect(completed).toMatchObject({
      status: 'SUCCEEDED',
      charged: '2.50',
      materialId: expect.any(String),
    });
    expect((await member.get(`/api/v1/video-jobs/${b.id}`).expect(200)).body).toMatchObject({
      status: 'FAILED',
      charged: '0.00',
      materialId: null,
    });
    expect(download).toHaveBeenCalledTimes(1);
    expect(await fixture.database.creditReservation.count({ where: { requestId: a.id } })).toBe(1);
    expect(
      (await fixture.database.generationJob.findUnique({ where: { requestId: a.id } }))
        ?.videoCredential,
    ).toBeNull();
    const jobs = (await member.get('/api/v1/video-jobs').expect(200)).body;
    expect(jobs.total).toBe(2);
    expect(JSON.stringify(jobs)).not.toContain(privateVideoPrompt);
    const saved = await member.get(`/api/v1/materials/${completed.materialId}`).expect(200);
    expect(saved.body).toMatchObject({
      contentType: 'video/mp4',
      width: 640,
      height: 360,
      thumbnailPending: true,
      thumbnailUrl: null,
    });
    const historyPath = '/api/v1/visual-factory/history?scene=video&status=SUCCEEDED';
    expect((await member.get(historyPath).expect(200)).body.items).toMatchObject([
      { id: completed.id, thumbnailPending: true, thumbnailUrl: null },
    ]);
    expect((await member.get('/api/v1/materials?media=image').expect(200)).body.items).toHaveLength(
      1,
    );
    const { url } = (
      await member.get(`/api/v1/materials/${completed.materialId}/download`).expect(200)
    ).body;
    await member
      .get(url)
      .set('Range', 'bytes=0-11')
      .expect(206)
      .expect('Content-Range', `bytes 0-11/${video.length}`)
      .expect('Content-Type', /video\/mp4/);
    await member.get(url).set('Range', `bytes=${video.length}-`).expect(416);

    const materials = fixture.app.get(GenerationService).engine.materials;
    const frame = await sharp({
      create: { width: 32, height: 18, channels: 3, background: '#e13f25' },
    })
      .webp()
      .toBuffer();
    const extract = vi
      .spyOn(videoMedia, 'extractVideoCover')
      .mockRejectedValueOnce(new Error('decoder temporarily unavailable'))
      .mockResolvedValue(frame);
    const put = vi
      .spyOn(materials.storage.local, 'put')
      .mockRejectedValueOnce(new Error('storage temporarily unavailable'));
    const due = new Date(Date.now() + 1000);
    try {
      await materials.tickVideoCovers(due);
      await member.get(url).set('Range', 'bytes=0-11').expect(206);
      await materials.tickVideoCovers(new Date(due.getTime() + 15000));
      expect(
        await fixture.database.materialFile.count({
          where: { materialId: completed.materialId!, role: 'THUMBNAIL', state: 'PENDING' },
        }),
      ).toBe(1);
      const retryAt = new Date(due.getTime() + 30000);
      await Promise.all([materials.tickVideoCovers(retryAt), materials.tickVideoCovers(retryAt)]);
      expect(extract).toHaveBeenCalledTimes(3);
    } finally {
      put.mockRestore();
      extract.mockRestore();
    }
    const withCover = (await member.get('/api/v1/materials/' + completed.materialId).expect(200))
      .body;
    expect(withCover).toMatchObject({
      thumbnailUrl: expect.any(String),
      totalBytes: String(video.length + frame.length),
    });
    expect(withCover.thumbnailPending).toBeUndefined();
    const historyCover = (await member.get(historyPath).expect(200)).body.items[0].thumbnailUrl;
    const thumbnailKey = (url: string) => new URL(url, 'http://localhost').searchParams.get('key');
    expect(thumbnailKey(historyCover)).toMatch(/\/thumbnail\.webp$/);
    expect(thumbnailKey(historyCover)).toBe(thumbnailKey(withCover.thumbnailUrl));
    expect(
      (
        await member
          .get(historyCover)
          .expect(200)
          .expect('Content-Type', /image\/webp/)
      ).body,
    ).toEqual(frame);

    await write(other, '/video-jobs/' + completed.id, {}, 'delete', 404);
    await write(member, '/video-jobs/' + completed.id, {}, 'delete', 200);
    await write(member, '/video-jobs/' + completed.id, {}, 'delete', 200);
    expect(
      (await member.get('/api/v1/visual-factory/history?scene=video').expect(200)).body,
    ).toMatchObject({
      total: 1,
      items: [{ id: b.id }],
    });
    expect((await member.get('/api/v1/video-jobs').expect(200)).body.total).toBe(1);
    await member.get('/api/v1/video-jobs/' + completed.id).expect(200);
    await member.get('/api/v1/materials/' + completed.materialId).expect(200);
    expect(await fixture.database.creditReservation.count({ where: { requestId: a.id } })).toBe(1);
  });

  it('单图房型校验规格，只发送卡片提示词、所选光线和选中的附加要求', async () => {
    const roomModel = await connect('room-aspect', 'dashscope_video', [
      { duration: 5, ratio: '3:4', maxImages: 1, mode: 'first_frame' },
      { duration: 10, ratio: '21:9', maxImages: 0, mode: 'text' },
      { duration: 10, ratio: '16:9', maxImages: 1, mode: 'first_frame' },
      { duration: 10, ratio: '9:16', maxImages: 1, mode: 'first_frame' },
      { duration: 10, ratio: '9:16', maxImages: 5, mode: 'reference' },
      { duration: 15, ratio: '4:3', maxImages: 7, mode: 'reference' },
      { duration: 15, ratio: '16:9', maxImages: 7, mode: 'reference' },
    ]);
    const { revision } = await useModel(roomModel);
    const legacyPromptTemplate = '旧有窗版素材要求\n\n旧无窗版素材要求';
    await fixture.database.videoToolSettings.update({
      where: { id: 'room' },
      data: { legacyPromptTemplate },
    });
    const roomSettings = {
      prices: { 10: '3.25', 15: '4.50' },
      disclaimer: { enabled: true, text: '发布前核对房型。' },
    };
    const initial = await write(
      admin,
      adminVideoTools + '/room',
      { ...roomSettings, revision: 3 },
      'patch',
      200,
    );
    expect(initial.legacyPromptTemplate).toBe(legacyPromptTemplate);
    const options = (await member.get('/api/v1/visual-factory/video-tools').expect(200))
      .body as VideoToolView[];
    expect(options.find(({ id }) => id === 'room')).toMatchObject({
      id: 'room',
      modelRevision: revision,
      prices: { 10: '3.25', 15: '4.50' },
      disclaimer: '发布前核对房型。',
      options: [
        { duration: 10, ratio: '16:9', maxImages: 1 },
        { duration: 10, ratio: '9:16', maxImages: 1 },
        { duration: 15, ratio: '4:3', maxImages: 1 },
        { duration: 15, ratio: '16:9', maxImages: 1 },
      ],
    });
    expect(options.find(({ id }) => id === 'highlights')?.options).toEqual([
      { duration: 10, ratio: '9:16', maxImages: 5 },
      { duration: 15, ratio: '16:9', maxImages: 7 },
    ]);
    expect(options.find(({ id }) => id === 'prompt')?.options).toContainEqual({
      duration: 5,
      ratio: '3:4',
      maxImages: 1,
    });

    const body = {
      tool: 'room',
      duration: 10,
      ratio: '9:16',
      materialIds: [materialId],
      expectedCredits: '3.25',
      modelRevision: revision,
    };
    for (const invalid of [
      { ratio: '4:3' },
      { ratio: '21:9' },
      { duration: 5, ratio: '3:4' },
      { materialIds: [materialId, randomUUID()] },
    ]) {
      const response = await write(
        member,
        '/video-jobs',
        { ...body, lighting: 'window', ...invalid, idempotencyKey: randomUUID() },
        'post',
        400,
      );
      expect(response.message).toContain('不符合当前图生视频规格');
    }
    const missingLighting = await write(
      member,
      '/video-jobs',
      { ...body, idempotencyKey: randomUUID() },
      'post',
      400,
    );
    expect(missingLighting.message).toContain('请选择一个客房光线条件');
    const bothLighting = await write(
      member,
      '/video-jobs',
      {
        ...body,
        selectedOptionIds: Object.values(roomLightingOptionIds),
        idempotencyKey: randomUUID(),
      },
      'post',
      400,
    );
    expect(bothLighting.message).toContain('请选择一个客房光线条件');

    async function assertPrompt(selection: object, expected: string[]) {
      const calls = json.mock.calls.length;
      const task = (await write(
        member,
        '/video-jobs',
        { ...body, ...selection, idempotencyKey: randomUUID() },
        'post',
        202,
      )) as VideoTaskView;
      expect(task).toMatchObject({ duration: 10, ratio: '9:16', status: 'PENDING' });
      await tick(task.id);
      expect(json.mock.calls[calls]?.[0].body).toMatchObject({
        model: 'room-aspect',
        input: {
          prompt: [
            expected[0],
            '制作酒店房型展示，安排 5 个不同取景分镜。',
            ...expected.slice(1),
          ].join('\n\n'),
          media: [{ type: 'first_frame' }],
        },
        parameters: { duration: 10, ratio: '9:16' },
      });
      await tick(task.id);
    }

    await assertPrompt({ lighting: 'window' }, [
      '以酒店实景照片为准，保留客房布局和现有设施。',
      '保留原窗景，使用自然扫光。',
    ]);
    const basePrompt = '保留客房原有构图。';
    const windowOption = {
      id: roomLightingOptionIds.window,
      label: '有窗实景',
      prompt: '保留窗外街景，日光从左往右扫过。',
    };
    const noWindowOption = {
      id: roomLightingOptionIds['no-window'],
      label: '无窗实景',
      prompt: '沿原有暖色顶灯平移，保持各处亮度。',
    };
    const extra = {
      id: randomUUID(),
      label: '保留桌椅',
      prompt: '桌椅不要移动，保留原有摆放。',
    };
    const unselected = {
      id: randomUUID(),
      label: '去除行李',
      prompt: '移除行李箱。',
    };
    const promptOptions = [windowOption, noWindowOption, extra, unselected];
    const configured = await write(
      admin,
      adminVideoTools + '/room',
      { ...roomSettings, revision: initial.revision, promptTemplate: basePrompt, promptOptions },
      'patch',
      200,
    );
    expect(configured).toMatchObject({
      legacyPromptTemplate,
      promptTemplate: basePrompt,
      promptOptions,
    });
    const publicTools = await member.get('/api/v1/visual-factory/video-tools').expect(200);
    expect(
      (publicTools.body as VideoToolView[]).find(({ id }) => id === 'room')?.promptOptions,
    ).toEqual(promptOptions.map(({ id, label }) => ({ id, label })));
    await assertPrompt(
      { selectedOptionIds: [windowOption.id], settingsRevision: configured.revision },
      [basePrompt, windowOption.prompt],
    );
    await assertPrompt({ selectedOptionIds: [extra.id, noWindowOption.id] }, [
      basePrompt,
      noWindowOption.prompt,
      extra.prompt,
    ]);
    await write(
      admin,
      adminVideoTools + '/room',
      {
        ...roomSettings,
        revision: configured.revision,
        promptOptions: [windowOption, noWindowOption],
      },
      'patch',
      200,
    );
    const stale = await write(
      member,
      '/video-jobs',
      {
        ...body,
        selectedOptionIds: [windowOption.id],
        settingsRevision: configured.revision,
        idempotencyKey: randomUUID(),
      },
      'post',
      409,
    );
    expect(stale.message).toContain('视频设置已更新');
    const removed = await write(
      member,
      '/video-jobs',
      {
        ...body,
        selectedOptionIds: [extra.id, windowOption.id],
        idempotencyKey: randomUUID(),
      },
      'post',
      409,
    );
    expect(removed.message).toContain('可选要求已变化');
  });

  it('列表／亮点视频按时长校验参考图，并将 9:16 竖屏传给模型', async () => {
    const model = await connect('highlights-aspect', 'dashscope_video', [
      { duration: 10, ratio: '9:16', maxImages: 7, mode: 'reference' },
      { duration: 10, ratio: '16:9', maxImages: 5, mode: 'reference' },
      { duration: 15, ratio: '9:16', maxImages: 7, mode: 'reference' },
      { duration: 15, ratio: '4:3', maxImages: 7, mode: 'reference' },
    ]);
    const { revision } = await useModel(model);
    await write(
      admin,
      adminVideoTools + '/highlights',
      { revision: 1, prices: { 10: '2.00', 15: '3.00' }, disclaimer: { enabled: false } },
      'patch',
      200,
    );
    const tools = (await member.get('/api/v1/visual-factory/video-tools').expect(200))
      .body as VideoToolView[];
    expect(tools.find(({ id }) => id === 'highlights')?.options).toEqual([
      { duration: 10, ratio: '9:16', maxImages: 5 },
      { duration: 10, ratio: '16:9', maxImages: 5 },
      { duration: 15, ratio: '9:16', maxImages: 7 },
    ]);

    const csrf = (await member.get('/api/v1/auth/csrf').expect(200)).body.csrfToken;
    const materialIds = [materialId];
    for (let index = 1; index < 7; index++) {
      const png = await sharp({
        create: { width: 32 + index, height: 32, channels: 3, background: '#7799aa' },
      })
        .png()
        .toBuffer();
      const upload = await member
        .post('/api/v1/materials')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .attach('file', png, `scene-${index}.png`)
        .expect(201);
      materialIds.push(upload.body.id);
    }
    const body = { tool: 'highlights', ratio: '9:16', modelRevision: revision };
    await write(
      member,
      '/video-jobs',
      {
        ...body,
        duration: 15,
        materialIds: materialIds.slice(0, 5),
        expectedCredits: '3.00',
        idempotencyKey: randomUUID(),
      },
      'post',
      400,
    );

    for (const [duration, count, expectedCredits] of [
      [10, 5, '2.00'],
      [15, 7, '3.00'],
    ] as const) {
      const scenes = materialIds.slice(0, count).reverse();
      const task = (await write(
        member,
        '/video-jobs',
        {
          ...body,
          duration,
          materialIds: scenes,
          expectedCredits,
          idempotencyKey: randomUUID(),
        },
        'post',
        202,
      )) as VideoTaskView;
      expect(task).toMatchObject({ duration, ratio: '9:16' });
      const references = await fixture.database.requestMaterial.findMany({
        where: { requestId: task.id },
        orderBy: { position: 'asc' },
      });
      expect(references.map(({ materialId }) => materialId)).toEqual(scenes);
      const calls = json.mock.calls.length;
      await tick(task.id);
      expect(json.mock.calls[calls]?.[0].body).toMatchObject({
        model: 'highlights-aspect',
        input: { media: scenes.map(() => ({ type: 'reference_image' })) },
        parameters: { duration, ratio: '9:16' },
      });
      await tick(task.id);
    }
  });

  it('当前套餐未开放视频时拒绝新任务，历史入口可访问', async () => {
    const { revision } = await useModel(modelA);
    const count = () => fixture.database.aiRequest.count({ where: { purpose: 'visual-video' } });
    const before = await count();
    for (const source of ['text', 'image'] as const) {
      const response = await write(
        other,
        '/video-jobs',
        {
          tool: 'prompt',
          source,
          prompt: '展示客房',
          duration: 5,
          ratio: '16:9',
          materialIds: source === 'image' ? [materialId] : [],
          idempotencyKey: randomUUID(),
          modelRevision: revision,
          expectedCredits: '2.50',
        },
        'post',
        403,
      );
      expect(response.message).toBe('当前套餐未开放视频生成');
    }
    expect(await count()).toBe(before);
    await other.get('/api/v1/video-jobs').expect(200, { items: [], total: 0 });
  });

  it('提交超时时终止原任务并免收，恢复调度不重复提交', async () => {
    const active = await useModel(modelA);
    const job = await write(
      member,
      '/video-jobs',
      {
        tool: 'prompt',
        prompt: '展示客房',
        duration: 5,
        ratio: '16:9',
        materialIds: [materialId],
        idempotencyKey: randomUUID(),
        modelRevision: active.revision,
        expectedCredits: '2.50',
      },
      'post',
      202,
    );
    const calls = json.mock.calls.length;
    json.mockRejectedValueOnce(new UpstreamError('TIMEOUT'));
    await tick(job.id);
    expect(json).toHaveBeenCalledTimes(calls + 1);
    expect((await member.get(`/api/v1/video-jobs/${job.id}`).expect(200)).body).toMatchObject({
      status: 'FAILED',
      errorCode: 'VIDEO_SUBMISSION_UNCONFIRMED',
      charged: '0.00',
    });
    await expect(
      fixture.database.platformSettings.update({
        where: { id: 'default' },
        data: { imageModelId: modelA, generationRevision: { increment: 1 } },
      }),
    ).rejects.toThrow();
  });

  it.each([
    ['OutputVideoSensitiveContentDetected.PolicyViolation', 'VIDEO_OUTPUT_COPYRIGHT'],
    ['UnrecognizedArkFailure', 'PROVIDER_VIDEO_FAILED'],
    [undefined, 'PROVIDER_VIDEO_FAILED'],
  ])('暂时查不到进度后，终态失败 %s 显示固定原因且不泄露原始错误', async (code, expected) => {
    const active = await useModel(modelA);
    const job = await write(
      member,
      '/video-jobs',
      {
        tool: 'prompt',
        prompt: '展示客房',
        duration: 5,
        ratio: '16:9',
        materialIds: [materialId],
        idempotencyKey: randomUUID(),
        modelRevision: active.revision,
        expectedCredits: '2.50',
      },
      'post',
      202,
    );
    const calls = json.mock.calls.length;
    await tick(job.id);
    json.mockRejectedValueOnce(new UpstreamError('TIMEOUT'));
    await tick(job.id);
    const checking = await member.get(`/api/v1/video-jobs/${job.id}`).expect(200);
    expect(checking.body).toMatchObject({ status: 'RUNNING', checking: true, errorCode: null });
    json.mockResolvedValueOnce({
      id: 'ark-job',
      status: 'failed',
      ...(code && { error: { code, message: '上游包含私有提示词和 Request ID' } }),
    });
    await tick(job.id);
    const failed = await member.get(`/api/v1/video-jobs/${job.id}`).expect(200);
    expect(failed.body).toMatchObject({ status: 'FAILED', errorCode: expected, charged: '0.00' });
    expect(failed.text).not.toContain('私有提示词');
    expect(json.mock.calls.slice(calls).map(([input]) => input.endpoint)).toEqual([
      'contents/generations/tasks',
      'contents/generations/tasks/ark-job',
      'contents/generations/tasks/ark-job',
    ]);
  });

  it.each([
    ['没有可解码视频轨', containerFixture()],
    ['末帧损坏', Buffer.from(video).fill(0, video.length - 100)],
  ])('成片%s时失败免收，不发布素材并释放容量', async (_reason, bytes) => {
    const active = await useModel(modelA);
    const job = await write(
      member,
      '/video-jobs',
      {
        tool: 'prompt',
        prompt: '展示客房',
        duration: 5,
        ratio: '16:9',
        materialIds: [materialId],
        idempotencyKey: randomUUID(),
        modelRevision: active.revision,
        expectedCredits: '2.50',
      },
      'post',
      202,
    );
    download.mockResolvedValueOnce(bytes);
    await tick(job.id);
    await tick(job.id);
    expect((await member.get(`/api/v1/video-jobs/${job.id}`).expect(200)).body).toMatchObject({
      status: 'FAILED',
      errorCode: 'INVALID_VIDEO_RESULT',
      charged: '0.00',
      materialId: null,
    });
    expect(await fixture.database.material.count({ where: { requestId: job.id } })).toBe(0);
    expect(
      await fixture.database.storageReservation.findUnique({ where: { requestId: job.id } }),
    ).toMatchObject({ state: 'RELEASED' });
  });

  it('助手在两种视频模式下都先提案，批准后关联并只结算一次', async () => {
    await useModel(modelA);
    const providerId = randomUUID();
    const textModel = await fixture.database.platformModel.create({
      data: {
        slug: 'video-planner',
        name: '视频规划助手',
        enabled: true,
        kind: 'text',
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '0',
          cachedInputPerMillion: '0',
          outputPerMillion: '0',
        },
        routes: {
          create: {
            enabled: true,
            providerModel: {
              create: {
                upstreamId: 'video-planner',
                enabled: true,
                imageInput: 'auto',
                capabilities: ['text'],
                provider: {
                  create: {
                    id: providerId,
                    name: '视频规划测试',
                    baseUrl: 'https://planner.example.test/v1',
                    enabled: true,
                    encryptedApiKey: encryptSecret(
                      planner.state.key,
                      '1'.repeat(64),
                      `provider:${providerId}:api-key:v1`,
                    ),
                  },
                },
              },
            },
          },
        },
      },
    });
    await fixture.database.platformSettings.update({
      where: { id: 'default' },
      data: {
        textModelId: textModel.id,
        generationRevision: { increment: 1 },
      },
    });
    await write(member, '/agent/memory/skip', { revision: 0 });
    const config = { ...defaultConfig, enabled: true, tools: ['generate_video'], maxImages: 0 };
    const published = await write(admin, '/admin/agent/publish', { config, revision: 0 });
    const cardList = (await member.get('/api/v1/agent/starters').expect(200)).body;
    expect(cardList).toContainEqual(
      expect.objectContaining({ id: 'video-generation', title: '视频生成' }),
    );
    const agent = fixture.app.get(AgentService);
    const count = () => fixture.database.aiRequest.count({ where: { purpose: 'visual-video' } });
    const detail = async (id: string) =>
      (await member.get(`/api/v1/agent/tasks/${id}`).expect(200)).body as AgentTaskView;
    await write(other, '/agent/memory/skip', { revision: 0 });
    const beforeRestricted = await count();
    const callsBeforeRestricted = planner.state.calls.length;
    const restrictedReply = '当前套餐未开放视频生成，可以先整理视频脚本。';
    planner.state.agentResponses.push({ content: restrictedReply });
    const restricted = (await write(other, '/agent/tasks', {
      idempotencyKey: randomUUID(),
      message: '帮我生成客房视频',
      materialIds: [],
    })) as AgentTaskView;
    await agent.runner.tick();
    const restrictedResult = (await other.get(`/api/v1/agent/tasks/${restricted.id}`).expect(200))
      .body as AgentTaskView;
    expect(restrictedResult.runs[0]?.status).toBe('SUCCEEDED');
    expect(restrictedResult.messages).toContainEqual(
      expect.objectContaining({ role: 'assistant', content: restrictedReply }),
    );
    expect(restrictedResult.proposals).toHaveLength(0);
    expect(restrictedResult.videos ?? []).toHaveLength(0);
    const planning = planner.state.calls
      .slice(callsBeforeRestricted)
      .find(({ body }) => body?.messages);
    expect(JSON.stringify(planning?.body?.messages)).toContain('当前套餐未开放视频生成');
    expect(planning?.body?.tools ?? []).not.toContainEqual(
      expect.objectContaining({ function: expect.objectContaining({ name: 'generate_video' }) }),
    );
    expect(await count()).toBe(beforeRestricted);
    async function propose(source: 'text' | 'image') {
      const args = { source, duration: 5, ratio: '16:9', prompt: '镜头缓慢穿过明亮的客房' };
      planner.state.agentResponses.push({
        tools:
          source === 'text'
            ? [{ name: 'generate_video', arguments: args }]
            : [
                {
                  name: 'propose_action',
                  arguments: {
                    title: '客房视频方案',
                    reason: '使用客房实拍图',
                    action: { tool: 'generate_video', args },
                  },
                },
              ],
      });
      const origin = (await write(member, '/agent/tasks', {
        idempotencyKey: randomUUID(),
        message: source === 'image' ? '请直接用这张图生成视频' : '请只用文字描述生成视频',
        materialIds: source === 'image' ? [materialId] : [],
      })) as AgentTaskView;
      await agent.runner.tick();
      const pending = await detail(origin.id);
      expect(pending.runs[0]?.status, JSON.stringify(pending.runs)).toBe('WAITING_APPROVAL');
      expect(pending.proposals[0]).toMatchObject({
        status: 'PENDING',
        tool: 'generate_video',
        video: {
          source,
          duration: 5,
          ratio: '16:9',
          credits: '2.50',
          disclaimer: '发布前核对实景',
          materialNames: source === 'image' ? ['video-input.png'] : [],
        },
      });
      expect(JSON.stringify(pending)).not.toContain(privateVideoPrompt);
      return pending;
    }
    for (const source of ['text', 'image'] as const) {
      const before = await count();
      const calls = json.mock.calls.length;
      const pending = await propose(source);
      expect(await count()).toBe(before);
      expect(json).toHaveBeenCalledTimes(calls);
      const proposal = pending.proposals[0]!;
      const url = `/agent/tasks/${pending.id}/proposals/${proposal.id}/approve`;
      const decision = { revision: proposal.revision, idempotencyKey: randomUUID() };
      await write(other, url, decision, 'post', 404);
      await write(member, url, decision);
      await write(member, url, decision);
      await agent.runner.tick();
      const queued = await detail(pending.id);
      expect(queued.runs[0]?.status, JSON.stringify(queued.runs)).toBe('WAITING_TOOL');
      expect(queued.videos).toHaveLength(1);
      expect(await count()).toBe(before + 1);
      const id = queued.videos![0]!.id;
      await tick(id);
      const content = (json.mock.calls[calls]?.[0].body as { content: unknown[] }).content;
      expect(content).toHaveLength(source === 'text' ? 1 : 2);
      expect(content[0]).toEqual({
        type: 'text',
        text: privateVideoPrompt + '\n\n镜头缓慢穿过明亮的客房',
      });
      await tick(id);
      await agent.runner.tick();
      expect((await detail(pending.id)).runs[0]?.status).toBe('SUCCEEDED');
      const output = (await member.get(`/api/v1/video-jobs/${id}`).expect(200)).body;
      expect(output).toMatchObject({ status: 'SUCCEEDED', charged: '2.50' });
      await member.get(`/api/v1/materials/${output.materialId}/download`).expect(200);
      if (source === 'text') {
        const materials = fixture.app.get(GenerationService).engine.materials;
        const original = (await member.get('/api/v1/materials/' + output.materialId).expect(200))
          .body;
        const frame = await sharp({
          create: { width: 32, height: 18, channels: 3, background: '#1385bc' },
        })
          .webp()
          .toBuffer();
        const extract = vi.spyOn(videoMedia, 'extractVideoCover').mockResolvedValue(frame);
        const put = vi
          .spyOn(materials.storage.local, 'put')
          .mockRejectedValue(new Error('thumbnail write unavailable'));
        const start = Date.now() + 1000;
        try {
          for (let step = 0; step <= 4; step++) {
            await materials.tickVideoCovers(new Date(start + step * 15000));
          }
          expect(extract).toHaveBeenCalledTimes(3);
        } finally {
          put.mockRestore();
          extract.mockRestore();
        }
        const fallback = (await member.get('/api/v1/materials/' + output.materialId).expect(200))
          .body;
        expect(fallback).toMatchObject({
          state: 'READY',
          thumbnailUrl: null,
          totalBytes: original.totalBytes,
        });
        expect(fallback.thumbnailPending).toBeUndefined();
        await member.get(`/api/v1/materials/${output.materialId}/download`).expect(200);
      }
      expect(await count()).toBe(before + 1);
    }
    for (const alreadySubmitted of [false, true]) {
      const pending = await propose('text');
      const proposal = pending.proposals[0]!;
      await write(member, `/agent/tasks/${pending.id}/proposals/${proposal.id}/approve`, {
        revision: proposal.revision,
        idempotencyKey: randomUUID(),
      });
      await agent.runner.tick();
      const videoId = (await detail(pending.id)).videos![0]!.id;
      const readVideo = async () =>
        (await member.get(`/api/v1/video-jobs/${videoId}`).expect(200)).body as VideoTaskView;
      expect((await readVideo()).status).toBe('PENDING');
      const calls = json.mock.calls.length;
      if (alreadySubmitted) await tick(videoId);
      await write(member, `/agent/tasks/${pending.id}/stop`, {});
      expect((await detail(pending.id)).runs[0]?.status).toBe('STOPPED');
      await tick(videoId);
      expect(json).toHaveBeenCalledTimes(calls + (alreadySubmitted ? 2 : 0));
      expect(await readVideo()).toMatchObject(
        alreadySubmitted
          ? { status: 'SUCCEEDED', charged: '2.50' }
          : { status: 'FAILED', charged: '0.00', materialId: null },
      );
    }
    const outdated = await propose('text');
    const oldProposal = outdated.proposals[0]!;
    const beforeUpdate = await count();
    const reset = await write(
      admin,
      adminVideoTools + '/prompt',
      {
        revision: 2,
        prices: { 5: '2.50', 10: '4.00', 15: null },
        disclaimer: { enabled: true, text: '发布前核对实景' },
        promptTemplate: ' ',
      },
      'patch',
      200,
    );
    expect(reset).toMatchObject({ revision: 3, promptTemplate: '' });
    await write(
      member,
      '/agent/tasks/' + outdated.id + '/proposals/' + oldProposal.id + '/approve',
      { revision: oldProposal.revision, idempotencyKey: randomUUID() },
      'post',
      409,
    );
    expect(await count()).toBe(beforeUpdate);

    const stale = await propose('text');
    const beforeStale = await count();
    await write(admin, '/admin/agent/publish', {
      config: { ...config, tools: [] },
      revision: published.revision,
    });
    const catalog = (await member.get('/api/v1/agent/catalog').expect(200)).body;
    expect(catalog.actionPolicy.unavailable).toContain('generate_video');
    await member.get('/api/v1/agent/starters').expect(200, cardList);
    const proposal = stale.proposals[0]!;
    await write(
      member,
      `/agent/tasks/${stale.id}/proposals/${proposal.id}/approve`,
      { revision: proposal.revision, idempotencyKey: randomUUID() },
      'post',
      409,
    );
    expect(await count()).toBe(beforeStale);
  });

  it('支持最多 54 条视频规格组合，并保持数据库与接口上限及去重校验', async () => {
    const channel = await write(admin, '/admin/channels', {
      name: '全规格视频渠道',
      baseUrl: 'https://full-video.example.com/v1',
      apiKey: 'key-full-video',
      enabled: true,
    });
    const fullProfiles: VideoProfile[] = (['text', 'first_frame', 'reference'] as const).flatMap(
      (mode) =>
        videoDurations.flatMap((duration) =>
          videoRatios.map((ratio) => ({
            mode,
            duration,
            ratio,
            maxImages: mode === 'text' ? 0 : mode === 'first_frame' ? 1 : 7,
          })),
        ),
    );
    expect(fullProfiles).toHaveLength(MAX_VIDEO_PROFILES);
    expect(MAX_VIDEO_PROFILES).toBe(54);

    const created = await write(admin, `/admin/channels/${channel.id}/models`, {
      configurationVersion: channel.configurationVersion,
      model: {
        upstreamId: 'full-matrix-video',
        protocol: 'ark_video',
        capabilities: ['video-generation'],
        videoProfiles: fullProfiles,
        enabled: true,
      },
    });
    expect(created.videoProfiles).toHaveLength(54);

    await write(
      admin,
      `/admin/channels/${channel.id}/models`,
      {
        configurationVersion: channel.configurationVersion + 1,
        model: {
          upstreamId: 'dup-video',
          protocol: 'ark_video',
          capabilities: ['video-generation'],
          videoProfiles: [fullProfiles[0], fullProfiles[0]],
          enabled: true,
        },
      },
      'post',
      400,
    );

    const overflow = [...fullProfiles, fullProfiles[0]!];
    await write(
      admin,
      `/admin/channels/${channel.id}/models`,
      {
        configurationVersion: channel.configurationVersion + 1,
        model: {
          upstreamId: 'overflow-video',
          protocol: 'ark_video',
          capabilities: ['video-generation'],
          videoProfiles: overflow,
          enabled: true,
        },
      },
      'post',
      400,
    );

    await expect(
      fixture.database.providerModel.update({
        where: { id: created.id },
        data: { videoProfiles: overflow as unknown as object[] },
      }),
    ).rejects.toThrow(/ProviderModel_video_profiles/);

    await expect(
      fixture.database.providerModel.update({
        where: { id: created.id },
        data: { videoProfiles: [] },
      }),
    ).rejects.toThrow(/ProviderModel_video_profiles/);
  });
});
