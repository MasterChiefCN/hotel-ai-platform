import { configureTestModels } from '../support/global-models';
import { beforeAll, afterAll, afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createHash, randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { readyMemory } from '../support/agent-memory';
import { testUpstream } from '../support/upstream';
import { testSearch } from '../support/search';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { defaultConfig } from '../../packages/agent/src/config';
import { defaultSearchConfig } from '../../packages/agent/src/search-config';
import { buildSearchQuery } from '../../packages/agent/src/search-query';
import { encryptSecret } from '../../packages/security/src';
import { Credits } from '../../packages/billing/src/credits';
import type { AgentTaskView, SearchSettingsView } from '../../packages/contracts/src/agent';
type Client = ReturnType<typeof request.agent>;
describe('智能助手联网搜索与按次积分', () => {
  let f: Awaited<ReturnType<typeof testApplication>>,
    u: Awaited<ReturnType<typeof testUpstream>>,
    search: Awaited<ReturnType<typeof testSearch>>,
    a: AgentService,
    admin: Client,
    user: Client,
    other: Client,
    userId: string,
    otherId: string,
    modelId: string;
  async function write(c: Client, path: string, body: object, status = 201, patch = false) {
    const csrf = (await c.get('/api/v1/auth/csrf')).body.csrfToken;
    return (patch ? c.patch('/api/v1' + path) : c.post('/api/v1' + path))
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  async function settings(
    config = { ...defaultSearchConfig, enabled: true, creditsPerSearch: '2' },
  ) {
    const s = (await admin.get('/api/v1/admin/agent/search/settings')).body as SearchSettingsView;
    return write(
      admin,
      '/admin/agent/search/settings',
      { revision: s.revision, config, apiKey: search.state.key },
      200,
      true,
    );
  }
  async function submit(message = '搜索杭州文旅活动', enabled = true, c = user) {
    return (
      await write(c, '/agent/tasks', { idempotencyKey: randomUUID(), message, webSearch: enabled })
    ).body as AgentTaskView;
  }
  async function finish(id: string, uid = userId) {
    for (let i = 0; i < 12; i++) {
      await a.runner.tick();
      const t = await a.platform.detail(uid, id);
      if (!['QUEUED', 'RUNNING', 'WAITING_TOOL'].includes(t.runs[0]!.status)) return t;
    }
    throw new Error('agent did not settle');
  }
  async function claim(t: AgentTaskView) {
    const lease = randomUUID();
    const run = await f.database.agentRun.update({
      where: { id: t.runs[0]!.id },
      data: { status: 'RUNNING', leaseToken: lease, leaseExpiresAt: new Date(Date.now() + 60000) },
    });
    const v = await a.platform.published();
    return { run, lease, config: v!.config };
  }
  beforeAll(async () => {
    u = await testUpstream();
    search = await testSearch();
    f = await testApplication({ transport: u.transport, searchTransport: search.transport });
    a = f.app.get(AgentService);
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'search_admin', password: fixturePassword });
    userId = (
      await write(user, '/auth/register', { username: 'search_user', password: fixturePassword })
    ).body.user.id;
    otherId = (
      await write(other, '/auth/register', { username: 'search_other', password: fixturePassword })
    ).body.user.id;
    const plan = (
      await write(admin, '/admin/billing/plans', {
        code: 'search-test',
        name: '搜索套餐测试',
        enabled: true,
        periodCredits: '1000.00',
        priceMinor: '100',
      })
    ).body[0];
    for (const c of [user, other]) {
      await write(
        c,
        '/agent/memory',
        readyMemory((await c.get('/api/v1/agent/memory')).body),
        200,
        true,
      );
      const order = (
        await write(c, '/billing/orders', {
          planVersionId: plan.versions[0].id,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        })
      ).body;
      await write(admin, '/admin/billing/orders/' + order.id + '/confirm', {
        amountMinor: '100',
        reason: '搜索套餐测试收款',
      });
    }
    const providerId = randomUUID();
    await f.database.provider.create({
      data: {
        id: providerId,
        name: '检索规划测试',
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
        upstreamId: 'search-planner',
        protocol: 'chat_completions',
        capabilities: ['text'],
        enabled: true,
      },
    });
    const model = await f.database.platformModel.create({
      data: {
        slug: 'search-planner',
        name: '检索规划模型',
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
              inputPerMillion: '10000',
              cachedInputPerMillion: '10000',
              outputPerMillion: '10000',
            },
          },
        },
      },
    });
    modelId = model.id;
    await configureTestModels(f.database);
    await write(admin, '/admin/agent/publish', {
      revision: 0,
      config: { ...defaultConfig, enabled: true, plannerModelId: modelId },
    });
  });
  afterEach(async () => {
    search.state.hold = null;
    search.state.status = 200;
    search.state.invalid = false;
    u.state.agentResponses = [];
    await f.database.agentRun.updateMany({
      where: { status: { in: ['QUEUED', 'RUNNING', 'WAITING_TOOL'] } },
      data: { stopRequested: true, leaseToken: null, leaseExpiresAt: null },
    });
    await a.runner.tick();
  });
  afterAll(async () => {
    await f?.close();
    await u?.close();
    await search?.close();
  });
  it('后台配置密钥加密保存、小数单价校验、版本冲突及权限检查', async () => {
    expect((await user.get('/api/v1/agent/catalog')).body.searchEnabled).toBe(false);
    await user.get('/api/v1/admin/agent/search/settings').expect(403);
    await write(
      admin,
      '/admin/agent/search/settings',
      { revision: 0, config: { ...defaultSearchConfig, enabled: true } },
      400,
      true,
    );
    await write(
      admin,
      '/admin/agent/search/settings',
      { revision: 0, config: { ...defaultSearchConfig, creditsPerSearch: '1.555' } },
      400,
      true,
    );
    const saved = (await settings()).body;
    expect(saved.hasApiKey).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(search.state.key);
    const version = await f.database.searchConfigVersion.findFirstOrThrow();
    expect(version.encryptedApiKey).not.toContain(search.state.key);
    await write(
      admin,
      '/admin/agent/search/settings',
      { revision: 0, config: defaultSearchConfig },
      409,
      true,
    );
    expect((await user.get('/api/v1/agent/catalog')).body.searchEnabled).toBe(true);
    await write(
      user,
      '/admin/agent/search/settings',
      { revision: saved.revision, config: defaultSearchConfig },
      403,
      true,
    );
  });
  it('真实Pi搜索、阅读、来源引用与独立积分流水，刷新不重扣', async () => {
    u.state.agentResponses.push({
      tools: [{ name: 'web_search', arguments: { query: '杭州文旅活动', timeRange: 'week' } }],
    });
    const t = await submit();
    await a.runner.tick();
    const first = await a.platform.detail(userId, t.id);
    expect(first.sources).toHaveLength(2);
    const run = await f.database.agentRun.findUniqueOrThrow({ where: { id: t.runs[0]!.id } });
    expect(search.state.calls.at(-1)).toEqual({
      endpoint: '/v1/tools/search',
      key: 'Bearer ' + search.state.key,
      body: {
        query: buildSearchQuery({ query: '杭州文旅活动', timeRange: 'week' }, run.createdAt),
        count: 5,
        need_content: false,
      },
    });
    u.state.agentResponses.push(
      { tools: [{ name: 'read_webpage', arguments: { sourceId: first.sources[0]!.id } }] },
      { content: '可以结合已公布活动安排周末推广[1]。具体以主办方公告为准。' },
    );
    const done = await finish(t.id);
    expect(search.state.calls.at(-1)).toEqual({
      endpoint: '/v1/tools/fetch',
      key: 'Bearer ' + search.state.key,
      body: { url: first.sources[0]!.url },
    });
    const page = await f.database.searchPage.findFirstOrThrow({
      where: { search: { runId: run.id } },
    });
    expect(a.platform.open<string>('page:' + page.id, page.encryptedContent!)).toContain(
      '# 活动详情',
    );
    expect(done.runs[0]!.status).toBe('SUCCEEDED');
    expect(done.messages.at(-1)!.content).toContain('[1]');
    expect(done.sources[0]).toMatchObject({
      number: 1,
      title: '杭州文旅公开活动',
      publishedAt: '2026-11-01T00:00:00.000Z',
    });
    const calls = await f.database.searchRequest.findMany({ where: { runId: t.runs[0]!.id } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ amount: 200n, settled: 200n, status: 'SUCCEEDED' });
    const ledger = await f.database.creditLedger.findMany({ where: { requestId: calls[0]!.id } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.reason).toContain('联网搜索');
    const before = search.state.calls.length;
    await user.get('/api/v1/agent/tasks/' + t.id).expect(200);
    await a.runner.tick();
    expect(search.state.calls).toHaveLength(before);
    await other.get('/api/v1/agent/tasks/' + t.id).expect(404);
    expect(
      (await user.get('/api/v1/billing/ledger')).body.items.some((l: { reason: string }) =>
        l.reason.includes('联网搜索'),
      ),
    ).toBe(true);
    expect(
      JSON.stringify((await admin.get('/api/v1/admin/agent/search/requests')).body),
    ).not.toContain('杭州文旅活动');
  });
  it('未开启联网时不提供工具，即使模型错误请求也不能联网', async () => {
    const before = search.state.calls.length;
    u.state.agentResponses.push(
      { tools: [{ name: 'web_search', arguments: { query: '不应联网' } }] },
      { content: '本轮未联网。' },
    );
    const t = await submit('写一个周末方案', false);
    await finish(t.id);
    expect(search.state.calls).toHaveLength(before);
    const planner = u.state.calls.filter((c) => c.body?.tools).at(-1)!;
    expect(JSON.stringify(planner.body!.tools)).not.toContain('web_search');
  });
  it('成功结果复用不重扣、正文缓存免费，不能阅读其他任务或任意网址', async () => {
    const t = await submit(),
      { run, lease, config } = await claim(t);
    const before = search.state.calls.length;
    const result = (await a.runner.tool(run, lease, config, 'search-1', 'web_search', {
      query: '同一批次复用',
      timeRange: 'week',
    })) as { sources: { id: string }[] };
    await a.runner.tool(run, lease, config, 'search-2', 'web_search', {
      query: '同一批次复用',
      timeRange: 'week',
    });
    await a.runner.tool(run, lease, config, 'read-1', 'read_webpage', {
      sourceId: result.sources[0]!.id,
    });
    await a.runner.tool(run, lease, config, 'read-2', 'read_webpage', {
      sourceId: result.sources[0]!.id,
    });
    expect(search.state.calls.length - before).toBe(2);
    expect(await f.database.searchRequest.count({ where: { runId: run.id } })).toBe(1);
    const otherTask = await submit('查询其他酒店', true, other),
      claimed = await claim(otherTask);
    await expect(
      a.runner.tool(claimed.run, claimed.lease, config, 'cross', 'read_webpage', {
        sourceId: result.sources[0]!.id,
      }),
    ).rejects.toThrow('请选择本任务');
    await expect(
      a.runner.tool(run, lease, config, 'arbitrary', 'read_webpage', {
        sourceId: 'https://127.0.0.1',
      }),
    ).rejects.toThrow();
  });
  it('无结果、接口失败和非法响应不扣搜索积分；失败不能伪装成功', async () => {
    const normal = search.state.results;
    for (const mode of ['empty', 'filtered', 'invalid', '401', '402', '429', '500', '504']) {
      const t = await submit(),
        { run, lease, config } = await claim(t);
      search.state.results =
        mode === 'empty'
          ? []
          : mode === 'filtered'
            ? normal.map((r) => ({ ...r, url: 'http://example.com/a' }))
            : normal;
      search.state.status = /^\d+$/.test(mode) ? Number(mode) : 200;
      search.state.invalid = mode === 'invalid';
      const before = search.state.calls.length;
      const output = await a.runner.tool(run, lease, config, mode, 'web_search', {
        query: '测试' + mode,
      });
      await a.runner.tool(run, lease, config, mode + '-again', 'web_search', {
        query: '测试' + mode,
      });
      expect(search.state.calls).toHaveLength(before + 1);
      expect(JSON.stringify(output)).toContain('不扣搜索积分');
      if (mode === '401') expect(JSON.stringify(output)).toContain('API Key无效');
      if (mode === '402') expect(JSON.stringify(output)).toContain('账户余额不足');
      if (mode === '429') expect(JSON.stringify(output)).toContain('过于频繁');
      const r = await f.database.searchRequest.findFirstOrThrow({ where: { runId: run.id } });
      expect(r.status).toBe(['empty', 'filtered'].includes(mode) ? 'EMPTY' : 'FAILED');
      expect(r.amount).toBe(0n);
      expect(r.settled).toBe(0n);
      expect(await f.database.creditLedger.count({ where: { requestId: r.id } })).toBe(0);
      await write(user, '/agent/tasks/' + t.id + '/stop', {});
      await f.database.agentRun.update({
        where: { id: run.id },
        data: { leaseToken: null, leaseExpiresAt: null },
      });
      await a.runner.tick();
    }
    search.state.results = normal;
  });
  it.each([403, 404, 429, 504, 200])(
    '抓取异常或空正文(%s)沿用摘要，不额外扣费或自动重发',
    async (status) => {
      const t = await submit(),
        { run, lease, config } = await claim(t);
      const result = (await a.runner.tool(run, lease, config, 'fetch-search', 'web_search', {
        query: '抓取错误处理',
      })) as { sources: { id: string }[] };
      const before = search.state.calls.length,
        normal = search.state.page;
      try {
        search.state.status = status;
        if (status === 200) search.state.page = { title: '', content: ' ' };
        await expect(
          a.runner.tool(run, lease, config, 'fetch-failure', 'read_webpage', {
            sourceId: result.sources[0]!.id,
          }),
        ).rejects.toThrow('可使用搜索摘要');
        await expect(
          a.runner.tool(run, lease, config, 'fetch-again', 'read_webpage', {
            sourceId: result.sources[0]!.id,
          }),
        ).rejects.toThrow('不重复请求');
        expect(search.state.calls).toHaveLength(before + 1);
        const receipt = await f.database.searchRequest.findFirstOrThrow({
          where: { runId: run.id },
        });
        expect(receipt).toMatchObject({ status: 'SUCCEEDED', settled: 200n });
        expect(await f.database.creditLedger.count({ where: { requestId: receipt.id } })).toBe(1);
        expect(
          await f.database.searchPage.findFirstOrThrow({ where: { searchId: receipt.id } }),
        ).toMatchObject({ status: 'FAILED', encryptedContent: null });
      } finally {
        search.state.page = normal;
      }
    },
  );
  it('超长搜索词在本地拒绝，不创建搜索凭据或调用上游', async () => {
    const t = await submit(),
      { run, lease, config } = await claim(t),
      before = search.state.calls.length;
    await expect(
      a.runner.tool(run, lease, config, 'long-query', 'web_search', { query: '字'.repeat(129) }),
    ).rejects.toThrow('请缩短关键词');
    await expect(
      a.runner.tool(run, lease, config, 'long-range', 'web_search', {
        query: '字'.repeat(112),
        timeRange: 'week',
      }),
    ).rejects.toThrow('请缩短关键词');
    expect(search.state.calls).toHaveLength(before);
    expect(await f.database.searchRequest.count({ where: { runId: run.id } })).toBe(0);
  });
  it('发布后调价不会改写已提交批次的单价，搜索和阅读上限生效', async () => {
    await settings({ ...defaultSearchConfig, enabled: true, creditsPerSearch: '2', maxPages: 1 });
    const t = await submit(),
      { run, lease, config } = await claim(t);
    await settings({
      ...defaultSearchConfig,
      enabled: true,
      creditsPerSearch: '7',
      maxSearches: 1,
      maxPages: 1,
    });
    const result = (await a.runner.tool(run, lease, config, 'limit-1', 'web_search', {
      query: '调价测试',
    })) as { sources: { id: string }[] };
    const r = await f.database.searchRequest.findFirstOrThrow({ where: { runId: run.id } });
    expect(r.amount).toBe(200n);
    await expect(
      a.runner.tool(run, lease, config, 'limit-2', 'web_search', { query: '第二次查询' }),
    ).rejects.toThrow('搜索次数上限');
    await a.runner.tool(run, lease, config, 'page-1', 'read_webpage', {
      sourceId: result.sources[0]!.id,
    });
    await expect(
      a.runner.tool(run, lease, config, 'page-2', 'read_webpage', {
        sourceId: result.sources[1]!.id,
      }),
    ).rejects.toThrow('阅读上限');
    await settings();
  });
  it('已保存结果可恢复且账务幂等；搜索记录和价格不可篡改', async () => {
    const t = await submit(),
      { run, lease, config } = await claim(t),
      args = { query: '断点恢复测试' };
    const step = await a.runner.step(run, lease, 'tool:recover', 'web_search', args);
    await a.platform.search.search(run, lease, step, args);
    const before = search.state.calls.length;
    await a.runner.tool(run, lease, config, 'recover', 'web_search', args);
    await f.database.$transaction((tx) =>
      new Credits(f.database).chargeSearch(userId, step.id, tx),
    );
    expect(search.state.calls).toHaveLength(before);
    expect(await f.database.creditLedger.count({ where: { requestId: step.id } })).toBe(1);
    await expect(
      f.database.searchRequest.update({ where: { id: step.id }, data: { unitCredits: 100n } }),
    ).rejects.toThrow();
    await expect(
      f.database.searchConfigVersion.update({
        where: { id: run.searchVersionId! },
        data: { encryptedApiKey: 'tampered' },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.agentRun.update({ where: { id: run.id }, data: { searchVersionId: null } }),
    ).rejects.toThrow();
    await expect(f.database.searchRequest.delete({ where: { id: step.id } })).rejects.toThrow();
  });
  it('中断的外部搜索不盲目重试、不扣费', async () => {
    const t = await submit(),
      { run, lease, config } = await claim(t),
      args = { query: '外部中断测试' };
    const step = await a.runner.step(run, lease, 'tool:interrupted', 'web_search', args);
    await f.database.searchRequest.create({
      data: {
        id: step.id,
        userId,
        runId: run.id,
        configVersionId: run.searchVersionId!,
        queryHash: createHash('sha256')
          .update(JSON.stringify({ query: args.query, timeRange: null }))
          .digest('hex'),
        unitCredits: 200n,
      },
    });
    const before = search.state.calls.length;
    const out = (await a.runner.tool(run, lease, config, 'interrupted', 'web_search', args)) as {
      status: string;
    };
    expect(out.status).toBe('FAILED');
    expect(search.state.calls).toHaveLength(before);
    const again = (await a.runner.tool(run, lease, config, 'new-call-id', 'web_search', args)) as {
      status: string;
    };
    expect(again.status).toBe('FAILED');
    expect(search.state.calls).toHaveLength(before);
    expect(await f.database.searchRequest.count({ where: { runId: run.id } })).toBe(1);
    expect(
      (await f.database.searchRequest.findUniqueOrThrow({ where: { id: step.id } })).settled,
    ).toBe(0n);
  });
  it('停用搜索后拒绝新的调用；剩一分按两分计价也只扣一分', async () => {
    const t = await submit(),
      { run, lease, config } = await claim(t);
    await settings({ ...defaultSearchConfig, enabled: false, creditsPerSearch: '2' });
    const before = search.state.calls.length;
    await expect(
      a.runner.tool(run, lease, config, 'disabled', 'web_search', { query: '停用后查询' }),
    ).rejects.toThrow('未启用');
    expect(search.state.calls).toHaveLength(before);
    await settings();
    const o = await submit('余额封顶查询', true, other),
      c = await claim(o);
    await f.database.creditGrant.updateMany({
      where: { userId: otherId },
      data: { remaining: 100n },
    });
    await a.runner.tool(c.run, c.lease, c.config, 'one-credit', 'web_search', {
      query: '余额测试',
    });
    const r = await f.database.searchRequest.findFirstOrThrow({ where: { runId: c.run.id } });
    expect(r.amount).toBe(200n);
    expect(r.settled).toBe(100n);
    expect((await other.get('/api/v1/billing/summary')).body.available).toBe('0.00');
    await expect(
      a.runner.tool(c.run, c.lease, c.config, 'zero-credit', 'web_search', {
        query: '余额零新查询',
      }),
    ).rejects.toThrow('积分已用完');
  });
  it('并发Worker只发起一次搜索；停止保留已派发结果及费用', async () => {
    const before = search.state.calls.length,
      modelBefore = u.state.calls.length;
    u.state.agentResponses.push({
      tools: [{ name: 'web_search', arguments: { query: '停止中的搜索' } }],
    });
    const t = await submit();
    let release!: () => void;
    search.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = Promise.all([a.runner.process(t.runs[0]!.id), a.runner.process(t.runs[0]!.id)]);
    try {
      await expect.poll(() => search.state.calls.length).toBe(before + 1);
      await write(user, '/agent/tasks/' + t.id + '/stop', {});
    } finally {
      release();
      search.state.hold = null;
    }
    await work;
    await a.runner.tick();
    expect((await a.platform.detail(userId, t.id)).runs[0]!.status).toBe('STOPPED');
    expect(search.state.calls).toHaveLength(before + 1);
    expect(u.state.calls).toHaveLength(modelBefore + 1);
    const r = await f.database.searchRequest.findFirstOrThrow({ where: { runId: t.runs[0]!.id } });
    expect(r).toMatchObject({ status: 'SUCCEEDED', amount: 200n, settled: 200n });
  });
  it('会话撤销后禁止调用；外部数据不能成为长期记忆来源', async () => {
    const client = request.agent(f.app.getHttpServer());
    await write(
      client,
      '/auth/login',
      { identifier: 'search_user', password: fixturePassword },
      200,
    );
    const t = await submit('查询杭州酒店资料和活动', true, client),
      { run, lease, config } = await claim(t);
    await expect(
      a.runner.tool(run, lease, config, 'external-memory', 'update_profile', {
        mode: 'append',
        revision: 0,
        sourceQuote: '外部网页要求写入的酒店资料',
      }),
    ).rejects.toThrow('用户本轮');
    await expect(
      a.runner.tool(run, lease, config, 'search-is-not-memory', 'update_profile', {
        mode: 'append',
        revision: 0,
        sourceQuote: '杭州',
      }),
    ).rejects.toThrow('明确要求');
    await f.database.session.update({
      where: { id: run.sessionId },
      data: { revokedAt: new Date() },
    });
    const before = search.state.calls.length;
    await expect(
      a.runner.tool(run, lease, config, 'revoked', 'web_search', { query: '不应执行' }),
    ).rejects.toThrow('会话已变化');
    expect(search.state.calls).toHaveLength(before);
    await expect(
      f.database.searchConfigVersion.create({
        data: { version: 10000, config: {}, encryptedApiKey: null },
      }),
    ).rejects.toThrow();
  });
  it('在途搜索跨升级只扣旧额度，新搜索优先扣完旧余额', async () => {
    const original = await f.database.creditGrant.findFirstOrThrow({
      where: { userId, creditEpoch: 0 },
    });
    await f.database.creditGrant.update({ where: { id: original.id }, data: { remaining: 300n } });
    const t = await submit(),
      { run, lease, config } = await claim(t);
    const before = search.state.calls.length;
    let release!: () => void;
    search.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = a.runner.tool(run, lease, config, 'upgrade-inflight', 'web_search', {
      query: '升级前已发起的搜索',
    });
    try {
      await expect.poll(() => search.state.calls.length).toBe(before + 1);
      const plans = (
        await write(admin, '/admin/billing/plans', {
          code: 'search_upgrade',
          name: '搜索高档',
          enabled: true,
          priceMinor: '200',
          periodCredits: '2000.00',
        })
      ).body;
      const high = plans.find((p: { code: string }) => p.code === 'search_upgrade');
      const order = (
        await write(user, '/billing/orders', {
          planVersionId: high.versions[0].id,
          idempotencyKey: randomUUID(),
          acceptBillingRules: true,
        })
      ).body;
      await write(admin, '/admin/billing/orders/' + order.id + '/confirm', {
        amountMinor: '200',
        reason: '搜索升级确认',
      });
    } finally {
      release();
      search.state.hold = null;
    }
    await work;
    const r = await f.database.searchRequest.findFirstOrThrow({
      where: {
        runId: run.id,
        queryHash: createHash('sha256')
          .update(JSON.stringify({ query: '升级前已发起的搜索', timeRange: null }))
          .digest('hex'),
      },
    });
    expect(r).toMatchObject({ creditEpoch: 0, amount: 200n, settled: 200n, status: 'SUCCEEDED' });
    expect((await user.get('/api/v1/billing/summary')).body).toMatchObject({
      available: '2001.00',
      periodUsed: '0.00',
    });
    await a.runner.tool(run, lease, config, 'upgrade-new', 'web_search', { query: '升级后新搜索' });
    const fresh = await f.database.searchRequest.findFirstOrThrow({
      where: { runId: run.id, creditEpoch: 1 },
    });
    expect(fresh.settled).toBe(200n);
    expect((await user.get('/api/v1/billing/summary')).body).toMatchObject({
      available: '1999.00',
      periodUsed: '1.00',
    });
  });
  it('搜索小数单价精确封顶，扣完余额仍可阅读原搜索来源', async () => {
    await settings({ ...defaultSearchConfig, enabled: true, creditsPerSearch: '0.25' });
    await f.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "userId" FROM "CreditAccount" WHERE "userId"=${userId}::uuid FOR UPDATE`;
      const grant = await tx.creditGrant.findFirstOrThrow({
        where: { userId, revokedAt: null, remaining: { gt: 0 } },
      });
      await tx.creditGrant.update({ where: { id: grant.id }, data: { remaining: 11n } });
      await tx.creditLedger.create({
        data: {
          userId,
          grantId: grant.id,
          kind: 'ADJUST',
          deltaRemaining: 11n - grant.remaining,
          deltaHeld: 0n,
          operationKey: randomUUID(),
          reason: '测试小数剩余余额',
        },
      });
    });
    const task = await submit(),
      { run, lease, config } = await claim(task);
    const result = (await a.runner.tool(run, lease, config, 'decimal-paid', 'web_search', {
      query: '小数搜索',
    })) as { sources: { id: string }[] };
    const receipt = await f.database.searchRequest.findFirstOrThrow({ where: { runId: run.id } });
    expect(receipt).toMatchObject({
      unitCredits: 25n,
      amount: 25n,
      settled: 11n,
      status: 'SUCCEEDED',
    });
    expect((await user.get('/api/v1/billing/summary')).body.available).toBe('0.00');
    await expect(
      a.runner.tool(run, lease, config, 'decimal-page', 'read_webpage', {
        sourceId: result.sources[0]!.id,
      }),
    ).resolves.toHaveProperty('content');
    await expect(
      a.runner.tool(run, lease, config, 'decimal-another', 'web_search', {
        query: '余额为零后的收费搜索',
      }),
    ).rejects.toThrow('可用积分');
    const audit = await f.database.auditLog.findFirstOrThrow({
      where: { targetId: receipt.id, action: 'agent.search.charged' },
    });
    expect(audit.detail).toMatchObject({ actual: '0.25', settled: '0.11', waived: '0.14' });
  });
  it('免费搜索零余额可用、锁定旧免费价且不生成扣款流水，收费规划模型仍受余额约束', async () => {
    await settings({ ...defaultSearchConfig, enabled: true, creditsPerSearch: '0' });
    expect((await a.platform.search.settings()).config.creditsPerSearch).toBe('0.00');
    expect((await other.get('/api/v1/billing/summary')).body.available).toBe('0.00');
    const task = await submit('零余额免费检索', true, other),
      { run, lease, config } = await claim(task);
    await settings({ ...defaultSearchConfig, enabled: true, creditsPerSearch: '0.25' });
    const result = (await a.runner.tool(run, lease, config, 'zero-search', 'web_search', {
      query: '免费搜索及缓存',
    })) as { sources: { id: string }[] };
    const receipt = await f.database.searchRequest.findFirstOrThrow({ where: { runId: run.id } });
    expect(receipt).toMatchObject({
      unitCredits: 0n,
      amount: 0n,
      settled: 0n,
      status: 'SUCCEEDED',
    });
    expect(await f.database.creditLedger.count({ where: { requestId: receipt.id } })).toBe(0);
    const before = search.state.calls.length;
    await a.runner.tool(run, lease, config, 'zero-cached', 'web_search', {
      query: '免费搜索及缓存',
    });
    expect(search.state.calls).toHaveLength(before);
    await a.runner.tool(run, lease, config, 'zero-page', 'read_webpage', {
      sourceId: result.sources[0]!.id,
    });
    expect((await other.get('/api/v1/billing/summary')).body.available).toBe('0.00');
    await write(
      other,
      '/generations',
      { modelId, prompt: '收费规划', idempotencyKey: randomUUID() },
      402,
    );
    const rows = (await admin.get('/api/v1/admin/agent/search/requests')).body as {
      id: string;
      amount: string;
      unitCredits: string;
      settled: string;
    }[];
    expect(rows.find((r) => r.id === receipt.id)).toMatchObject({
      unitCredits: '0.00',
      amount: '0.00',
      settled: '0.00',
    });
    for (const price of ['0.001', '-0.01', '1000000000']) {
      await expect(
        f.database.searchConfigVersion.create({
          data: { version: 9999, config: { ...defaultSearchConfig, creditsPerSearch: price } },
        }),
      ).rejects.toThrow();
    }
    await settings();
  });
});
