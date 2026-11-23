import { configureTestModels } from '../support/global-models';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { testApplication, fixturePassword } from '../support/application';
import { testUpstream } from '../support/upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { encryptSecret } from '../../packages/security/src';
import type { CreditRates } from '../../packages/contracts/src/channels';
import type { PlanView, OrderView, BillingSummary } from '../../packages/contracts/src/billing';
import { BILLING_PERIOD_MS } from '../../packages/contracts/src/subscription-policy';

type Client = ReturnType<typeof request.agent>;
const textRates = (input = '0', cached = '0', output = '0'): CreditRates => ({
  schemaVersion: 1,
  kind: 'text',
  inputPerMillion: input,
  cachedInputPerMillion: cached,
  outputPerMillion: output,
});
describe('零单价和两位小数积分的完整账务链', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let upstream: Awaited<ReturnType<typeof testUpstream>>;
  let admin: Client, providerId: string, engine: GenerationService['engine'];
  async function post(client: Client, path: string, body: object, status = 201) {
    const csrf = (await client.get('/api/v1/auth/csrf')).body.csrfToken;
    return client
      .post('/api/v1' + path)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  async function plan(quota: string, price = '100') {
    const code = 'decimal_' + randomUUID().slice(0, 8);
    const result = await post(admin, '/admin/billing/plans', {
      code,
      name: code,
      enabled: true,
      periodCredits: quota,
      priceMinor: price,
    });
    return (result.body as PlanView[]).find((p) => p.code === code)!;
  }
  async function buy(client: Client, p: PlanView) {
    const order = (
      await post(client, '/billing/orders', {
        planVersionId: p.versions[0]!.id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      })
    ).body as OrderView;
    await post(admin, `/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: p.versions[0]!.priceMinor,
      reason: '小数积分回归收款',
    });
    return order;
  }
  async function account(quota = '2.00') {
    const client = request.agent(f.app.getHttpServer());
    const userId = (
      await post(client, '/auth/register', {
        username: 'decimal_' + randomUUID().replaceAll('-', '').slice(0, 18),
        password: fixturePassword,
      })
    ).body.user.id as string;
    const p = await plan(quota);
    await buy(client, p);
    return { client, userId };
  }
  async function model(rates: CreditRates) {
    const providerModel = await f.database.providerModel.create({
      data: {
        providerId,
        upstreamId: randomUUID(),
        capabilities: [rates.kind],
        enabled: true,
        protocol: rates.kind === 'text' ? 'chat_completions' : 'images_generations',
      },
    });
    const model = await f.database.platformModel.create({
      data: {
        slug: 'decimal-' + randomUUID(),
        name: '小数测试',
        kind: rates.kind,
        enabled: true,
        routes: { create: { providerModelId: providerModel.id, enabled: true } },
        prices: {
          create: { version: 1, effectiveAt: new Date(Date.now() - 1000), creditRates: rates },
        },
      },
    });
    return model;
  }
  async function create(client: Client, modelId: string) {
    const model = await f.database.platformModel.findUniqueOrThrow({ where: { id: modelId } });
    await configureTestModels(
      f.database,
      model.kind === 'text' ? { textModelId: model.id } : { imageModelId: model.id },
    );
    return (
      await post(client, '/generations', {
        modelId,
        prompt: '酒店营销方案',
        idempotencyKey: randomUUID(),
      })
    ).body as { id: string };
  }
  async function summary(client: Client) {
    return (await client.get('/api/v1/billing/summary')).body as BillingSummary;
  }
  beforeAll(async () => {
    upstream = await testUpstream();
    f = await testApplication({ transport: upstream.transport });
    engine = f.app.get(GenerationService).engine;
    admin = request.agent(f.app.getHttpServer());
    await post(admin, '/auth/setup', { username: 'decimal_admin', password: fixturePassword });
    providerId = randomUUID();
    await f.database.provider.create({
      data: {
        id: providerId,
        name: '小数计费测试',
        baseUrl: 'https://api.example.com/v1',
        enabled: true,
        encryptedApiKey: encryptSecret(
          upstream.state.key,
          '1'.repeat(64),
          `provider:${providerId}:api-key:v1`,
        ),
      },
    });
  });
  afterAll(async () => {
    await f?.close();
    await upstream?.close();
  });

  it('后台费率接受免费和小数并规范化，套餐额度不能为零，价格版本不可改写', async () => {
    const m = await model(textRates());
    const priced = (
      await post(admin, `/admin/models/${m.id}/prices`, {
        effectiveAt: new Date().toISOString(),
        creditRates: textRates('0', '1.5', '0.01'),
      })
    ).body;
    expect(priced.creditRates).toMatchObject({
      inputPerMillion: '0.00',
      cachedInputPerMillion: '1.50',
      outputPerMillion: '0.01',
    });
    for (const price of ['-0.01', '0.001', '1e2', '', '92233720368547758.08']) {
      await post(
        admin,
        `/admin/models/${m.id}/prices`,
        {
          effectiveAt: new Date().toISOString(),
          creditRates: textRates(price),
        },
        400,
      );
    }
    for (const quota of ['0', '0.00', '1.555']) {
      await post(
        admin,
        '/admin/billing/plans',
        {
          code: 'invalid_' + randomUUID().slice(0, 8),
          name: '无效额度',
          enabled: true,
          periodCredits: quota,
          priceMinor: '100',
        },
        400,
      );
    }
    const p = await plan('1.5');
    expect(p.versions[0]!.periodCredits).toBe('1.50');
    expect(
      (await f.database.planVersion.findUniqueOrThrow({ where: { id: p.versions[0]!.id } }))
        .periodCredits,
    ).toBe(150n);
    await expect(
      f.database.modelPriceVersion.update({
        where: { id: priced.id },
        data: { creditRates: textRates() },
      }),
    ).rejects.toThrow();
  });
  it('余额为零可调用免费文本和图片，仍保留零结算并要求有效订阅', async () => {
    const { client, userId } = await account('0.01');
    const paid = await model({
      schemaVersion: 2,
      kind: 'image-generation',
      creditsPerImage: '0.01',
    });
    const spent = await create(client, paid.id);
    await engine.execute(spent.id);
    expect((await summary(client)).available).toBe('0.00');
    const freeText = await model(textRates());
    const freeImage = await model({
      schemaVersion: 2,
      kind: 'image-generation',
      creditsPerImage: '0.00',
    });
    for (const m of [freeText, freeImage]) {
      const r = await create(client, m.id);
      await engine.execute(r.id);
      expect(await engine.view(r.id, userId)).toMatchObject({
        status: 'SUCCEEDED',
        charged: '0.00',
        reserved: '0.00',
      });
      expect(
        await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: r.id } }),
      ).toMatchObject({ billingMode: 'POSTPAID', amount: 0n, settled: 0n });
      expect(await f.database.creditLedger.count({ where: { requestId: r.id } })).toBe(0);
    }
    await configureTestModels(
      f.database,
      paid.kind === 'text' ? { textModelId: paid.id } : { imageModelId: paid.id },
    );
    await post(
      client,
      '/generations',
      { modelId: paid.id, prompt: '收费', idempotencyKey: randomUUID() },
      402,
    );
    const noSubscription = request.agent(f.app.getHttpServer());
    await post(noSubscription, '/auth/register', {
      username: 'unsub_' + randomUUID().slice(0, 8),
      password: fixturePassword,
    });
    await post(
      noSubscription,
      '/generations',
      { modelId: freeText.id, prompt: '免费', idempotencyKey: randomUUID() },
      402,
    );
  });
  it('文本整次请求只取整到 0.01 一次，重复执行不扣两次，流水与余额精确一致', async () => {
    const { client, userId } = await account('0.05');
    const m = await model(textRates('500', '250', '1000'));
    for (let i = 0; i < 3; i++) {
      const r = await create(client, m.id);
      await engine.execute(r.id);
      await engine.execute(r.id);
      // (8*500 + 2*250 + 4*1000)/1,000,000 = 0.0085 -> 0.01.
      expect(await engine.view(r.id, userId)).toMatchObject({
        charged: '0.01',
        status: 'SUCCEEDED',
      });
      expect(await f.database.creditLedger.count({ where: { requestId: r.id } })).toBe(1);
    }
    expect(await summary(client)).toMatchObject({
      available: '0.02',
      periodUsed: '0.03',
      held: '0.00',
    });
    const rows = (await client.get('/api/v1/billing/ledger')).body.items as {
      deltaRemaining: string;
    }[];
    expect(rows.filter((r) => r.deltaRemaining === '-0.01')).toHaveLength(3);
  });
  it('图片小数费用封顶于余额，计价、实扣、免收及失败补偿使用同一单位', async () => {
    const { client, userId } = await account('0.80');
    const m = await model({ schemaVersion: 2, kind: 'image-generation', creditsPerImage: '1.25' });
    const r = await create(client, m.id);
    await engine.execute(r.id);
    expect(
      await f.database.creditReservation.findUniqueOrThrow({ where: { requestId: r.id } }),
    ).toMatchObject({ amount: 125n, settled: 80n });
    const audit = await f.database.auditLog.findFirstOrThrow({
      where: { targetId: r.id, action: 'generation.finished' },
    });
    expect(audit.detail).toMatchObject({
      actualCredits: '1.25',
      chargedCredits: '0.80',
      waivedCredits: '0.45',
    });
    await f.database.aiRequest.update({ where: { id: r.id }, data: { status: 'FAILED' } });
    await engine.resolveFailures(userId);
    await engine.resolveFailures(userId);
    expect(await summary(client)).toMatchObject({ available: '0.80', periodUsed: '0.00' });
    expect(await engine.view(r.id, userId)).toMatchObject({ charged: '0.00' });
    expect(
      await f.database.creditLedger.count({ where: { requestId: r.id, kind: 'ADJUST' } }),
    ).toBe(1);
  });
  it('排队免费任务锁定旧价，新收费版本不追收；订阅到期后免费任务也不能执行', async () => {
    const { client, userId } = await account('0.01');
    const m = await model(textRates());
    const r = await create(client, m.id);
    await post(admin, `/admin/models/${m.id}/prices`, {
      effectiveAt: new Date().toISOString(),
      creditRates: textRates('1000000', '1000000', '1000000'),
    });
    await engine.execute(r.id);
    expect(await engine.view(r.id, userId)).toMatchObject({ charged: '0.00', status: 'SUCCEEDED' });
    const free = await model(textRates());
    const end = new Date(Date.now() + 1000),
      start = new Date(end.getTime() - BILLING_PERIOD_MS);
    await f.database.$transaction(async (tx) => {
      const period = await tx.subscriptionPeriod.findFirstOrThrow({ where: { userId } });
      await tx.subscriptionPeriod.update({
        where: { id: period.id },
        data: { startsAt: start, endsAt: end },
      });
      await tx.creditGrant.updateMany({
        where: { periodId: period.id },
        data: { validFrom: start, expiresAt: end },
      });
      await tx.subscription.update({
        where: { id: period.subscriptionId },
        data: { startedAt: start, paidThrough: end },
      });
    });
    const queued = await create(client, free.id),
      before = upstream.state.calls.length;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(end.getTime() + 1));
    try {
      await engine.execute(queued.id);
      expect((await engine.view(queued.id, userId)).status).toBe('FAILED');
      expect(upstream.state.calls).toHaveLength(before);
    } finally {
      vi.useRealTimers();
    }
  });
  it('并发小数扣费不会超扣，重复结算保持原实扣', async () => {
    const { client, userId } = await account('0.05');
    const m = await model({ schemaVersion: 2, kind: 'image-generation', creditsPerImage: '0.03' });
    const a = await create(client, m.id),
      b = await create(client, m.id);
    await Promise.all([engine.execute(a.id), engine.execute(b.id)]);
    const receipts = await f.database.creditReservation.findMany({ where: { userId } });
    expect(receipts.map((r) => r.settled).sort()).toEqual([2n, 3n]);
    expect(await summary(client)).toMatchObject({ available: '0.00', periodUsed: '0.05' });
    for (const r of receipts) {
      const replay = await f.database.$transaction((tx) =>
        engine.credits.charge(userId, r.requestId, 3n, tx),
      );
      expect(replay.settled).toBe(r.settled);
    }
    expect(await f.database.creditLedger.count({ where: { userId, kind: 'SETTLE' } })).toBe(2);
  });
  it('人工核对接受两位小数，实际扣费与后台回执一致，非法精度拒绝', async () => {
    const { client, userId } = await account('0.50');
    const m = await model(textRates());
    const r = await create(client, m.id);
    await f.database.aiRequest.update({
      where: { id: r.id },
      data: {
        status: 'UNKNOWN',
        encryptedResult: encryptSecret(
          '已核实的酒店方案',
          engine.env.CHANNEL_ENCRYPTION_KEY,
          `generation:${r.id}:result:v1`,
        ),
      },
    });
    await post(
      admin,
      `/admin/generations/${r.id}/reconcile`,
      { actualCredits: '0.001', reason: '已向上游核实金额', outcome: 'succeeded' },
      400,
    );
    const reconciled = await post(admin, `/admin/generations/${r.id}/reconcile`, {
      actualCredits: '0.25',
      reason: '已向上游核实金额',
      outcome: 'succeeded',
    });
    expect(reconciled.body).toMatchObject({ status: 'SUCCEEDED', actualCredits: '0.25' });
    expect(await engine.view(r.id, userId)).toMatchObject({ charged: '0.25' });
    expect(await summary(client)).toMatchObject({ available: '0.25', periodUsed: '0.25' });
  });
  it('升级保留小数余额，模型费用优先扣旧批次，已付下期顺延且暂不可用', async () => {
    const { client } = await account('1.50');
    const current = (await summary(client)).subscription!;
    const plans = (await client.get('/api/v1/billing/plans')).body as PlanView[];
    const original = plans.find((p) => p.id === current.planId)!;
    await buy(client, original);
    const m = await model({ schemaVersion: 2, kind: 'image-generation', creditsPerImage: '0.25' });
    await engine.execute((await create(client, m.id)).id);
    expect((await summary(client)).available).toBe('1.25');
    const high = await plan('2.01', '200');
    await buy(client, high);
    const upgraded = await summary(client);
    expect(upgraded).toMatchObject({
      available: '3.26',
      subscription: { periodCredits: '2.01', nextPeriod: { periodCredits: '1.50' } },
      grants: [
        { currentPeriod: false, remaining: '1.25', expiresAt: current.endsAt },
        { currentPeriod: true, remaining: '2.01', expiresAt: upgraded.subscription!.endsAt },
      ],
    });
    expect(upgraded.subscription!.nextPeriod!.startsAt).toBe(upgraded.subscription!.endsAt);
    const expensive = await model({
      schemaVersion: 2,
      kind: 'image-generation',
      creditsPerImage: '1.50',
    });
    await engine.execute((await create(client, expensive.id)).id);
    expect(await summary(client)).toMatchObject({
      available: '1.76',
      periodUsed: '0.25',
      grants: [
        { currentPeriod: false, remaining: '0.00' },
        { currentPeriod: true, remaining: '1.76' },
      ],
    });
    await post(
      client,
      '/billing/orders',
      {
        planVersionId: original.versions[0]!.id,
        idempotencyKey: randomUUID(),
        acceptBillingRules: true,
      },
      409,
    );
  });
});
