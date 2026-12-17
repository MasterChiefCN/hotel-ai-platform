import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import type { AgentStarterSettings } from '../../packages/contracts/src/agent-starters';
import { fixturePassword, testApplication } from '../support/application';

let fixture: Awaited<ReturnType<typeof testApplication>>;

beforeAll(async () => {
  fixture = await testApplication();
});
afterAll(async () => {
  await fixture?.close();
});

it('快捷卡片由管理员维护，普通用户读取最新版，清空列表后保留空状态', async () => {
  const server = fixture.app.getHttpServer();
  const admin = request.agent(server);
  const user = request.agent(server);
  const publicPath = '/api/v1/agent/starters';
  const adminPath = '/api/v1/admin/agent/starters';
  async function write(client: typeof admin, method: 'post' | 'patch', path: string, body: object) {
    const { csrfToken } = (await client.get('/api/v1/auth/csrf').expect(200)).body;
    return client[method](path)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrfToken)
      .send(body);
  }
  await request(server).get(publicPath).expect(401);
  expect(
    (
      await write(admin, 'post', '/api/v1/auth/setup', {
        username: 'starters_admin',
        password: fixturePassword,
      })
    ).status,
  ).toBe(201);
  expect(
    (
      await write(user, 'post', '/api/v1/auth/register', {
        username: 'starters_user',
        password: fixturePassword,
      })
    ).status,
  ).toBe(201);
  await user.get(adminPath).expect(403);
  expect((await write(user, 'patch', adminPath, { revision: 0, cards: [] })).status).toBe(403);

  const defaultSettings = (await admin.get(adminPath).expect(200)).body as AgentStarterSettings;
  expect(defaultSettings.revision).toBe(0);
  expect(defaultSettings.cards.map(({ title }) => title)).toEqual([
    '活动策划',
    '内容改写',
    '图片创作',
    '短视频脚本',
    '视频生成',
    '小红书种草',
    '直播话术',
    '朋友圈宣传',
    '会员群推广',
    '海报制作',
  ]);
  await user.get(publicPath).expect(200, defaultSettings.cards);

  const card = {
    id: 'video-generation',
    title: ' 庭院推广 ',
    description: '写一段庭院宣传文案',
    prompt: '帮我写一段酒店庭院的宣传文案。',
  };
  const patch = { revision: 0, cards: [card] };
  expect((await write(admin, 'patch', adminPath, { ...patch, cards: [card, card] })).status).toBe(
    400,
  );
  expect(
    (await write(admin, 'patch', adminPath, { ...patch, cards: [{ ...card, prompt: ' ' }] }))
      .status,
  ).toBe(400);
  expect(
    (await write(admin, 'patch', adminPath, { ...patch, cards: [{ ...card, icon: 'unknown' }] }))
      .status,
  ).toBe(400);
  for (const cover of ['https://example.com/a.jpg', 'unknown', 'data:image/webp;base64,AAAA']) {
    expect(
      (await write(admin, 'patch', adminPath, { ...patch, cards: [{ ...card, cover }] })).status,
    ).toBe(400);
  }
  const created = await write(admin, 'patch', adminPath, patch);
  expect(created.status).toBe(200);
  const saved = { ...card, title: card.title.trim() };
  expect(created.body).toEqual({ revision: 1, cards: [saved] });
  expect((await write(admin, 'patch', adminPath, patch)).status).toBe(409);
  await user.get(publicPath).expect(200, [saved]);

  const settingsPath = '/api/v1/admin/agent/settings';
  const { revision, draft, published } = (await admin.get(settingsPath).expect(200)).body;
  const config = { ...draft, instructions: '按酒店给出的事实写文案。' };
  expect((await write(admin, 'patch', settingsPath, { revision, config })).status).toBe(200);
  await user.get(publicPath).expect(200, [saved]);

  const changed = {
    ...saved,
    prompt: '先列出庭院的三个宣传卖点。',
    icon: 'sparkle',
    cover: 'plan',
  };
  const edited = await write(admin, 'patch', adminPath, { revision: 1, cards: [changed] });
  expect(edited.status).toBe(200);
  await user.get(publicPath).expect(200, [changed]);
  const after = (await admin.get(settingsPath).expect(200)).body;
  expect(after).toMatchObject({ revision: revision + 1, draft: config, published });
  expect(after).not.toHaveProperty('versions');
  await expect(
    fixture.database.agentSettings.update({ where: { id: 'default' }, data: { starterCards: {} } }),
  ).rejects.toThrow();

  const removed = await write(admin, 'patch', adminPath, { revision: 2, cards: [] });
  expect(removed.status).toBe(200);
  expect(removed.body).toEqual({ revision: 3, cards: [] });
  await user.get(publicPath).expect(200, []);
  expect(await fixture.database.auditLog.count({ where: { action: 'agent.starters.saved' } })).toBe(
    3,
  );
});
