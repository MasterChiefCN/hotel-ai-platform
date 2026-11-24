import type { Prisma } from '@prisma/client';
import {
  SUBSCRIPTION_GIFT_SOURCE,
  type SubscriptionGiftOptions,
} from '../../contracts/src/billing';
import { creditsString } from '../../contracts/src/credits';
import { periodEnd } from '../../contracts/src/subscription-policy';
import { BillingError } from './calendar';
import { lockAccount } from './credits';
import {
  activeSubscription,
  availablePlanVersion,
  issueSubscriptionPeriod,
  synchronize,
} from './subscriptions';

type Tx = Prisma.TransactionClient;

async function giftTarget(tx: Tx, userId: string, now: Date) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
  if (!user) throw new BillingError(404, '用户不存在');
  const state = await activeSubscription(tx, userId, now);
  let blockedReason: string | null = null;
  if (user.status !== 'ACTIVE') blockedReason = '账号已停用，不能赠送订阅';
  else if (
    await tx.order.findFirst({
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
    })
  )
    blockedReason = '该账号有待付款或待核对的订单，请先处理订单';
  else if (state.next) blockedReason = '该账号的下一期已安排';
  return { ...state, blockedReason };
}

export async function subscriptionGiftOptions(
  tx: Tx,
  userId: string,
  clock = () => new Date(),
): Promise<SubscriptionGiftOptions> {
  await lockAccount(tx, userId);
  const now = clock();
  const { current, blockedReason } = await giftTarget(tx, userId, now);
  if (blockedReason) return { blockedReason };
  const plans = await tx.plan.findMany({
    where: { kind: 'PAID', enabled: true, ...(current ? { id: current.planVersion.planId } : {}) },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: {
      name: true,
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
        select: { id: true, periodCredits: true },
      },
    },
  });
  const options = plans.flatMap(({ name, versions: [version] }) =>
    version
      ? [
          {
            planVersionId: version.id,
            planName: name,
            periodCredits: creditsString(version.periodCredits),
          },
        ]
      : [],
  );
  if (!options.length)
    return { blockedReason: current ? '当前套餐已下架，无法赠送下一期' : '暂无可赠送的上架套餐' };
  const startsAt = current?.endsAt ?? now;
  return {
    blockedReason: null,
    currentPeriodId: current?.id ?? null,
    startsAt: startsAt.toISOString(),
    endsAt: periodEnd(startsAt).toISOString(),
    plans: options,
  };
}

export async function createSubscriptionGift(
  tx: Tx,
  userId: string,
  actorId: string,
  input: {
    planVersionId: string;
    expectedCurrentPeriodId: string | null;
    idempotencyKey: string;
    reason: string;
  },
  clock = () => new Date(),
) {
  const creditEpoch = await lockAccount(tx, userId);
  const prior = await tx.subscriptionGift.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } },
    include: { period: { select: { planVersionId: true } } },
  });
  if (prior) {
    if (
      prior.createdById !== actorId ||
      prior.period.planVersionId !== input.planVersionId ||
      prior.reason !== input.reason
    )
      throw new BillingError(409, '此赠送请求标识已用于另一笔赠送');
    return prior;
  }

  const now = clock();
  await synchronize(tx, userId, now);
  const { subscription, current, blockedReason } = await giftTarget(tx, userId, now);
  if ((current?.id ?? null) !== input.expectedCurrentPeriodId)
    throw new BillingError(409, '订阅排期已变化，请刷新预览后提交');
  if (blockedReason) throw new BillingError(409, blockedReason);
  const version = await availablePlanVersion(tx, input.planVersionId);
  if (current && current.planVersion.planId !== version.planId)
    throw new BillingError(409, '订阅有效期内仅可赠送同套餐下一期');

  const startsAt = current?.endsAt ?? now;
  const endsAt = periodEnd(startsAt);
  const owner = subscription
    ? await tx.subscription.update({
        where: { id: subscription.id },
        data: { paidThrough: endsAt },
      })
    : await tx.subscription.create({
        data: { userId, planVersionId: version.id, startedAt: startsAt, paidThrough: endsAt },
      });
  const period = await issueSubscriptionPeriod(tx, {
    userId,
    subscriptionId: owner.id,
    version,
    startsAt,
    creditEpoch,
    actorId,
    source: SUBSCRIPTION_GIFT_SOURCE,
    reason: '管理员赠送 · 30 天套餐积分',
  });
  const gift = await tx.subscriptionGift.create({
    data: {
      userId,
      periodId: period.id,
      createdById: actorId,
      idempotencyKey: input.idempotencyKey,
      reason: input.reason,
      createdAt: now,
    },
  });
  await tx.auditLog.create({
    data: {
      actorId,
      action: 'billing.subscription-gift',
      targetType: 'SubscriptionGift',
      targetId: gift.id,
      detail: {
        userId,
        periodId: period.id,
        planVersionId: version.id,
        credits: creditsString(version.periodCredits),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        reason: input.reason,
      },
    },
  });
  return gift;
}

export async function revokeSubscriptionGift(
  tx: Tx,
  giftId: string,
  actorId: string,
  reason: string,
  clock = () => new Date(),
) {
  const target = await tx.subscriptionGift.findUnique({ where: { id: giftId } });
  if (!target) throw new BillingError(404, '赠送记录不存在');
  await lockAccount(tx, target.userId);
  const gift = await tx.subscriptionGift.findUniqueOrThrow({
    where: { id: giftId },
    include: { period: true },
  });
  if (gift.revokedAt) {
    if (gift.revokedById !== actorId || gift.revokeReason !== reason)
      throw new BillingError(409, '该赠送已撤销');
    return gift;
  }

  const now = clock();
  const { subscription, current, next } = await activeSubscription(tx, gift.userId, now);
  if (!subscription || !current || next?.id !== gift.periodId || gift.period.startsAt <= now)
    throw new BillingError(409, '仅可撤销待生效的赠送订阅');
  const grant = await tx.creditGrant.findUniqueOrThrow({ where: { periodId: gift.periodId } });
  if (
    grant.source !== SUBSCRIPTION_GIFT_SOURCE ||
    grant.revokedAt ||
    grant.remaining !== grant.amount ||
    grant.held !== 0n
  )
    throw new BillingError(409, '赠送积分状态异常，无法撤销');

  await tx.subscriptionPeriod.update({
    where: { id: gift.periodId },
    data: { voidedAt: now },
  });
  await tx.creditGrant.update({
    where: { id: grant.id },
    data: { remaining: 0n, revokedAt: now },
  });
  await tx.creditLedger.create({
    data: {
      userId: gift.userId,
      grantId: grant.id,
      kind: 'ADJUST',
      deltaRemaining: -grant.amount,
      deltaHeld: 0n,
      operationKey: `gift-revoke:${gift.id}`,
      reason: '待生效的赠送订阅已撤销',
      actorId,
    },
  });
  await tx.subscription.update({
    where: { id: subscription.id },
    data: { paidThrough: current.endsAt },
  });
  await tx.auditLog.create({
    data: {
      actorId,
      action: 'billing.subscription-gift-revoked',
      targetType: 'SubscriptionGift',
      targetId: gift.id,
      detail: { userId: gift.userId, periodId: gift.periodId, reason },
    },
  });
  return tx.subscriptionGift.update({
    where: { id: gift.id },
    data: { revokedById: actorId, revokedAt: now, revokeReason: reason },
  });
}
