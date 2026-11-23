import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { testDatabase } from '../support/database';
import {
  createOrder,
  confirmOrder,
  maintainBilling,
  refundOrder,
  synchronize,
} from '../../packages/billing/src/subscriptions';
import { Credits, spendableGrants } from '../../packages/billing/src/credits';
import { periodEnd, BILLING_PERIOD_MS } from '../../packages/contracts/src/subscription-policy';

describe('30 天订阅、即时升级与已付下期顺延', () => {
  let f: Awaited<ReturnType<typeof testDatabase>>;
  let low: string, high: string, top: string;
  const tx = <T>(fn: (client: Prisma.TransactionClient) => Promise<T>) =>
    f.database.$transaction(fn, { timeout: 10000 });
  const start = new Date('2028-06-30T02:00:00Z');
  const later = (days: number) => new Date(start.getTime() + days * 86400000);
  beforeAll(async () => {
    f = await testDatabase();
    for (const [code, credits, price] of [
      ['low', 10000n, 1500n],
      ['high', 100000n, 3000n],
      ['top', 300000n, 6000n],
    ] as const) {
      const plan = await f.database.plan.create({ data: { code, name: code, enabled: true } });
      const v = await f.database.planVersion.create({
        data: {
          planId: plan.id,
          version: 1,
          periodCredits: credits,
          priceMinor: price,
          billingDays: 30,
          entitlements: {},
        },
      });
      if (code === 'low') low = v.id;
      if (code === 'high') high = v.id;
      if (code === 'top') top = v.id;
    }
  });
  afterAll(async () => {
    await f?.close();
  });
  async function account() {
    const u = await f.database.user.create({
      data: {
        username: 'u_' + randomUUID().replaceAll('-', '').slice(0, 25),
        passwordHash: 'fixture',
      },
    });
    await f.database.creditAccount.create({ data: { userId: u.id } });
    return u.id;
  }
  async function buy(userId: string, versionId: string, at: Date) {
    const order = await tx((t) => createOrder(t, userId, versionId, randomUUID(), at));
    await tx((t) => confirmOrder(t, order.id, null, '测试已核对收款', at));
    return f.database.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { period: { include: { grants: true } } },
    });
  }
  async function balance(userId: string, at: Date) {
    const grants = await f.database.creditGrant.findMany({
      where: {
        userId,
        revokedAt: null,
        validFrom: { lte: at },
        expiresAt: { gt: at },
      },
    });
    return grants.reduce((n, g) => n + g.remaining - g.held, 0n);
  }
  it('6 月 30 日开通，7 月 1 日不清零，恰好 720 小时后到期', async () => {
    const id = await account();
    const paid = await buy(id, low, start);
    expect(paid.period?.startsAt).toEqual(start);
    expect(paid.period?.endsAt).toEqual(new Date('2028-07-30T02:00:00Z'));
    await maintainBilling(f.database, later(1));
    expect(await balance(id, later(1))).toBe(10000n);
    expect(await balance(id, new Date(periodEnd(start).getTime() - 1))).toBe(10000n);
    expect(await balance(id, periodEnd(start))).toBe(0n);
    await maintainBilling(f.database, periodEnd(start));
    await maintainBilling(f.database, periodEnd(start));
    expect(await f.database.creditLedger.count({ where: { userId: id, kind: 'EXPIRE' } })).toBe(1);
  });
  it('下单不计时，月末前创建的订单可跨月确认，起止以实际开通为准', async () => {
    const id = await account();
    const at = new Date('2028-06-30T15:55:00Z');
    const activated = new Date('2028-06-30T16:05:00Z');
    const o = await tx((t) => createOrder(t, id, low, randomUUID(), at));
    expect(o.expiresAt.getTime() - at.getTime()).toBe(1800000);
    expect(await balance(id, at)).toBe(0n);
    await tx((t) => confirmOrder(t, o.id, null, '到账', activated));
    const paid = await f.database.order.findUniqueOrThrow({
      where: { id: o.id },
      include: { period: true },
    });
    expect(paid.startsAt).toEqual(at); // 不可变的下单预览
    expect(paid.period?.startsAt).toEqual(activated);
    expect(paid.period?.endsAt.getTime()).toBe(activated.getTime() + BILLING_PERIOD_MS);
  });
  it('未付升级不改权益，付款后保留旧余额与原到期时间，重复确认只发一次', async () => {
    const id = await account();
    const first = await buy(id, low, start);
    const g = first.period!.grants[0]!;
    await f.database.$transaction(async (t) => {
      await t.creditGrant.update({ where: { id: g.id }, data: { remaining: 2000n } });
      await t.creditLedger.create({
        data: {
          userId: id,
          grantId: g.id,
          kind: 'SETTLE',
          deltaRemaining: -8000n,
          deltaHeld: 0n,
          operationKey: randomUUID(),
          reason: '测试消费',
        },
      });
    });
    const order = await tx((t) => createOrder(t, id, high, randomUUID(), later(5)));
    expect(order.kind).toBe('UPGRADE');
    expect(order.amountMinor).toBe(3000n);
    expect(await balance(id, later(5))).toBe(2000n);
    await Promise.all([
      tx((t) => confirmOrder(t, order.id, null, '到账', later(5))),
      tx((t) => confirmOrder(t, order.id, null, '到账', later(5))),
    ]);
    expect(await balance(id, later(5))).toBe(102000n);
    expect(await f.database.creditLedger.count({ where: { userId: id, kind: 'ADJUST' } })).toBe(0);
    expect(await f.database.creditGrant.count({ where: { userId: id } })).toBe(2);
    const paid = await f.database.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { period: true },
    });
    expect(paid.period).toMatchObject({ startsAt: later(5), endsAt: later(35) });
    expect(await f.database.creditGrant.findUnique({ where: { id: g.id } })).toMatchObject({
      remaining: 2000n,
      validFrom: start,
      expiresAt: later(30),
      creditEpoch: 0,
      revokedAt: null,
    });
    expect(
      (await f.database.subscriptionPeriod.findUniqueOrThrow({ where: { id: first.periodId! } }))
        .terminatedAt,
    ).toEqual(later(5));
  });
  it('保留已付低档下期并顺延完整 30 天，原金额、积分、订单快照不变', async () => {
    const id = await account();
    await buy(id, low, start);
    const prepaid = await buy(id, low, later(1));
    await buy(id, high, later(5));
    const shifted = await f.database.order.findUniqueOrThrow({
      where: { id: prepaid.id },
      include: { period: { include: { grants: true } } },
    });
    expect(shifted.status).toBe('PAID');
    expect(shifted.amountMinor).toBe(1500n);
    expect(shifted.startsAt).toEqual(prepaid.startsAt);
    expect(shifted.endsAt).toEqual(prepaid.endsAt);
    expect(shifted.period?.startsAt).toEqual(later(35));
    expect(shifted.period?.endsAt).toEqual(later(65));
    expect(shifted.period?.grants[0]).toMatchObject({
      amount: 10000n,
      remaining: 10000n,
      validFrom: later(35),
      expiresAt: later(65),
    });
    expect(await balance(id, later(34))).toBe(100000n);
    expect(await balance(id, later(35))).toBe(10000n);
    expect(await f.database.paymentEvent.count({ where: { orderId: prepaid.id } })).toBe(1);
    expect(
      await f.database.auditLog.count({
        where: { targetId: prepaid.periodId!, action: 'billing.period-rescheduled' },
      }),
    ).toBe(1);
    await expect(tx((t) => createOrder(t, id, low, randomUUID(), later(6)))).rejects.toThrow(
      '降级',
    );
    await expect(tx((t) => createOrder(t, id, high, randomUUID(), later(6)))).rejects.toThrow(
      '已续订',
    );
  });
  it('连续升级保留各批余额，分别到期作废，并继续顺延同一已付下期', async () => {
    const id = await account();
    await buy(id, low, start);
    const prepaid = await buy(id, low, later(1));
    await buy(id, high, later(5));
    await buy(id, top, later(10));
    const period = await f.database.subscriptionPeriod.findUniqueOrThrow({
      where: { id: prepaid.periodId! },
    });
    expect(period.startsAt).toEqual(later(40));
    expect(period.endsAt).toEqual(later(70));
    expect(await balance(id, later(10))).toBe(410000n);
    expect(await balance(id, new Date(later(30).getTime() - 1))).toBe(410000n);
    expect(await balance(id, later(30))).toBe(400000n);
    const spendable = await tx((t) => spendableGrants(t, id, 2, later(30)));
    expect(spendable.map((grant) => grant.expiresAt)).toEqual([later(35), later(40)]);
    await tx((t) => synchronize(t, id, later(30)));
    expect(await balance(id, later(35))).toBe(300000n);
    await tx((t) => synchronize(t, id, later(35)));
    expect(
      await f.database.creditLedger.findMany({
        where: { userId: id, kind: 'EXPIRE' },
        select: { deltaRemaining: true },
      }),
    ).toEqual(expect.arrayContaining([{ deltaRemaining: -10000n }, { deltaRemaining: -100000n }]));
    expect(await balance(id, later(40))).toBe(10000n);
    expect(await f.database.creditGrant.count({ where: { periodId: period.id } })).toBe(1);
    expect(await f.database.paymentEvent.count({ where: { orderId: prepaid.id } })).toBe(1);
  });
  it('有效期内禁止降级，期满后允许购买低档，价格或积分单项增加不算升级', async () => {
    const id = await account();
    await buy(id, high, start);
    await expect(tx((t) => createOrder(t, id, low, randomUUID(), later(1)))).rejects.toThrow(
      '降级',
    );
    const p = await f.database.plan.create({
      data: { code: randomUUID(), name: '价格高但积分少', enabled: true },
    });
    const v = await f.database.planVersion.create({
      data: {
        planId: p.id,
        version: 1,
        priceMinor: 6000n,
        periodCredits: 50000n,
        entitlements: {},
      },
    });
    await expect(tx((t) => createOrder(t, id, v.id, randomUUID(), later(1)))).rejects.toThrow(
      '降级',
    );
    const downgraded = await buy(id, low, later(30));
    expect(downgraded.kind).toBe('START');
    expect(await balance(id, later(30))).toBe(10000n);
  });
  it('同一毫秒升级也隔离新额度，旧冻结释放后仍优先扣旧批次', async () => {
    const id = await account();
    const lowOrder = await buy(id, low, start);
    const model = await f.database.platformModel.create({
      data: { slug: randomUUID(), name: 'test', kind: 'text' },
    });
    const price = await f.database.modelPriceVersion.create({
      data: { platformModelId: model.id, version: 1, effectiveAt: start, creditRates: {} },
    });
    const request = await f.database.aiRequest.create({
      data: {
        userId: id,
        platformModelId: model.id,
        priceVersionId: price.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'a'.repeat(64),
        createdAt: start,
      },
    });
    const held = await f.database.aiRequest.create({
      data: {
        userId: id,
        platformModelId: model.id,
        priceVersionId: price.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'b'.repeat(64),
        createdAt: start,
      },
    });
    const credits = new Credits(f.database);
    await credits.reserve(id, held.id, 1000n, () => start);
    const highOrder = await buy(id, high, start);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    try {
      expect(await tx((t) => credits.charge(id, request.id, 9500n, t))).toMatchObject({
        settled: 9000n,
      });
      await credits.settle(id, held.id, 0n, () => start);
      expect(await balance(id, start)).toBe(101000n);
      const fresh = await f.database.aiRequest.create({
        data: {
          userId: id,
          platformModelId: model.id,
          priceVersionId: price.id,
          creditEpoch: 1,
          idempotencyKey: randomUUID(),
          payloadHash: 'c'.repeat(64),
          createdAt: start,
        },
      });
      expect(await tx((t) => credits.charge(id, fresh.id, 5000n, t))).toMatchObject({
        settled: 5000n,
      });
      expect(
        await f.database.creditLedger.findMany({
          where: { requestId: fresh.id, kind: 'SETTLE' },
          select: { grantId: true, deltaRemaining: true },
        }),
      ).toEqual(
        expect.arrayContaining([
          { grantId: lowOrder.period!.grants[0]!.id, deltaRemaining: -1000n },
          { grantId: highOrder.period!.grants[0]!.id, deltaRemaining: -4000n },
        ]),
      );
    } finally {
      vi.useRealTimers();
    }
    expect(await balance(id, start)).toBe(96000n);
  });
  it('顺延后的下期仍可按实际排期登记退款，不误删当前高档权益', async () => {
    const id = await account();
    await buy(id, low, start);
    const prepaid = await buy(id, low, later(1));
    await buy(id, high, later(5));
    await tx((t) => refundOrder(t, prepaid.id, randomUUID(), '线下退款已完成', later(6)));
    expect(await balance(id, later(6))).toBe(110000n);
    expect(
      (await f.database.subscription.findFirstOrThrow({ where: { userId: id } })).paidThrough,
    ).toEqual(later(35));
  });
  it('旧批次到期后连续收到相同数额的失败补偿均立即作废', async () => {
    const id = await account();
    await buy(id, low, start);
    const model = await f.database.platformModel.create({
      data: { slug: randomUUID(), name: 'failure', kind: 'text' },
    });
    const price = await f.database.modelPriceVersion.create({
      data: { platformModelId: model.id, version: 1, effectiveAt: start, creditRates: {} },
    });
    const credits = new Credits(f.database);
    const requests: string[] = [];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    try {
      for (let i = 0; i < 2; i++) {
        const r = await f.database.aiRequest.create({
          data: {
            userId: id,
            platformModelId: model.id,
            priceVersionId: price.id,
            idempotencyKey: randomUUID(),
            payloadHash: 'd'.repeat(64),
            createdAt: start,
          },
        });
        await tx((t) => credits.charge(id, r.id, 1000n, t));
        requests.push(r.id);
      }
      await buy(id, high, later(5));
      // Keep the new period available while the old period reaches its original expiry.
      vi.setSystemTime(later(30));
      await tx((t) => synchronize(t, id, later(30)));
      for (const requestId of requests) {
        await f.database.aiRequest.update({ where: { id: requestId }, data: { status: 'FAILED' } });
        await tx((t) => credits.refundFailure(t, id, requestId));
        await tx((t) => credits.refundFailure(t, id, requestId));
      }
      expect(await balance(id, later(30))).toBe(100000n);
      expect(
        await f.database.creditLedger.count({
          where: { userId: id, kind: 'EXPIRE', deltaRemaining: -1000n },
        }),
      ).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it('迟到的旧升级付款遇到已生效的新套餐时拒绝开通，不能清空新余额', async () => {
    const id = await account();
    await buy(id, low, start);
    const old = await tx((t) => createOrder(t, id, high, randomUUID(), later(1)));
    await f.database.order.update({ where: { id: old.id }, data: { paymentProvider: 'WECHAT' } });
    await buy(id, top, later(2));
    await expect(
      tx((t) =>
        confirmOrder(t, old.id, null, '迟到到账', later(2), {
          transactionId: 'old-paid-upgrade',
          paidAt: new Date(later(1).getTime() + 1000),
        }),
      ),
    ).rejects.toThrow('订阅状态已变化');
    expect(await balance(id, later(2))).toBe(310000n);
    expect(await f.database.creditGrant.count({ where: { userId: id } })).toBe(2);
    expect(
      (await f.database.creditAccount.findUniqueOrThrow({ where: { userId: id } })).creditEpoch,
    ).toBe(1);
  });

  it('数据库拒绝非 30 天、重叠周期、篡改规则以及周期与积分排期不一致', async () => {
    const id = await account();
    const paid = await buy(id, low, start);
    await expect(
      f.database.subscriptionPeriod.create({
        data: {
          userId: id,
          subscriptionId: paid.subscriptionId!,
          planVersionId: low,
          startsAt: later(1),
          endsAt: later(31),
        },
      }),
    ).rejects.toThrow('overlapping');
    await expect(
      f.database.subscriptionPeriod.update({
        where: { id: paid.periodId! },
        data: { endsAt: later(31) },
      }),
    ).rejects.toThrow();
    await expect(
      f.database.creditGrant.update({
        where: { id: paid.period!.grants[0]!.id },
        data: { expiresAt: later(31) },
      }),
    ).rejects.toThrow('schedule mismatch');
    await expect(
      f.database.creditGrant.update({
        where: { id: paid.period!.grants[0]!.id },
        data: { revokedAt: later(1) },
      }),
    ).rejects.toThrow('schedule mismatch');
    await expect(
      f.database.order.update({ where: { id: paid.id }, data: { kind: 'UPGRADE' } }),
    ).rejects.toThrow('immutable');
  });
});
