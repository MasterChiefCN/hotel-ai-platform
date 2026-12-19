import { Prisma, type Order, type Plan, type PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BillingError } from './calendar';
import { planSaleStatus, type PlanSelection } from '../../contracts/src/billing';
import { isUpgrade, periodEnd } from '../../contracts/src/subscription-policy';
import { expireCredits, lockAccount } from './credits';
import { revokeDailyCheckInGrants } from './daily-check-in';
import {
  recordPromotionPayment,
  recordPromotionRefund,
  snapshotPromotion,
} from '../../promotion/src/ledger';
type Tx = Prisma.TransactionClient;

export async function synchronize(tx: Tx, userId: string, now: Date) {
  await expireCredits(tx, userId, now);
  await tx.subscription.updateMany({
    where: { userId, status: { in: ['ACTIVE', 'PAST_DUE'] }, paidThrough: { lte: now } },
    data: { status: 'EXPIRED' },
  });
  await tx.order.updateMany({
    where: { userId, status: 'PENDING', expiresAt: { lte: now } },
    data: { status: 'EXPIRED' },
  });
}

export async function activeSubscription(tx: Tx, userId: string, now: Date) {
  const subscription = await tx.subscription.findFirst({
    where: { userId, status: { in: ['ACTIVE', 'PAST_DUE'] }, paidThrough: { gt: now } },
    include: {
      periods: {
        where: { voidedAt: null, terminatedAt: null, endsAt: { gt: now } },
        include: {
          gift: { select: { id: true } },
          promotionRedemption: { select: { id: true } },
          registrationTrial: { select: { userId: true } },
        },
        orderBy: { startsAt: 'asc' },
      },
    },
  });
  const current = subscription?.periods.find((p) => p.startsAt <= now);
  const next = subscription?.periods.find((p) => p.startsAt > now);
  return { subscription, current, next };
}

type PlanTerms = Pick<
  Order,
  | 'planId'
  | 'planRevision'
  | 'planName'
  | 'regularPriceMinor'
  | 'periodCredits'
  | 'materialQuotaBytes'
  | 'entitlements'
>;

export function planTerms(plan: Plan): PlanTerms {
  return {
    planId: plan.id,
    planRevision: plan.revision,
    planName: plan.name,
    regularPriceMinor: plan.priceMinor,
    periodCredits: plan.periodCredits,
    materialQuotaBytes: plan.materialQuotaBytes,
    entitlements: plan.entitlements,
  };
}

export async function availablePlan(tx: Tx, { planId, planRevision }: PlanSelection) {
  await tx.$queryRaw`SELECT id FROM "Plan" WHERE id = ${planId}::uuid FOR SHARE`;
  const plan = await tx.plan.findUnique({ where: { id: planId } });
  if (!plan) throw new BillingError(404, '套餐不存在');
  if (plan.kind !== 'PAID' || !plan.enabled || plan.revision !== planRevision)
    throw new BillingError(409, '套餐已下架或内容已更新，请刷新后重试');
  return plan;
}

export function pendingSubscriptionOrder(tx: Tx, userId: string, now: Date) {
  return tx.order.findFirst({
    where: {
      userId,
      OR: [
        { status: 'PENDING', expiresAt: { gt: now } },
        {
          wechatPayment: {
            OR: [
              { status: { in: ['CREATING', 'NOTPAY', 'USERPAYING', 'UNKNOWN'] } },
              { status: 'SUCCESS', fulfillment: { not: 'FULFILLED' } },
            ],
          },
        },
      ],
    },
    select: { id: true },
  });
}

export async function terminatePeriodForUpgrade(
  tx: Tx,
  userId: string,
  periodId: string,
  now: Date,
) {
  const { creditEpoch } = await tx.creditAccount.update({
    where: { userId },
    data: { creditEpoch: { increment: 1 } },
  });
  // The old grant keeps its original balance, expiry and issuance epoch.
  await tx.subscriptionPeriod.update({ where: { id: periodId }, data: { terminatedAt: now } });
  return creditEpoch;
}

export async function issueSubscriptionPeriod(
  tx: Tx,
  {
    userId,
    subscriptionId,
    terms,
    startsAt,
    creditEpoch,
    actorId,
    source,
    reason,
  }: {
    userId: string;
    subscriptionId: string;
    terms: PlanTerms;
    startsAt: Date;
    creditEpoch: number;
    actorId: string | null;
    source: string;
    reason: string;
  },
) {
  const endsAt = periodEnd(startsAt);
  const period = await tx.subscriptionPeriod.create({
    data: {
      userId,
      subscriptionId,
      startsAt,
      endsAt,
      planId: terms.planId,
      planRevision: terms.planRevision,
      planName: terms.planName,
      regularPriceMinor: terms.regularPriceMinor,
      periodCredits: terms.periodCredits,
      materialQuotaBytes: terms.materialQuotaBytes,
      entitlements: terms.entitlements ?? Prisma.JsonNull,
    },
  });
  const grant = await tx.creditGrant.create({
    data: {
      userId,
      periodId: period.id,
      source,
      sourceKey: `subscription:${period.id}`,
      amount: terms.periodCredits,
      remaining: terms.periodCredits,
      validFrom: startsAt,
      expiresAt: endsAt,
      creditEpoch,
    },
  });
  await tx.creditLedger.create({
    data: {
      userId,
      grantId: grant.id,
      kind: 'GRANT',
      deltaRemaining: grant.amount,
      deltaHeld: 0n,
      operationKey: `grant:${period.id}`,
      reason,
      actorId,
    },
  });
  return period;
}

export async function createOrder(
  tx: Tx,
  userId: string,
  quote: PlanSelection & { expectedPriceMinor?: string },
  idempotencyKey: string,
  clock?: Date,
) {
  const { planId, planRevision, expectedPriceMinor } = quote;
  await lockAccount(tx, userId);
  const duplicate = await tx.order.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
  });
  if (duplicate) {
    if (
      duplicate.planId !== planId ||
      duplicate.planRevision !== planRevision ||
      (expectedPriceMinor !== undefined && duplicate.amountMinor.toString() !== expectedPriceMinor)
    )
      throw new BillingError(409, '同一申请标识的套餐或金额不同');
    await synchronize(tx, userId, clock ?? new Date());
    return tx.order.findUniqueOrThrow({ where: { id: duplicate.id } });
  }
  const plan = await availablePlan(tx, quote);
  const terms = planTerms(plan);
  // 先锁定用户和当前套餐，再用同一个时刻决定成交价、订阅周期和订单快照。
  const now = clock ?? new Date();
  const saleActive =
    plan.saleStartsAt &&
    plan.saleEndsAt &&
    planSaleStatus({ startsAt: plan.saleStartsAt, endsAt: plan.saleEndsAt }, now.getTime()) ===
      'ACTIVE';
  const amountMinor = (saleActive ? plan.salePriceMinor : null) ?? plan.priceMinor;
  if (
    expectedPriceMinor !== amountMinor.toString() &&
    (plan.salePriceMinor !== null || expectedPriceMinor !== undefined)
  )
    throw new BillingError(409, '套餐价格已变化，请确认最新金额后重试');
  await synchronize(tx, userId, now);
  const pending = await tx.order.findFirst({ where: { userId, status: 'PENDING' } });
  if (pending) {
    if (
      pending.planId !== planId ||
      pending.planRevision !== planRevision ||
      pending.amountMinor !== amountMinor
    )
      throw new BillingError(409, '请先取消已有的待确认申请');
    return pending;
  }
  const { subscription, current, next } = await activeSubscription(tx, userId, now);
  let kind = 'START';
  let startsAt = now;
  if (current) {
    if (current.planId === planId) {
      if (next)
        throw new BillingError(
          409,
          next.gift
            ? '下期已获赠，请勿重复购买'
            : next.promotionRedemption
              ? '下期已兑换，请勿重复购买'
              : '已续订下一期，请勿重复购买',
        );
      kind = 'RENEW';
      startsAt = current.endsAt;
    } else {
      if (!isUpgrade(upgradeSource(current), plan))
        throw new BillingError(
          409,
          '有效期内只能升级到价格更高且积分更多的套餐，降级须等待套餐到期',
        );
      kind = 'UPGRADE';
    }
  }
  const order = await tx.order.create({
    data: {
      userId,
      ...terms,
      entitlements: terms.entitlements ?? Prisma.JsonNull,
      idempotencyKey,
      kind,
      basePeriodId: current?.id,
      orderNo: `HA${randomUUID().replaceAll('-', '')}`,
      amountMinor,
      currency: plan.currency,
      subscriptionId: subscription?.id,
      // 不可变的下单预览；实际生效排期以付款后关联的 SubscriptionPeriod 为准。
      startsAt,
      endsAt: periodEnd(startsAt),
      expiresAt: new Date(now.getTime() + 1800000),
      createdAt: now,
    },
  });
  await snapshotPromotion(tx, order.id, userId);
  return order;
}

function upgradeSource(
  current: NonNullable<Awaited<ReturnType<typeof activeSubscription>>['current']>,
) {
  return {
    priceMinor: current.regularPriceMinor,
    periodCredits: current.periodCredits,
    source: current.registrationTrial ? ('REGISTRATION_TRIAL' as const) : undefined,
  };
}

export async function confirmOrder(
  tx: Tx,
  orderId: string,
  actorId: string | null,
  reason: string,
  now: Date,
  receipt?: { transactionId: string; paidAt: Date; payerAmountMinor?: bigint; queried?: boolean },
) {
  const target = await tx.order.findUnique({ where: { id: orderId } });
  if (!target) throw new BillingError(404, '订单不存在');
  let creditEpoch = await lockAccount(tx, target.userId);
  await synchronize(tx, target.userId, now);
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
  });
  if (!receipt && order.paymentProvider === 'WECHAT')
    throw new BillingError(409, '微信订单须通过查单确认，不能人工登记收款');
  if (order.status === 'PAID') return order;
  const paidAt = receipt?.paidAt ?? now;
  if (
    (receipt
      ? !['PENDING', 'EXPIRED'].includes(order.status) || order.paymentProvider !== 'WECHAT'
      : order.status !== 'PENDING') ||
    order.expiresAt <= paidAt ||
    (!receipt && order.expiresAt <= now) ||
    paidAt.getTime() < order.createdAt.getTime() - (receipt ? 1000 : 0)
  )
    throw new BillingError(409, '订单已取消或过期，请重新申请');
  const user = await tx.user.findUniqueOrThrow({ where: { id: order.userId } });
  if (user.status !== 'ACTIVE') throw new BillingError(409, '账号已停用，不能开通订阅');
  const state = await activeSubscription(tx, user.id, now);
  let subscription: { id: string } | null = state.subscription;
  const { current, next } = state;
  // 收款核实后的全部业务校验必须在任何权益变更之前，支付入口会捕获这些拒绝并保留收款凭据。
  if (current && (order.kind === 'START' || current.id !== order.basePeriodId))
    throw new BillingError(409, '订阅状态已变化，请重新申请');
  if (current && order.kind === 'RENEW' && next)
    throw new BillingError(
      409,
      next.gift
        ? '下期已获赠，请勿重复购买'
        : next.promotionRedemption
          ? '下期已兑换，请勿重复购买'
          : '已续订下一期，请勿重复购买',
    );
  if (
    current &&
    order.kind === 'UPGRADE' &&
    !isUpgrade(upgradeSource(current), {
      priceMinor: order.regularPriceMinor,
      periodCredits: order.periodCredits,
    })
  )
    throw new BillingError(409, '当前套餐不能降级');
  const startsAt = current && order.kind === 'RENEW' ? current.endsAt : now;
  const endsAt = periodEnd(startsAt);
  if (current && order.kind === 'UPGRADE') {
    creditEpoch = await terminatePeriodForUpgrade(tx, user.id, current.id, now);
    if (next) {
      await tx.subscriptionPeriod.update({
        where: { id: next.id },
        data: { startsAt: endsAt, endsAt: periodEnd(endsAt) },
      });
      await tx.creditGrant.updateMany({
        where: { periodId: next.id },
        data: { validFrom: endsAt, expiresAt: periodEnd(endsAt), creditEpoch },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'billing.period-rescheduled',
          targetType: 'SubscriptionPeriod',
          targetId: next.id,
          detail: {
            upgradeOrderId: order.id,
            from: { startsAt: next.startsAt.toISOString(), endsAt: next.endsAt.toISOString() },
            to: { startsAt: endsAt.toISOString(), endsAt: periodEnd(endsAt).toISOString() },
          },
        },
      });
    }
  }
  if (!subscription)
    subscription = await tx.subscription.create({
      data: {
        userId: user.id,
        planId: order.planId,
        startedAt: startsAt,
        paidThrough: endsAt,
      },
    });
  const period = await issueSubscriptionPeriod(tx, {
    userId: user.id,
    subscriptionId: subscription.id,
    terms: order,
    startsAt,
    creditEpoch,
    actorId,
    source: 'SUBSCRIPTION',
    reason: '30 天套餐积分',
  });
  await tx.subscription.update({
    where: { id: subscription.id },
    data: {
      paidThrough: next && order.kind === 'UPGRADE' ? periodEnd(endsAt) : endsAt,
      ...(order.kind !== 'RENEW' ? { planId: order.planId } : {}),
    },
  });
  if (!receipt)
    await tx.paymentEvent.create({
      data: {
        orderId,
        provider: 'MANUAL',
        eventId: `manual:${order.id}`,
        payload: { amountMinor: order.amountMinor.toString(), currency: order.currency },
      },
    });
  await tx.auditLog.create({
    data: {
      actorId,
      action: receipt ? 'billing.wechat-payment' : 'billing.manual-payment',
      targetType: 'Order',
      targetId: order.id,
      detail: {
        reason,
        kind: order.kind,
        amountMinor: order.amountMinor.toString(),
        currency: order.currency,
        userId: user.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        ...(current && order.kind === 'UPGRADE'
          ? { retainedPeriodId: current.id, retainedCreditsExpireAt: current.endsAt.toISOString() }
          : {}),
      },
    },
  });
  const confirmed = await tx.order.update({
    where: { id: order.id },
    data: {
      status: 'PAID',
      paidAt,
      paymentProvider: receipt ? 'WECHAT' : 'MANUAL',
      subscriptionId: subscription.id,
      periodId: period.id,
    },
  });
  await recordPromotionPayment(
    tx,
    orderId,
    now,
    receipt ? 'WECHAT' : 'MANUAL',
    receipt ? (receipt.payerAmountMinor ?? null) : confirmed.amountMinor,
    receipt?.queried,
  );
  return confirmed;
}

// 仅登记管理员已在线下完成的全额退款；不调用支付渠道，不允许退已使用/冻结的积分。
export async function refundOrder(
  tx: Tx,
  orderId: string,
  actorId: string,
  reason: string,
  now: Date,
) {
  const target = await tx.order.findUnique({ where: { id: orderId } });
  if (!target) throw new BillingError(404, '订单不存在');
  await lockAccount(tx, target.userId);
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { period: { include: { grants: true } } },
  });
  if (order.status === 'REFUNDED') return order;
  const grant = order.period?.grants[0];
  if (
    order.status !== 'PAID' ||
    !order.subscriptionId ||
    !grant ||
    !grant.expiresAt ||
    grant.expiresAt <= now ||
    grant.revokedAt !== null ||
    order.period?.terminatedAt !== null ||
    grant.held !== 0n ||
    grant.remaining !== grant.amount
  )
    throw new BillingError(409, '仅可登记有效期内、未使用且未冻结的套餐全额退款');
  const subscription = await tx.subscription.findUniqueOrThrow({
    where: { id: order.subscriptionId },
  });
  if (subscription.paidThrough.getTime() !== order.period!.endsAt.getTime()) {
    const redemption = await tx.promotionRedemption.findFirst({
      where: {
        userId: order.userId,
        status: 'FULFILLED',
        period: { subscriptionId: subscription.id, startsAt: { gt: now }, voidedAt: null },
      },
      select: { id: true },
    });
    if (redemption) throw new BillingError(409, '请先撤销待生效的订阅兑换');
    const gift = await tx.subscriptionGift.findFirst({
      where: {
        userId: order.userId,
        revokedAt: null,
        period: { subscriptionId: subscription.id, startsAt: { gt: now }, terminatedAt: null },
      },
      select: { id: true },
    });
    throw new BillingError(409, gift ? '请先撤销待生效的赠送' : '请先处理后续已付周期的退款');
  }
  await revokeDailyCheckInGrants(tx, order.userId, grant.periodId!, actorId, now);
  await tx.creditGrant.update({ where: { id: grant.id }, data: { remaining: 0n } });
  await tx.subscriptionPeriod.update({ where: { id: grant.periodId! }, data: { voidedAt: now } });
  await tx.creditLedger.create({
    data: {
      userId: order.userId,
      grantId: grant.id,
      kind: 'ADJUST',
      deltaRemaining: -grant.amount,
      deltaHeld: 0n,
      operationKey: `refund:${order.id}`,
      reason,
      actorId,
    },
  });
  await tx.subscription.update({
    where: { id: subscription.id },
    data:
      order.period!.startsAt <= now
        ? { status: 'CANCELED' }
        : { paidThrough: order.period!.startsAt },
  });
  await tx.order.updateMany({
    where: { userId: order.userId, status: 'PENDING' },
    data: { status: 'CANCELED' },
  });
  await tx.paymentEvent.create({
    data: {
      orderId,
      provider: 'MANUAL',
      eventId: `refund:${order.id}`,
      payload: { amountMinor: order.amountMinor.toString(), currency: order.currency },
    },
  });
  await tx.auditLog.create({
    data: {
      actorId,
      action: 'billing.manual-refund',
      targetType: 'Order',
      targetId: order.id,
      detail: { reason, userId: order.userId, amountMinor: order.amountMinor.toString() },
    },
  });
  await recordPromotionRefund(tx, orderId, {
    key: `manual:${orderId}`,
    amountMinor: order.amountMinor,
    paidMinor: order.amountMinor,
  });
  return tx.order.update({ where: { id: orderId }, data: { status: 'REFUNDED', refundedAt: now } });
}

// Worker 定时清理，逐用户短事务；停机补跑也不会凭空续费或发放过期额度。
export async function maintainBilling(db: PrismaClient, now = new Date(), limit = 200) {
  const accounts = await db.creditAccount.findMany({
    where: {
      OR: [
        {
          grants: {
            some: {
              OR: [{ expiresAt: { lte: now } }, { revokedAt: { not: null } }],
              remaining: { gt: db.creditGrant.fields.held },
            },
          },
        },
        {
          user: {
            subscriptions: {
              some: { status: { in: ['ACTIVE', 'PAST_DUE'] }, paidThrough: { lte: now } },
            },
          },
        },
        { user: { orders: { some: { status: 'PENDING', expiresAt: { lte: now } } } } },
      ],
    },
    orderBy: { userId: 'asc' },
    take: limit,
  });
  for (const account of accounts)
    await db.$transaction(
      async (tx) => {
        await lockAccount(tx, account.userId);
        await synchronize(tx, account.userId, now);
      },
      { timeout: 10000 },
    );
  return accounts.length;
}
