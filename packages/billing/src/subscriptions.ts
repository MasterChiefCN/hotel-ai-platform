import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BILLING_TIMEZONE, BillingError, monthEnd } from './calendar';
import { expireCredits, lockAccount } from './credits';
type Tx = Prisma.TransactionClient;

export async function synchronize(tx: Tx, userId: string, now: Date) {
  // 调用者须先持有个人账户锁。余额即使未清理也始终通过有效期过滤。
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

export async function createOrder(
  tx: Tx,
  userId: string,
  planVersionId: string,
  idempotencyKey: string,
  now: Date,
) {
  await lockAccount(tx, userId);
  await synchronize(tx, userId, now);
  const duplicate = await tx.order.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
  });
  if (duplicate) {
    if (duplicate.planVersionId !== planVersionId)
      throw new BillingError(409, '同一申请标识的套餐不同');
    return duplicate;
  }
  const version = await tx.planVersion.findUnique({
    where: { id: planVersionId },
    include: { plan: true },
  });
  if (!version) throw new BillingError(404, '套餐版本不存在');
  await tx.$queryRaw`SELECT id FROM "Plan" WHERE id = ${version.planId}::uuid FOR SHARE`;
  const plan = await tx.plan.findUniqueOrThrow({
    where: { id: version.planId },
    include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
  });
  if (!plan.enabled || plan.versions[0]?.id !== version.id)
    throw new BillingError(409, '套餐已下架或价格已变化，请刷新后重试');
  const subscription = await tx.subscription.findFirst({
    where: { userId, status: { in: ['ACTIVE', 'PAST_DUE'] } },
    include: { planVersion: true },
  });
  let startsAt = now;
  if (subscription) {
    if (subscription.planVersion.planId !== version.planId)
      throw new BillingError(409, '当前套餐到期后才能更换套餐');
    if (subscription.paidThrough > monthEnd(now))
      throw new BillingError(409, '已续订下个月，请勿重复购买');
    startsAt = subscription.paidThrough;
  }
  const pending = await tx.order.findFirst({
    where: { userId, status: 'PENDING', endsAt: monthEnd(startsAt) },
  });
  if (pending) {
    if (pending.planVersionId !== version.id)
      throw new BillingError(409, '请先取消已有的待确认申请');
    return pending;
  }
  return tx.order.create({
    data: {
      userId,
      planVersionId,
      idempotencyKey,
      orderNo: `HA${randomUUID().replaceAll('-', '')}`,
      amountMinor: version.priceMinor,
      currency: 'CNY',
      subscriptionId: subscription?.id,
      startsAt,
      endsAt: monthEnd(startsAt),
      expiresAt: new Date(Math.min(now.getTime() + 1800000, monthEnd(now).getTime())),
      createdAt: now,
    },
  });
}

export async function confirmOrder(
  tx: Tx,
  orderId: string,
  actorId: string | null,
  reason: string,
  now: Date,
  receipt?: { transactionId: string; paidAt: Date },
) {
  const target = await tx.order.findUnique({ where: { id: orderId } });
  if (!target) throw new BillingError(404, '订单不存在');
  await lockAccount(tx, target.userId);
  await synchronize(tx, target.userId, now);
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { planVersion: true },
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
    paidAt.getTime() < order.createdAt.getTime() - (receipt ? 1000 : 0) ||
    order.endsAt <= now
  )
    throw new BillingError(409, '订单已取消或过期，请重新申请');
  const user = await tx.user.findUniqueOrThrow({ where: { id: order.userId } });
  if (user.status !== 'ACTIVE') throw new BillingError(409, '账号已停用，不能开通订阅');
  let subscription = await tx.subscription.findFirst({
    where: { userId: user.id, status: { in: ['ACTIVE', 'PAST_DUE'] } },
  });
  if (order.subscriptionId) {
    if (
      !subscription ||
      subscription.id !== order.subscriptionId ||
      subscription.paidThrough.getTime() !== order.startsAt.getTime()
    )
      throw new BillingError(409, '订阅状态已变化，请重新申请');
    subscription = await tx.subscription.update({
      where: { id: subscription.id },
      data: { paidThrough: order.endsAt },
    });
  } else {
    if (subscription) throw new BillingError(409, '已有有效订阅，请取消重复申请');
    subscription = await tx.subscription.create({
      data: {
        userId: user.id,
        planVersionId: order.planVersionId,
        startedAt: order.startsAt,
        paidThrough: order.endsAt,
        anchorDay: 1,
        anchorTimezone: BILLING_TIMEZONE,
      },
    });
  }
  const period = await tx.subscriptionPeriod.create({
    data: {
      userId: user.id,
      subscriptionId: subscription.id,
      planVersionId: order.planVersionId,
      startsAt: order.startsAt,
      endsAt: order.endsAt,
    },
  });
  const grant = await tx.creditGrant.create({
    data: {
      userId: user.id,
      periodId: period.id,
      source: 'SUBSCRIPTION',
      sourceKey: `subscription:${period.id}`,
      amount: order.planVersion.monthlyCredits,
      remaining: order.planVersion.monthlyCredits,
      validFrom: order.startsAt,
      expiresAt: order.endsAt,
    },
  });
  await tx.creditLedger.create({
    data: {
      userId: user.id,
      grantId: grant.id,
      kind: 'GRANT',
      deltaRemaining: grant.amount,
      deltaHeld: 0n,
      operationKey: `grant:${period.id}`,
      reason: '月度套餐积分',
      actorId,
    },
  });
  // 微信收款凭据由验签入口在本事务内记录；人工收款在此追加事件。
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
        amountMinor: order.amountMinor.toString(),
        currency: order.currency,
        userId: user.id,
      },
    },
  });
  return tx.order.update({
    where: { id: order.id },
    data: {
      status: 'PAID',
      paidAt,
      paymentProvider: receipt ? 'WECHAT' : 'MANUAL',
      subscriptionId: subscription.id,
      periodId: period.id,
    },
  });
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
    grant.expiresAt <= now ||
    grant.held !== 0n ||
    grant.remaining !== grant.amount
  )
    throw new BillingError(409, '仅可登记有效期内、未使用且未冻结的套餐全额退款');
  const subscription = await tx.subscription.findUniqueOrThrow({
    where: { id: order.subscriptionId },
  });
  if (subscription.paidThrough.getTime() !== order.endsAt.getTime())
    throw new BillingError(409, '请先处理后续已付周期的退款');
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
    data: order.startsAt <= now ? { status: 'CANCELED' } : { paidThrough: order.startsAt },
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
  return tx.order.update({ where: { id: orderId }, data: { status: 'REFUNDED', refundedAt: now } });
}

// Worker 定时清理，逐用户短事务；停机补跑也不会凭空续费或发放过期额度。
export async function maintainBilling(db: PrismaClient, now = new Date(), limit = 200) {
  const accounts = await db.creditAccount.findMany({
    where: {
      OR: [
        {
          grants: {
            some: { expiresAt: { lte: now }, remaining: { gt: db.creditGrant.fields.held } },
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
