import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { readyMemory } from '../support/agent-memory';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { AgentProfileIncompleteError, agentMemoryContext } from '../../packages/agent/src/memory';
import { encryptSecret } from '../../packages/security/src';
import type { AgentMemoryView } from '../../packages/contracts/src/agent';
import { emptyHotelProfile, type HotelProfile } from '../../packages/contracts/src/agent-memory';

describe('Agent 基础资料与首次引导', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    user: ReturnType<typeof request.agent>,
    uid: string;
  async function patch(body: object, status = 200) {
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    return user
      .patch('/api/v1/agent/memory')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  const memory = async () =>
    (await user.get('/api/v1/agent/memory').expect(200)).body as AgentMemoryView;
  beforeAll(async () => {
    f = await testApplication();
    user = request.agent(f.app.getHttpServer());
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    uid = (
      await user
        .post('/api/v1/auth/setup')
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send({ username: 'onboarding_user', password: fixturePassword })
        .expect(201)
    ).body.user.id;
  });
  afterAll(async () => {
    await f.close();
  });
  it('旧跳过标记不能解锁，未完成请求不创建任务或模型请求', async () => {
    const m = await memory();
    expect(m.readiness).toBe('NEEDS_SETUP');
    const n = (await patch({ ...m, onboardingDismissed: true, onboardingSkipped: true }))
      .body as AgentMemoryView;
    expect(n.readiness).toBe('NEEDS_SETUP');
    expect(n.onboardingSkipped).toBe(false);
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken;
    for (const path of [
      '/agent/tasks',
      '/agent/tasks/' + randomUUID() + '/messages',
      '/agent/tasks/' + randomUUID() + '/retry',
    ]) {
      const r = await user
        .post('/api/v1' + path)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send(
          path.endsWith('/retry')
            ? { idempotencyKey: randomUUID(), runId: randomUUID() }
            : { idempotencyKey: randomUUID(), message: '你好' },
        )
        .expect(409);
      expect(r.body.code).toBe('AGENT_PROFILE_INCOMPLETE');
    }
    const a = f.app.get(AgentService).platform;
    const session = await f.database.session.findFirstOrThrow({ where: { userId: uid } });
    await expect(
      a.submit(uid, session.id, { idempotencyKey: randomUUID(), message: '你好' }),
    ).rejects.toBeInstanceOf(AgentProfileIncompleteError);
    expect(await f.database.agentTask.count({ where: { userId: uid } })).toBe(0);
    expect(await f.database.aiRequest.count({ where: { userId: uid } })).toBe(0);
  });
  it('主动跳过按账号保存，保留草稿并可补填或清除资料', async () => {
    const client = request.agent(f.app.getHttpServer());
    async function write(path: string, data: object, status: number, method = 'post') {
      const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
      return (method === 'patch' ? client.patch(path) : client.post(path))
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send(data)
        .expect(status);
    }
    const account = await write(
      '/api/v1/auth/register',
      { username: 'onboarding_skip_user', password: fixturePassword },
      201,
    );
    const initial = (await client.get('/api/v1/agent/memory').expect(200)).body as AgentMemoryView;
    const draft = (
      await write(
        '/api/v1/agent/memory',
        { ...readyMemory(initial, { name: '未确认的酒店' }), saveMode: 'draft' },
        200,
        'patch',
      )
    ).body as AgentMemoryView;
    await write('/api/v1/agent/memory/skip', { revision: initial.revision }, 409);
    const skipped = (await write('/api/v1/agent/memory/skip', { revision: draft.revision }, 201))
      .body as AgentMemoryView;
    expect(skipped).toMatchObject({
      onboardingSkipped: true,
      readiness: 'DRAFT',
      hotelProfile: draft.hotelProfile,
      profileRevision: draft.profileRevision,
    });
    expect(agentMemoryContext(skipped)).toMatchObject({
      facts: '',
      preferences: [],
      logoMaterialId: null,
    });
    expect(
      (await write('/api/v1/agent/memory/skip', { revision: draft.revision }, 201)).body,
    ).toEqual(skipped);
    expect((await memory()).onboardingSkipped).toBe(false);
    const saved = (await write('/api/v1/agent/memory', readyMemory(skipped), 200, 'patch')).body;
    expect(saved).toMatchObject({ readiness: 'READY', onboardingSkipped: true });
    const cleared = (
      await write('/api/v1/agent/memory', { ...saved, saveMode: 'clear' }, 200, 'patch')
    ).body;
    expect(cleared).toMatchObject({
      readiness: 'NEEDS_SETUP',
      onboardingSkipped: true,
      hotelProfile: null,
      facts: '',
    });
    expect((await client.get('/api/v1/agent/memory').expect(200)).body).toEqual(cleared);
    expect(await f.database.aiRequest.count({ where: { userId: account.body.user.id } })).toBe(0);
  });
  it('保留未填完的草稿并解锁对话，失败时两者都不修改', async () => {
    const client = request.agent(f.app.getHttpServer());
    async function write(method: 'post' | 'patch', path: string, data: object, status: number) {
      const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
      return client[method](path)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send(data)
        .expect(status);
    }
    await write(
      'post',
      '/api/v1/auth/register',
      { username: 'onboarding_draft_chat', password: fixturePassword },
      201,
    );
    const path = '/api/v1/agent/memory';
    const initial = (await client.get(path).expect(200)).body as AgentMemoryView;
    const hotelProfile = { ...emptyHotelProfile(), name: '还没填完的酒店' };
    const payload = { ...readyMemory(initial), hotelProfile, saveMode: 'draft-and-skip' };
    await write('patch', path, { ...payload, hotelProfile: null }, 400);
    await write('patch', path, { ...payload, revision: initial.revision + 1 }, 409);
    expect((await client.get(path).expect(200)).body).toEqual(initial);
    const saved = (await write('patch', path, payload, 200)).body as AgentMemoryView;
    expect(saved).toMatchObject({ hotelProfile, readiness: 'DRAFT', onboardingSkipped: true });
    expect(agentMemoryContext(saved)).toMatchObject({ facts: '', preferences: [] });
    expect((await client.get(path).expect(200)).body).toEqual(saved);
  });
  it('仅保存草稿即使完整也不解锁；最终保存才就绪，不要求套餐', async () => {
    let m = await memory();
    m = (await patch({ ...readyMemory(m), saveMode: 'draft' })).body;
    expect(m.readiness).toBe('DRAFT');
    expect(m.missingFields).toEqual([]);
    m = (await patch(readyMemory(m))).body;
    expect(m.readiness).toBe('READY');
    expect(m.facts).toContain('酒店名称：杭州精品酒店');
    expect(m.preferences).toContain('文案语气：自然可信');
    const row = await f.database.agentMemory.findUniqueOrThrow({ where: { userId: uid } });
    expect(row.encryptedProfile).not.toContain('杭州');
    expect(row.encryptedFacts).not.toContain('杭州');
    expect((await memory()).hotelProfile).toEqual(m.hotelProfile);
  });
  it('普通保存不能删掉必填、伪造ready或静默截断资料；并发版本冲突保留新值', async () => {
    const m = await memory(),
      payload = readyMemory(m, { name: '  ' });
    const bad = await patch({ ...payload, readiness: 'READY', missingFields: [] }, 409);
    expect(bad.body.code).toBe('AGENT_PROFILE_INCOMPLETE');
    expect(bad.body.missingFields).toContain('name');
    for (const [field, override] of [
      ['region', { city: '' }],
      ['region', { district: '' }],
      ['type', { types: [] }],
      ['sellingPoints', { sellingPoints: [] }],
      ['audiences', { audiences: [] }],
    ] as [string, Partial<HotelProfile>][]) {
      const r = await patch(readyMemory(m, override), 409);
      expect(r.body.missingFields).toContain(field);
    }
    for (const field of ['tones', 'visualStyles'] as const) {
      const r = await patch(readyMemory(m, {}, { [field]: [] }), 409);
      expect(r.body.missingFields).toContain(field);
    }
    await patch(readyMemory(m, { city: '123456' }), 400);
    await patch(readyMemory(m, { types: ['其他'], customType: '' }), 409);
    await patch(
      readyMemory(m, {
        sellingPoints: Array.from({ length: 5 }, (_, i) => '长'.repeat(99) + i),
        services: '服'.repeat(300),
        background: '背'.repeat(2600),
        address: '地'.repeat(120),
        contact: '联'.repeat(120),
        goal: '目'.repeat(120),
      }),
      400,
    );
    const n = (await patch(readyMemory(m, { name: '并发新酒店' }))).body;
    await patch(readyMemory(m, { name: '旧版本覆盖' }), 409);
    expect((await memory()).hotelProfile?.name).toBe(n.hotelProfile.name);
  });
  it('旧单选密文在读取时兼容，不丢失资料、不要求补填星级档次', async () => {
    const m = await memory();
    const legacy = { ...m.hotelProfile!, types: undefined, starRating: undefined };
    const encryptedProfile = encryptSecret(
      JSON.stringify({
        schemaVersion: 2,
        hotelProfile: { ...legacy, type: '民宿/客栈' },
        creativePreferences: m.creativePreferences,
        confirmed: true,
        legacyFacts: m.legacyFacts,
        legacyPreferences: m.legacyPreferences,
      }),
      '1'.repeat(64),
      'agent:profile:' + uid + ':v1',
    );
    await f.database.agentMemory.update({ where: { userId: uid }, data: { encryptedProfile } });
    const n = await memory();
    expect(n.readiness).toBe('READY');
    expect(n.hotelProfile).toMatchObject({ ...legacy, types: ['民宿/客栈'], starRating: '' });
    expect(n.revision).toBe(m.revision);
    expect(
      (await f.database.agentMemory.findUniqueOrThrow({ where: { userId: uid } })).encryptedProfile,
    ).toBe(encryptedProfile);
  });
  it('多选类型及选填档次加密保存、回显，并同步到助手事实；清除档次也可完成', async () => {
    const m = await memory();
    const n = (
      await patch(
        readyMemory(m, {
          types: ['商务酒店', '主题酒店', '酒店公寓'],
          starRating: '国家旅游局颁布四星级证书',
        }),
      )
    ).body as AgentMemoryView;
    expect(n.readiness).toBe('READY');
    expect(n.facts).toContain('酒店类型：商务酒店、主题酒店、酒店公寓');
    expect(n.facts).toContain('星级档次：国家旅游局颁布四星级证书');
    expect((await memory()).hotelProfile).toEqual(n.hotelProfile);
    const row = await f.database.agentMemory.findUniqueOrThrow({ where: { userId: uid } });
    expect(row.encryptedProfile).not.toContain('四星级');
    expect(row.encryptedFacts).not.toContain('主题酒店');
    for (const override of [
      { types: ['商务酒店', '商务酒店'] },
      { starRating: '未知档次' },
      { starRating: ['舒适型', '豪华型'] },
    ]) {
      await patch(
        { ...n, hotelProfile: { ...n.hotelProfile, ...override }, saveMode: 'complete' },
        400,
      );
    }
    const cleared = (
      await patch({
        ...n,
        hotelProfile: { ...n.hotelProfile, starRating: '' },
        saveMode: 'complete',
      })
    ).body as AgentMemoryView;
    expect(cleared.readiness).toBe('READY');
    expect(cleared.facts).not.toContain('星级档次');
    expect(cleared.hotelProfile?.types).toEqual(n.hotelProfile?.types);
  });
  it('清空后重新引导、阻止执行，不从原有内容恢复；密文约束保留', async () => {
    const m = await memory();
    const settings = await f.database.platformSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    const limits = settings.generationLimits as Record<string, Prisma.JsonValue>;
    await f.database.platformSettings.update({
      where: { id: 'default' },
      data: {
        generationLimits: { ...limits, textInputChars: 1 },
        generationRevision: { increment: 1 },
      },
    });
    let n: AgentMemoryView;
    try {
      n = (await patch({ ...m, saveMode: 'clear' })).body as AgentMemoryView;
    } finally {
      await f.database.platformSettings.update({
        where: { id: 'default' },
        data: { generationLimits: limits, generationRevision: { increment: 1 } },
      });
    }
    expect(n.readiness).toBe('NEEDS_SETUP');
    expect(n.facts).toBe('');
    expect(n.legacyFacts).toBe('');
    expect(n.legacyPreferences).toEqual([]);
    await expect(
      f.database.agentMemory.update({ where: { userId: uid }, data: { encryptedProfile: '' } }),
    ).rejects.toThrow('agent_memory_structured_profile_valid');
  });
  it('旧自由文本完整保留供核对，完成后不重复注入新上下文', async () => {
    await f.database.agentMemory.update({
      where: { userId: uid },
      data: {
        encryptedFacts: encryptSecret(
          JSON.stringify('旧版原始事实'),
          '1'.repeat(64),
          'agent:facts:' + uid + ':v1',
        ),
      },
    });
    const m = await memory();
    expect(m.legacyFacts).toBe('旧版原始事实');
    const n = (await patch(readyMemory(m))).body as AgentMemoryView;
    expect(n.legacyFacts).toBe('旧版原始事实');
    expect(n.facts).not.toContain('旧版原始事实');
  });
});
