import { configureTestModels } from './global-models';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from './application';
import { testUpstream } from './upstream';
import { readyMemory } from './agent-memory';
import { encryptSecret } from '../../packages/security/src';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { defaultConfig } from '../../packages/agent/src/config';
import { confirmOrder, createOrder } from '../../packages/billing/src/subscriptions';
import { businessDateAt, claimDailyCheckIn } from '../../packages/billing/src/daily-check-in';

// Isolated browser fixture: real API, database, Pi, HTTP upstream and generation queue.
async function main() {
  const upstream = await testUpstream();
  const webOrigin = process.env.AGENT_TEST_WEB_ORIGIN ?? 'http://127.0.0.1:3000';
  const withoutProfile = process.argv.includes('--without-profile');
  const expiredCheckIn = process.argv.includes('--expired-check-in');
  const fixture = await testApplication({
    webOrigin,
    adminOrigin: 'http://127.0.0.1:3001',
    transport: upstream.transport,
  });
  const client = request.agent(fixture.app.getHttpServer());
  async function write(path: string, body: object, method = 'post', session = client) {
    const csrf = (await session.get('/api/v1/auth/csrf')).body.csrfToken;
    return (method === 'patch' ? session.patch('/api/v1' + path) : session.post('/api/v1' + path))
      .set('Origin', webOrigin)
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(method === 'patch' ? 200 : 201);
  }
  const { user: administrator } = (
    await write('/auth/setup', { username: 'proposal_browser', password: fixturePassword })
  ).body;
  const customer = withoutProfile ? request.agent(fixture.app.getHttpServer()) : client;
  if (withoutProfile)
    await write(
      '/auth/register',
      { username: 'onboarding_browser', password: fixturePassword },
      'post',
      customer,
    );
  const plan = (
    await write('/admin/billing/plans', {
      code: 'proposals',
      name: '建议交互测试',
      enabled: true,
      periodCredits: '1000.00',
      priceMinor: '100',
    })
  ).body[0];
  if (expiredCheckIn) {
    const now = Date.now();
    const startedAt = new Date(now - 30 * 86400000 - 60000);
    const claimedAt = new Date(now - 120000);
    await fixture.database.dailyCheckInSettings.update({
      where: { id: 'default' },
      data: { enabled: true },
    });
    await fixture.database.$transaction(async (tx) => {
      const order = await createOrder(
        tx,
        administrator.id,
        { planId: plan.id, planRevision: plan.revision },
        randomUUID(),
        startedAt,
      );
      await confirmOrder(tx, order.id, administrator.id, '隔离浏览器测试', startedAt);
      await claimDailyCheckIn(tx, administrator.id, businessDateAt(claimedAt), () => claimedAt);
    });
  } else {
    const order = (
      await write(
        '/billing/orders',
        {
          planId: plan.id,
          planRevision: plan.revision,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        },
        'post',
        customer,
      )
    ).body;
    await write('/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '100',
      reason: '隔离浏览器测试',
    });
  }
  const providerId = randomUUID();
  await fixture.database.provider.create({
    data: {
      id: providerId,
      name: '建议测试上游',
      baseUrl: 'https://api.example.com/v1',
      enabled: true,
      encryptedApiKey: encryptSecret(
        upstream.state.key,
        '1'.repeat(64),
        'provider:' + providerId + ':api-key:v1',
      ),
    },
  });
  const models: Record<string, string> = {};
  for (const kind of ['text', 'image-generation']) {
    const pm = await fixture.database.providerModel.create({
      data: {
        providerId,
        upstreamId: 'proposals-' + kind,
        protocol: kind === 'text' ? 'chat_completions' : 'images_generations',
        capabilities: [kind],
        enabled: true,
        maxReferenceImages: 9,
      },
    });
    const model = await fixture.database.platformModel.create({
      data: {
        slug: 'proposals-' + kind,
        name: '建议' + kind,
        kind,
        enabled: true,
        routes: { create: { providerModelId: pm.id, enabled: true } },
        creditRates:
          kind === 'text'
            ? {
                schemaVersion: 1,
                kind: 'text',
                inputPerMillion: '0',
                cachedInputPerMillion: '0',
                outputPerMillion: '0',
              }
            : { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '5.00' },
      },
    });
    models[kind] = model.id;
  }
  await configureTestModels(fixture.database);
  await write('/admin/agent/publish', {
    revision: 0,
    config: {
      ...defaultConfig,
      enabled: true,
      plannerModelId: models.text,
      imageModelId: models['image-generation'],
    },
  });
  if (withoutProfile) {
    upstream.state.agentResponses = [{ content: '欢迎入住，祝您旅途愉快。' }];
  } else {
    const memory = (await client.get('/api/v1/agent/memory')).body;
    await write('/agent/memory', readyMemory(memory), 'patch');
  }
  await fixture.app.listen(0, '127.0.0.1');
  const address = fixture.app.getHttpServer().address() as { port: number };
  const agent = fixture.app.get(AgentService);
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (running) return;
    running = agent.platform.engine
      .dispatch((id) => agent.platform.engine.execute(id))
      .then(() => agent.runner.tick())
      .catch(() => {})
      .finally(() => {
        running = undefined;
      });
  }, 100);
  process.on('message', async (raw: { type: string; token?: string }) => {
    if (raw.type === 'capabilities') {
      const skills = await fixture.database.agentSkill.findMany({
        where: { code: { in: ['browser-garden', 'browser-polish'] } },
        orderBy: { code: 'asc' },
      });
      const versionIds = skills.map((skill) => skill.contentId);
      upstream.state.agentResponses = [
        ...(versionIds.length
          ? [{ tools: [{ name: 'load_skill', arguments: { versionIds } }] }]
          : []),
        {
          tools: [
            {
              name: 'update_task_plan',
              arguments: {
                revision: 0,
                goal: '交付庭院推广正文',
                items: [
                  {
                    id: 'copy',
                    title: '朋友圈正文',
                    criterion: '简洁且真实',
                    kind: 'text',
                    status: 'TODO',
                  },
                ],
              },
            },
            {
              name: 'finish_run',
              arguments: {
                outcome: 'complete',
                response: '庭院小憩，让这个周末慢下来。',
                completedItemIds: ['copy'],
              },
            },
          ],
        },
      ];
      process.send?.({ type: 'capabilities', token: raw.token });
    }
    if (raw.type === 'clarify') {
      upstream.state.agentResponses = [
        {
          tools: [
            { name: 'read_profile', arguments: {} },
            {
              name: 'update_task_plan',
              arguments: {
                revision: 0,
                goal: '制定小红书亲子房推广方案',
                missingInputs: ['是否含早餐', '节假日是否加价'],
                items: [
                  {
                    id: 'copy',
                    title: '小红书推广初稿',
                    criterion: '给出标题与前提核对项',
                    kind: 'text',
                    status: 'TODO',
                  },
                ],
              },
            },
            {
              name: 'finish_run',
              arguments: {
                outcome: 'needs_input',
                response:
                  '### 一、先明确 2 个前提，再发布\n\n1. **含早餐**：是否包含 2 大 1 小自助早餐？\n2. **有效期与限制**：周末及节假日是否加价？',
                completedItemIds: ['copy'],
              },
            },
          ],
        },
      ];
      process.send?.({ type: 'clarify', token: raw.token });
    }
    if (raw.type === 'suggest') {
      upstream.state.agentResponses = [
        {
          content: '建议配一张周末主题宣传图，画面方向已整理好，确认后再生成。',
          tools: [
            {
              name: 'propose_action',
              arguments: {
                title: '制作周末庭院宣传图',
                reason: '用真实庭院卖点呈现周末放松主题。',
                action: {
                  tool: 'generate_image',
                  args: { description: '自然明亮的周末庭院宣传图，不写价格', size: 'auto' },
                },
              },
            },
          ],
        },
      ];
      process.send?.({ type: 'suggest', token: raw.token });
    }
    if (raw.type === 'counts')
      process.send?.({
        type: 'counts',
        token: raw.token,
        imageCalls: upstream.state.calls.filter((call) => call.endpoint.startsWith('images/'))
          .length,
        plannerCalls: upstream.state.calls.filter((call) => !!call.body?.tools).length,
      });
    if (raw.type === 'close') {
      clearInterval(timer);
      void Promise.resolve(running)
        .then(() => fixture.close())
        .then(() => upstream.close())
        .then(() => process.exit(0));
    }
  });
  process.send?.({ ready: true, port: address.port });
}
void main().catch((error) => {
  console.error(error);
  process.send?.({ failed: true });
  process.exit(1);
});
