import { createHash, randomUUID } from 'node:crypto';
import { creditsString, parseCredits } from '../../contracts/src/credits';
import type { AgentRun, AgentStep, Prisma } from '@prisma/client';
import type { SearchConfig, SearchSettingsView, SearchSource } from '../../contracts/src/agent';
import { Credits, lockAccount, requireActiveSubscription } from '../../billing/src/credits';
import { UpstreamError } from '../../providers/src/transport';
import type { AgentPlatform } from './service';
import { fail, parse } from './service';
import { defaultSearchConfig, searchConfigSchema, searchSettingsSchema } from './search-config';
import { buildSearchQuery, type WebSearchInput } from './search-query';
import {
  DeepSeekSearchTransport,
  parseSearchResponse,
  parseFetchResponse,
  type SearchResult,
} from './search-transport';

type Tx = Prisma.TransactionClient;
function upstreamMessage(code: string | null) {
  switch (code?.replace(/^SEARCH_/, '')) {
    case 'HTTP_400':
      return 'DeepSeek请求参数无效，请调整搜索关键词';
    case 'HTTP_401':
      return 'DeepSeek API Key无效，请联系管理员检查联网搜索配置';
    case 'HTTP_402':
      return 'DeepSeek账户余额不足，请联系管理员充值';
    case 'HTTP_403':
      return '网页抓取被DeepSeek安全策略拒绝';
    case 'HTTP_404':
    case 'PAGE_UNAVAILABLE':
      return '未能取得可用网页正文';
    case 'HTTP_429':
      return 'DeepSeek请求过于频繁，请稍后发起新的请求';
    case 'HTTP_408':
    case 'HTTP_504':
    case 'TIMEOUT':
      return 'DeepSeek请求超时';
    case 'INVALID_RESPONSE':
      return 'DeepSeek返回格式无效';
    default:
      return '未取得可用联网结果';
  }
}
export class AgentSearch {
  constructor(
    readonly p: AgentPlatform,
    readonly transport = new DeepSeekSearchTransport(),
  ) {}
  async current(db: Tx | typeof this.p.db = this.p.db) {
    const s = await db.searchSettings.findUnique({
      where: { id: 'default' },
      include: { currentVersion: true },
    });
    return s
      ? {
          revision: s.revision,
          version: s.currentVersion,
          config: searchConfigSchema.parse(s.currentVersion.config),
        }
      : null;
  }
  async settings(): Promise<SearchSettingsView> {
    const s = await this.current();
    return {
      revision: s?.revision ?? 0,
      config: s?.config ?? defaultSearchConfig,
      hasApiKey: !!s?.version.encryptedApiKey,
    };
  }
  async recover(run: AgentRun, lease: string) {
    await this.p.db.$transaction(async (tx) => {
      await lockAccount(tx, run.userId);
      if (!(await tx.agentRun.findFirst({ where: { id: run.id, leaseToken: lease } })))
        fail('执行权已变化', 409);
      const pending = await tx.agentStep.findMany({
        where: { runId: run.id, status: 'PENDING', name: { in: ['web_search', 'read_webpage'] } },
      });
      for (const s of pending) {
        let interrupted: boolean;
        if (s.name === 'web_search') {
          const result = await tx.searchRequest.updateMany({
            where: { id: s.id, status: 'RUNNING' },
            data: { status: 'FAILED', completedAt: new Date(), errorCode: 'SEARCH_INTERRUPTED' },
          });
          interrupted = !!result.count;
        } else {
          const input = this.p.open<{ sourceId: string }>(s.id, s.encryptedInput),
            [id, index] = input.sourceId.split(':');
          const result = await tx.searchPage.updateMany({
            where: {
              searchId: id,
              sourceIndex: Number(index),
              userId: run.userId,
              status: 'RUNNING',
            },
            data: { status: 'FAILED', completedAt: new Date() },
          });
          interrupted = !!result.count;
        }
        if (interrupted)
          await tx.agentStep.update({
            where: { id: s.id },
            data: {
              status: 'FAILED',
              errorCode: 'SEARCH_INTERRUPTED',
              encryptedOutput: this.p.seal(s.id, {
                status: 'FAILED',
                message: '联网请求中断，未保存结果，不重复请求、不扣搜索积分',
              }),
            },
          });
      }
    });
  }
  async save(userId: string, sessionId: string, body: unknown) {
    const q = parse(searchSettingsSchema, body);
    if (q.clearApiKey && q.apiKey) fail('清除和填写密钥不能同时进行');
    await this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, userId, sessionId, true);
      await lockAccount(tx, userId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(715023)`;
      const old = await this.current(tx);
      if ((old?.revision ?? 0) !== q.revision) fail('搜索配置已更新，请刷新', 409);
      const key = q.clearApiKey
        ? ''
        : q.apiKey ||
          (old?.version.encryptedApiKey
            ? this.p.open<string>('search-key:' + old.version.id, old.version.encryptedApiKey)
            : '');
      if (q.config.enabled && !key) fail('启用前请配置 DeepSeek API Key');
      const id = randomUUID();
      await tx.searchConfigVersion.create({
        data: {
          id,
          version: (await tx.searchConfigVersion.count()) + 1,
          config: q.config as unknown as Prisma.InputJsonValue,
          encryptedApiKey: key ? this.p.seal('search-key:' + id, key) : null,
        },
      });
      await tx.searchSettings.upsert({
        where: { id: 'default' },
        create: { currentVersionId: id },
        update: { currentVersionId: id, revision: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'agent.search.config.saved',
          targetType: 'SearchSettings',
          targetId: 'default',
          detail: { enabled: q.config.enabled, versionId: id },
        },
      });
    });
    return this.settings();
  }
  async policy(
    tx: Tx,
    run: AgentRun,
    tool: 'web_search' | 'read_webpage',
  ): Promise<{ id: string; config: SearchConfig; key: string }> {
    await requireActiveSubscription(tx, run.userId);
    const agent = await this.p.published(tx);
    if (!agent?.config.tools.includes(tool)) fail('此工具已停用', 409);
    const current = await this.current(tx),
      version = run.searchVersionId
        ? await tx.searchConfigVersion.findUnique({ where: { id: run.searchVersionId } })
        : null;
    if (!current?.config.enabled || !version?.encryptedApiKey) fail('联网搜索未启用', 409);
    const config = searchConfigSchema.parse(version.config);
    if (!config.enabled) fail('本批次没有联网权限', 403);
    return {
      id: version.id,
      config: {
        ...config,
        maxSearches: Math.min(config.maxSearches, current.config.maxSearches),
        maxPages: Math.min(config.maxPages, current.config.maxPages),
      },
      key: this.p.open<string>('search-key:' + version.id, version.encryptedApiKey),
    };
  }
  async sources(userId: string, taskId: string): Promise<SearchSource[]> {
    const rows = await this.p.db.searchRequest.findMany({
      where: { userId, status: 'SUCCEEDED', step: { run: { taskId, userId } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 300,
    });
    const items: SearchSource[] = [];
    for (const r of rows.reverse()) {
      const results = this.p.open<SearchResult[]>('search:' + r.id, r.encryptedResult!);
      for (const [i, s] of results.entries())
        items.push({
          id: r.id + ':' + i,
          number: r.sourceStart + i + 1,
          title: s.title,
          url: s.url,
          publishedAt: s.publishedAt,
          retrievedAt: r.completedAt!.toISOString(),
        });
    }
    return items;
  }
  private async result(run: AgentRun, id: string, cached = false) {
    const r = await this.p.db.searchRequest.findFirstOrThrow({
      where: { id, userId: run.userId, step: { run: { taskId: run.taskId } } },
    });
    if (r.status !== 'SUCCEEDED')
      return {
        status: r.status,
        message: upstreamMessage(r.errorCode) + '，本次不扣搜索积分',
        sources: [],
      };
    const content = this.p.open<SearchResult[]>('search:' + id, r.encryptedResult!);
    const sources = content.map((s, i) => ({
      id: id + ':' + i,
      number: r.sourceStart + i + 1,
      title: s.title,
      url: s.url,
      publishedAt: s.publishedAt,
      retrievedAt: r.completedAt!.toISOString(),
    }));
    return {
      status: 'SUCCEEDED',
      cached,
      untrustedExternalData: true,
      sources: sources.map((s, i) => ({ ...s, content: content[i]!.content })),
    };
  }
  private async available(tx: Tx, userId: string) {
    const now = new Date();
    const grants = await tx.creditGrant.findMany({
      where: {
        userId,
        revokedAt: null,
        validFrom: { lte: now },
        expiresAt: { gt: now },
        remaining: { gt: 0 },
      },
    });
    if (grants.reduce((sum, g) => sum + g.remaining - g.held, 0n) <= 0n)
      fail('可用积分已用完', 402);
  }
  async search(run: AgentRun, lease: string, step: AgentStep, args: WebSearchInput) {
    const query = buildSearchQuery(args, run.createdAt);
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          query: query.toLowerCase(),
          timeRange: args.timeRange ?? null,
        }),
      )
      .digest('hex');
    const prepared = await this.p.write(run, lease, async (tx) => {
      const old = await tx.searchRequest.findUnique({ where: { id: step.id } });
      if (old) return { existing: old.id };
      const policy = await this.policy(tx, run, 'web_search');
      // Changing a tool-call ID must not turn an interrupted/failed query into an automatic retry.
      const prior = await tx.searchRequest.findFirst({
        where: { runId: run.id, queryHash: hash, status: { in: ['RUNNING', 'FAILED', 'EMPTY'] } },
      });
      if (prior) return { existing: prior.id };
      const cached = await tx.searchRequest.findFirst({
        where: {
          userId: run.userId,
          configVersionId: policy.id,
          queryHash: hash,
          status: 'SUCCEEDED',
          createdAt: { gt: new Date(Date.now() - 300000) },
          step: { run: { taskId: run.taskId } },
        },
      });
      if (cached) return { existing: cached.id, cached: true };
      if ((await tx.searchRequest.count({ where: { runId: run.id } })) >= policy.config.maxSearches)
        fail('已达到本批次搜索次数上限', 429);
      const creditEpoch = await lockAccount(tx, run.userId);
      if (parseCredits(policy.config.creditsPerSearch) > 0n) await this.available(tx, run.userId);
      const sourceStart =
        5 *
        (await tx.searchRequest.count({
          where: { userId: run.userId, step: { run: { taskId: run.taskId } } },
        }));
      await tx.searchRequest.create({
        data: {
          id: step.id,
          creditEpoch,
          runId: run.id,
          userId: run.userId,
          configVersionId: policy.id,
          queryHash: hash,
          sourceStart,
          unitCredits: parseCredits(policy.config.creditsPerSearch),
        },
      });
      await this.p.touch(tx, run.taskId);
      return { policy };
    });
    if (prepared.existing) {
      // A persisted RUNNING call has an unknown transport outcome. Never resend it.
      await this.p.db.$transaction(async (tx) => {
        await lockAccount(tx, run.userId);
        await tx.searchRequest.updateMany({
          where: { id: prepared.existing, status: 'RUNNING' },
          data: { status: 'FAILED', errorCode: 'SEARCH_INTERRUPTED', completedAt: new Date() },
        });
      });
      return this.result(run, prepared.existing, prepared.cached);
    }
    let results: SearchResult[] = [],
      errorCode: string | null = null;
    try {
      const raw = await this.transport.call('search', prepared.policy!.key, {
        query,
        count: 5,
        need_content: false,
      });
      results = parseSearchResponse(raw);
    } catch (e) {
      errorCode = e instanceof UpstreamError ? 'SEARCH_' + e.code : 'SEARCH_FAILED';
    }
    // Completion/charging is atomic and allowed after stop; it starts no further work.
    await this.p.db.$transaction(
      async (tx) => {
        await lockAccount(tx, run.userId);
        const r = await tx.searchRequest.findUniqueOrThrow({ where: { id: step.id } });
        if (r.status !== 'RUNNING') return;
        await tx.searchRequest.update({
          where: { id: r.id },
          data: { encryptedResult: this.p.seal('search:' + r.id, results) },
        });
        if (results.length) {
          const receipt = await new Credits(this.p.db).chargeSearch(run.userId, r.id, tx);
          await tx.auditLog.create({
            data: {
              actorId: run.userId,
              action: 'agent.search.charged',
              targetType: 'SearchRequest',
              targetId: r.id,
              detail: {
                versionId: r.configVersionId,
                actual: creditsString(receipt.amount),
                settled: creditsString(receipt.settled),
                waived: creditsString(receipt.amount - receipt.settled),
              },
            },
          });
        } else
          await tx.searchRequest.update({
            where: { id: r.id },
            data: { status: errorCode ? 'FAILED' : 'EMPTY', errorCode, completedAt: new Date() },
          });
        await this.p.touch(tx, run.taskId);
      },
      { timeout: 10000 },
    );
    return this.result(run, step.id);
  }
  async read(run: AgentRun, lease: string, sourceId: string) {
    const [searchId, index] = sourceId.split(':'),
      sourceIndex = Number(index);
    const prepared = await this.p.write(run, lease, async (tx) => {
      const policy = await this.policy(tx, run, 'read_webpage');
      const search = await tx.searchRequest.findFirst({
        where: {
          id: searchId,
          userId: run.userId,
          status: 'SUCCEEDED',
          step: { run: { taskId: run.taskId } },
        },
      });
      if (!search) fail('请选择本任务已有的搜索来源', 404);
      const source = this.p.open<SearchResult[]>('search:' + search.id, search.encryptedResult!)[
        sourceIndex
      ];
      if (!source) fail('来源不存在', 404);
      const old = await tx.searchPage.findUnique({
        where: { searchId_sourceIndex: { searchId: search.id, sourceIndex } },
      });
      if (old) return { old, source };
      const original = await tx.searchConfigVersion.findUniqueOrThrow({
        where: { id: search.configVersionId },
      });
      const limit = Math.min(
        policy.config.maxPages,
        searchConfigSchema.parse(original.config).maxPages,
      );
      if ((await tx.searchPage.count({ where: { searchId: search.id } })) >= limit)
        fail('已达到本次搜索的网页阅读上限', 429);
      // Reading a source is included in its original search price.
      await lockAccount(tx, run.userId);
      const page = await tx.searchPage.create({
        data: { searchId: search.id, userId: run.userId, sourceIndex },
      });
      return { page, source, policy };
    });
    if (prepared.old) {
      if (prepared.old.status === 'SUCCEEDED')
        return {
          sourceId,
          untrustedExternalData: true,
          content: this.p.open<string>('page:' + prepared.old.id, prepared.old.encryptedContent!),
        };
      fail('此网页未能读取，沿用搜索摘要，不重复请求');
    }
    let content = '',
      errorCode: string | null = null;
    try {
      content = parseFetchResponse(
        await this.transport.call('fetch', prepared.policy!.key, {
          url: prepared.source.url,
        }),
      );
    } catch (e) {
      errorCode = e instanceof UpstreamError ? e.code : 'NETWORK_ERROR';
    }
    const page = prepared.page!;
    await this.p.db.$transaction(async (tx) => {
      await lockAccount(tx, run.userId);
      await tx.searchPage.update({
        where: { id: page.id },
        data: {
          status: content ? 'SUCCEEDED' : 'FAILED',
          encryptedContent: content ? this.p.seal('page:' + page.id, content) : null,
          completedAt: new Date(),
        },
      });
      await this.p.touch(tx, run.taskId);
    });
    if (!content) fail(upstreamMessage(errorCode) + '，可使用搜索摘要并注明');
    return { sourceId, untrustedExternalData: true, content };
  }
}
