import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { testApplication, fixturePassword } from '../support/application';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { encryptSecret } from '../../packages/security/src';
import type { AgentMemoryView } from '../../packages/contracts/src/agent';

type Client = ReturnType<typeof request.agent>;
let fixture: Awaited<ReturnType<typeof testApplication>>;
let user: Client, other: Client, userId: string;
async function memory() {
  return (await user.get('/api/v1/agent/memory').expect(200)).body as AgentMemoryView;
}
async function save(client: Client, path: string, body: object) {
  const token = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
  return client
    .patch('/api/v1' + path)
    .set('Origin', 'http://localhost:3000')
    .set('x-csrf-token', token)
    .send(body);
}
beforeAll(async () => {
  fixture = await testApplication();
  const admin = request.agent(fixture.app.getHttpServer());
  const setupToken = (await admin.get('/api/v1/auth/csrf')).body.csrfToken;
  await admin
    .post('/api/v1/auth/setup')
    .set('Origin', 'http://localhost:3000')
    .set('x-csrf-token', setupToken)
    .send({ username: 'shared_hotel_admin', password: fixturePassword })
    .expect(201);
  user = request.agent(fixture.app.getHttpServer());
  other = request.agent(fixture.app.getHttpServer());
  for (const [client, username] of [
    [user, 'shared_hotel_user'],
    [other, 'shared_hotel_other'],
  ] as const) {
    const token = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
    const result = await client
      .post('/api/v1/auth/register')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', token)
      .send({ username, password: fixturePassword })
      .expect(201);
    if (client === user) userId = result.body.user.id;
  }
  const engine = fixture.app.get(GenerationService).engine;
  await fixture.database.operationsProfile.create({
    data: {
      userId,
      encryptedFacts: encryptSecret(
        JSON.stringify('旧运营资料，不覆盖助手'),
        engine.env.CHANNEL_ENCRYPTION_KEY,
        'operations:profile:' + userId + ':v1',
      ),
    },
  });
});
afterAll(async () => {
  await fixture?.close();
});

it('统一入口以助手资料为准，不回填旧运营资料，且不同用户不可见', async () => {
  const initial = await memory();
  expect(initial.facts).toBe('');
  expect((await user.get('/api/v1/operations/profile')).body.facts).toBe('');
  const result = await save(user, '/agent/memory', {
    ...initial,
    facts: '共用酒店，有庭院',
    preferences: ['不夸张'],
    onboardingDismissed: true,
  });
  expect(result.status).toBe(200);
  expect((await user.get('/api/v1/operations/profile')).body).toEqual({
    facts: '共用酒店，有庭院',
    revision: result.body.profileRevision,
  });
  expect((await other.get('/api/v1/agent/memory')).body.facts).toBe('');
  expect((await other.get('/api/v1/operations/profile')).body.facts).toBe('');
});
it('兼容入口修改同一份事实，保留偏好，并拒绝跨入口过期保存', async () => {
  const initial = await memory();
  const preferencesOnly = await save(user, '/agent/memory', {
    ...initial,
    preferences: ['新偏好：避免极限词'],
  });
  expect(preferencesOnly.status).toBe(200);
  expect(preferencesOnly.body.profileRevision).toBe(initial.profileRevision);
  expect(
    (
      await save(user, '/operations/profile', {
        facts: '更新后的酒店',
        revision: initial.profileRevision,
      })
    ).status,
  ).toBe(200);
  const current = await memory();
  expect(current.facts).toBe('更新后的酒店');
  expect(current.preferences).toEqual(['新偏好：避免极限词']);
  expect((await save(user, '/agent/memory', { ...initial, facts: '旧页面' })).status).toBe(409);
  expect(
    (
      await save(user, '/operations/profile', {
        facts: '旧运营页面',
        revision: initial.profileRevision,
      })
    ).status,
  ).toBe(409);
  expect((await memory()).facts).toBe('更新后的酒店');
});
it('两个入口并发修改同一资料时只有一份成功，不互相覆盖', async () => {
  const initial = await memory();
  const results = await Promise.all([
    save(user, '/agent/memory', { ...initial, facts: '助手端修改' }),
    save(user, '/operations/profile', { revision: initial.profileRevision, facts: '运营端修改' }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const current = await memory();
  expect(current.facts).toBe(results[0]!.status === 200 ? '助手端修改' : '运营端修改');
  expect(current.preferences).toEqual(initial.preferences);
});
it('清空后两边都为空且不恢复旧运营资料，不调用模型或扣费', async () => {
  const current = await memory();
  expect(
    (
      await save(user, '/agent/memory', {
        ...current,
        facts: '',
        preferences: [],
        logoMaterialId: null,
      })
    ).status,
  ).toBe(200);
  expect((await user.get('/api/v1/operations/profile')).body.facts).toBe('');
  expect((await memory()).preferences).toEqual([]);
  expect(await fixture.database.operationsProfile.count({ where: { userId } })).toBe(1);
  expect(await fixture.database.aiRequest.count()).toBe(0);
  expect(await fixture.database.creditLedger.count()).toBe(0);
});
