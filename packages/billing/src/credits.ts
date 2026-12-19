import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BillingError } from './calendar';
import { MAX_CREDIT_UNITS } from '../../contracts/src/credits';
import { DAILY_CHECK_IN_SOURCE, SUBSCRIPTION_REQUIRED } from '../../contracts/src/billing';
type Tx = Prisma.TransactionClient;

// 所有账务变动先锁个人账户，顺序统一为账户 -> 批次 -> 冻结，避免跨批次死锁。
export async function lockAccount(tx: Tx, userId: string) {
  const accounts = await tx.$queryRaw<{ userId: string; creditEpoch: number }[]>`
    SELECT "userId", "creditEpoch" FROM "CreditAccount" WHERE "userId" = ${userId}::uuid FOR UPDATE`;
  if (!accounts.length) throw new BillingError(404, '积分账户不存在');
  return accounts[0]!.creditEpoch;
}
export function findActiveSubscriptionPeriod(tx: Tx, userId: string, now: Date) {
  return tx.subscriptionPeriod.findFirst({
    where: {
      userId,
      voidedAt: null,
      terminatedAt: null,
      startsAt: { lte: now },
      endsAt: { gt: now },
      subscription: { status: 'ACTIVE' },
    },
  });
}
export async function requireActiveSubscription(tx: Tx, userId: string, now = new Date()) {
  const period = await findActiveSubscriptionPeriod(tx, userId, now);
  if (period) return period;

  const retained = await tx.creditGrant.findFirst({
    where: {
      userId,
      source: DAILY_CHECK_IN_SOURCE,
      ...validGrantWindow(now, now),
      remaining: { gt: tx.creditGrant.fields.held },
    },
    select: { id: true },
  });
  const message = retained
    ? '请先开通订阅套餐。签到积分仍为你保留，续订后可使用仍在有效期内的余额。'
    : '请先开通订阅套餐';
  throw new BillingError(402, message, SUBSCRIPTION_REQUIRED);
}

function validGrantWindow(submittedAt: Date, now: Date): Prisma.CreditGrantWhereInput {
  return {
    revokedAt: null,
    validFrom: { lte: submittedAt },
    OR: [{ expiresAt: { gt: now } }, { expiresAt: null }],
  };
}

// A request can use grants already issued at submission, including retained grants from earlier upgrades.
export function spendableGrants(
  tx: Tx,
  userId: string,
  creditEpoch: number,
  submittedAt: Date,
  now = submittedAt,
) {
  return tx.creditGrant.findMany({
    where: {
      userId,
      creditEpoch: { lte: creditEpoch },
      ...validGrantWindow(submittedAt, now),
      remaining: { gt: tx.creditGrant.fields.held },
    },
    orderBy: [{ expiresAt: { sort: 'asc', nulls: 'last' } }, { creditEpoch: 'asc' }, { id: 'asc' }],
  });
}

export async function expireCredits(tx: Tx, userId: string, now: Date) {
  const grants = await tx.creditGrant.findMany({
    where: {
      userId,
      OR: [{ expiresAt: { lte: now } }, { revokedAt: { not: null } }],
      remaining: { gt: 0 },
    },
    orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
  });
  for (const grant of grants) {
    const expired = grant.remaining - grant.held;
    if (expired === 0n) continue;
    await tx.creditGrant.update({ where: { id: grant.id }, data: { remaining: grant.held } });
    await tx.creditLedger.create({
      data: {
        userId,
        grantId: grant.id,
        kind: 'EXPIRE',
        deltaRemaining: -expired,
        deltaHeld: 0n,
        // 账户锁和余额归零保证补跑幂等；不同失败补偿可能恢复相同数额，不能复用数额作为流水标识。
        operationKey: `expire:${grant.id}:${randomUUID()}`,
        reason:
          grant.source === DAILY_CHECK_IN_SOURCE
            ? '签到积分到期作废'
            : '积分有效期结束，未使用积分作废',
      },
    });
  }
}

// API/Worker 共用；可加入调用状态事务，网络调用必须位于事务之外。
export class Credits {
  constructor(private readonly db: PrismaClient) {}
  // Compensate the original grants; never edit settled receipts or immutable ledger rows.
  async refundFailure(tx: Tx, userId: string, requestId: string) {
    await lockAccount(tx, userId);
    if (!(await tx.aiRequest.count({ where: { id: requestId, userId, status: 'FAILED' } })))
      throw new BillingError(409, '只允许退回失败调用的积分');
    const entries = await tx.creditLedger.findMany({
      where: { userId, requestId, kind: 'SETTLE' },
    });
    let refunded = 0n;
    for (const entry of entries) {
      const key = 'generation-failure-refund:' + entry.id;
      const old = await tx.creditLedger.findUnique({ where: { operationKey: key } });
      if (old) {
        refunded += old.deltaRemaining;
        continue;
      }
      const amount = -entry.deltaRemaining;
      await tx.creditGrant.update({
        where: { id: entry.grantId },
        data: { remaining: { increment: amount } },
      });
      await tx.creditLedger.create({
        data: {
          userId,
          requestId,
          grantId: entry.grantId,
          kind: 'ADJUST',
          deltaRemaining: amount,
          deltaHeld: 0n,
          operationKey: key,
          reason: '生成失败，退回本次调用已扣积分',
        },
      });
      refunded += amount;
    }
    await expireCredits(tx, userId, new Date());
    return refunded;
  }
  // 无前置估算或冻结。实际扣款封顶于可用余额，差额免收、不形成欠款。
  async charge(userId: string, requestId: string, actual: bigint, transaction: Tx) {
    if (actual < 0n || actual > MAX_CREDIT_UNITS)
      throw new BillingError(400, '实际积分超出支持范围');
    const tx = transaction;
    await lockAccount(tx, userId);
    const request = await tx.aiRequest.findFirst({ where: { id: requestId, userId } });
    if (!request) throw new BillingError(404, '请求不存在');
    const existing = await tx.creditReservation.findUnique({ where: { requestId } });
    if (existing) {
      if (existing.billingMode !== 'POSTPAID' || existing.amount !== actual)
        throw new BillingError(409, '重复结算金额不一致');
      return existing;
    }
    const id = randomUUID();
    const charged = await this.allocatePostpaid(
      tx,
      userId,
      requestId,
      request.createdAt,
      request.creditEpoch,
      actual,
      'charge:' + id,
      '模型生成完成后按实际用量扣费',
    );
    return tx.creditReservation.create({
      data: {
        id,
        userId,
        requestId,
        billingMode: 'POSTPAID',
        status: 'SETTLED',
        amount: actual,
        settled: charged,
        resolvedAt: new Date(),
      },
    });
  }
  async chargeSearch(userId: string, requestId: string, transaction: Tx) {
    const tx = transaction;
    await lockAccount(tx, userId);
    const r = await tx.searchRequest.findFirst({ where: { id: requestId, userId } });
    if (!r) throw new BillingError(404, '搜索请求不存在');
    if (r.status === 'SUCCEEDED') return r;
    if (r.status !== 'RUNNING' || !r.encryptedResult)
      throw new BillingError(409, '搜索结果尚未保存');
    const settled = await this.allocatePostpaid(
      tx,
      userId,
      r.id,
      r.createdAt,
      r.creditEpoch,
      r.unitCredits,
      'search:' + r.id,
      '联网搜索 · 成功调用 1 次',
    );
    return tx.searchRequest.update({
      where: { id: r.id },
      data: {
        status: 'SUCCEEDED',
        amount: r.unitCredits,
        settled,
        completedAt: new Date(),
      },
    });
  }
  // The allocation/ledger rules are shared by model and search billing.
  private async allocatePostpaid(
    tx: Tx,
    userId: string,
    requestId: string,
    createdAt: Date,
    creditEpoch: number,
    actual: bigint,
    key: string,
    reason: string,
  ) {
    const grants = await spendableGrants(tx, userId, creditEpoch, createdAt, new Date());
    const available = grants.reduce((sum, grant) => sum + grant.remaining - grant.held, 0n);
    const charged = actual < available ? actual : available;
    let needed = charged;
    for (const grant of grants) {
      if (needed === 0n) break;
      const part = grant.remaining - grant.held < needed ? grant.remaining - grant.held : needed;
      if (!part) continue;
      await tx.creditGrant.update({
        where: { id: grant.id },
        data: { remaining: { decrement: part } },
      });
      await tx.creditLedger.create({
        data: {
          userId,
          grantId: grant.id,
          requestId,
          kind: 'SETTLE',
          deltaRemaining: -part,
          deltaHeld: 0n,
          operationKey: key + ':' + grant.id,
          reason,
        },
      });
      needed -= part;
    }
    return charged;
  }
  async reserve(
    userId: string,
    requestId: string,
    amount: bigint,
    clock = () => new Date(),
    transaction?: Tx,
  ) {
    if (amount <= 0n) throw new BillingError(400, '冻结积分必须大于零');
    const run = async (tx: Tx) => {
      await lockAccount(tx, userId);
      const now = clock();
      const request = await tx.aiRequest.findFirst({ where: { id: requestId, userId } });
      if (!request) throw new BillingError(404, '请求不存在');
      const existing = await tx.creditReservation.findUnique({ where: { requestId } });
      if (existing) {
        if (existing.userId !== userId || existing.amount !== amount)
          throw new BillingError(409, '同一请求的冻结参数不同');
        return existing;
      }
      await expireCredits(tx, userId, now);
      const grants = await spendableGrants(tx, userId, request.creditEpoch, now);
      if (grants.reduce((sum, g) => sum + g.remaining - g.held, 0n) < amount)
        throw new BillingError(402, '可用积分不足');
      const reservation = await tx.creditReservation.create({
        data: { userId, requestId, amount },
      });
      let needed = amount;
      for (const grant of grants) {
        const allocated =
          grant.remaining - grant.held < needed ? grant.remaining - grant.held : needed;
        if (allocated === 0n) continue;
        await tx.creditGrant.update({
          where: { id: grant.id },
          data: { held: { increment: allocated } },
        });
        await tx.reservationAllocation.create({
          data: { userId, grantId: grant.id, reservationId: reservation.id, amount: allocated },
        });
        await tx.creditLedger.create({
          data: {
            userId,
            grantId: grant.id,
            requestId,
            kind: 'HOLD',
            deltaRemaining: 0n,
            deltaHeld: allocated,
            operationKey: `hold:${reservation.id}:${grant.id}`,
            reason: '模型请求预算冻结',
          },
        });
        needed -= allocated;
        if (needed === 0n) break;
      }
      return reservation;
    };
    return transaction ? run(transaction) : this.db.$transaction(run, { timeout: 10000 });
  }
  async unknown(userId: string, requestId: string) {
    return this.db.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const reservation = await tx.creditReservation.findFirst({ where: { userId, requestId } });
      if (!reservation) throw new BillingError(404, '冻结不存在');
      if (reservation.billingMode !== 'RESERVED')
        throw new BillingError(409, '该请求已按实际用量结算');
      if (reservation.status === 'HELD')
        return tx.creditReservation.update({
          where: { id: reservation.id },
          data: { status: 'RECONCILIATION' },
        });
      return reservation;
    });
  }
  // actual=0 表示确认无费用后的释放。未知结果不能调用此方法猜测为免费。
  async settle(
    userId: string,
    requestId: string,
    actual: bigint,
    clock = () => new Date(),
    transaction?: Tx,
  ) {
    const run = async (tx: Tx) => {
      await lockAccount(tx, userId);
      const now = clock();
      const reservation = await tx.creditReservation.findFirst({
        where: { userId, requestId },
        include: {
          allocations: {
            include: { grant: true },
            orderBy: [
              { grant: { expiresAt: { sort: 'asc', nulls: 'last' } } },
              { grant: { creditEpoch: 'asc' } },
              { grantId: 'asc' },
            ],
          },
        },
      });
      if (!reservation) throw new BillingError(404, '冻结不存在');
      if (reservation.billingMode !== 'RESERVED')
        throw new BillingError(409, '该请求已按实际用量结算');
      if (actual < 0n || actual > reservation.amount)
        throw new BillingError(400, '实际用量超出冻结预算');
      if (['SETTLED', 'RELEASED'].includes(reservation.status)) {
        if (reservation.settled !== actual) throw new BillingError(409, '重复结算金额不一致');
        return reservation;
      }
      let needed = actual;
      for (const allocation of reservation.allocations) {
        const charged = allocation.amount < needed ? allocation.amount : needed;
        const released = allocation.amount - charged;
        await tx.creditGrant.update({
          where: { id: allocation.grantId },
          data: {
            remaining: { decrement: charged },
            held: { decrement: allocation.amount },
          },
        });
        if (charged > 0n)
          await tx.creditLedger.create({
            data: {
              userId,
              grantId: allocation.grantId,
              requestId,
              kind: 'SETTLE',
              deltaRemaining: -charged,
              deltaHeld: -charged,
              operationKey: `settle:${reservation.id}:${allocation.grantId}`,
              reason: '模型请求实际消费',
            },
          });
        if (released > 0n)
          await tx.creditLedger.create({
            data: {
              userId,
              grantId: allocation.grantId,
              requestId,
              kind: 'RELEASE',
              deltaRemaining: 0n,
              deltaHeld: -released,
              operationKey: `release:${reservation.id}:${allocation.grantId}`,
              reason: '释放未使用预算',
            },
          });
        needed -= charged;
      }
      await expireCredits(tx, userId, now);
      return tx.creditReservation.update({
        where: { id: reservation.id },
        data: {
          status: actual === 0n ? 'RELEASED' : 'SETTLED',
          settled: actual,
          resolvedAt: now,
        },
      });
    };
    return transaction ? run(transaction) : this.db.$transaction(run, { timeout: 10000 });
  }
}
