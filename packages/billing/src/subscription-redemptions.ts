import type { Plan, Prisma } from '@prisma/client';
import { PROMOTION_REDEMPTION_SOURCE } from '../../contracts/src/billing';
import { periodEnd } from '../../contracts/src/subscription-policy';
import { BillingError } from './calendar';
import {
  activeSubscription,
  issueSubscriptionPeriod,
  pendingSubscriptionOrder,
  planTerms,
  synchronize,
  terminatePeriodForUpgrade,
} from './subscriptions';

type Tx = Prisma.TransactionClient;

export async function subscriptionRedemptionTarget(
  tx: Tx,
  userId: string,
  planId: string,
  now: Date,
) {
  const { subscription, current, next } = await activeSubscription(tx, userId, now);
  if (await pendingSubscriptionOrder(tx, userId, now))
    throw new BillingError(409, '你有待付款或待核对的订单，请先处理订单');
  if (next) throw new BillingError(409, '你的下一期已安排，请在下期生效后再兑换');
  const fromTrial = Boolean(current?.registrationTrial);
  if (current && !fromTrial && current.planId !== planId)
    throw new BillingError(409, '当前订阅有效期内仅可兑换同套餐下一期');
  const scheduled = Boolean(current && !fromTrial);
  const startsAt = scheduled && current ? current.endsAt : now;
  return { subscription, current, fromTrial, scheduled, startsAt, endsAt: periodEnd(startsAt) };
}

export async function issuePromotionSubscription(
  tx: Tx,
  userId: string,
  plan: Plan,
  creditEpoch: number,
  now: Date,
  expected: { currentPeriodId: string | null; scheduledStart: string | null },
) {
  await synchronize(tx, userId, now);
  const state = await subscriptionRedemptionTarget(tx, userId, plan.id, now);
  if (
    (state.current?.id ?? null) !== expected.currentPeriodId ||
    (state.scheduled ? state.startsAt.toISOString() : null) !== expected.scheduledStart
  )
    throw new BillingError(409, '订阅排期已变化，请刷新兑换预览');

  const epoch =
    state.fromTrial && state.current
      ? await terminatePeriodForUpgrade(tx, userId, state.current.id, now)
      : creditEpoch;
  const owner = state.subscription
    ? await tx.subscription.update({
        where: { id: state.subscription.id },
        data: { paidThrough: state.endsAt, planId: plan.id },
      })
    : await tx.subscription.create({
        data: {
          userId,
          planId: plan.id,
          startedAt: state.startsAt,
          paidThrough: state.endsAt,
        },
      });
  return issueSubscriptionPeriod(tx, {
    userId,
    subscriptionId: owner.id,
    terms: planTerms(plan),
    startsAt: state.startsAt,
    creditEpoch: epoch,
    actorId: userId,
    source: PROMOTION_REDEMPTION_SOURCE,
    reason: '推广积分兑换 · 30 天套餐积分',
  });
}

export async function revokePromotionSubscription(
  tx: Tx,
  userId: string,
  periodId: string,
  actorId: string,
  now: Date,
) {
  const { subscription, current, next } = await activeSubscription(tx, userId, now);
  if (!subscription || !current || next?.id !== periodId)
    throw new BillingError(409, '仅可撤销待生效的订阅兑换');
  const grant = await tx.creditGrant.findUniqueOrThrow({ where: { periodId } });
  if (
    grant.source !== PROMOTION_REDEMPTION_SOURCE ||
    grant.revokedAt ||
    grant.remaining !== grant.amount ||
    grant.held !== 0n
  )
    throw new BillingError(409, '套餐积分状态异常，无法撤销');

  await tx.subscriptionPeriod.update({ where: { id: periodId }, data: { voidedAt: now } });
  await tx.subscription.update({
    where: { id: subscription.id },
    data: { paidThrough: current.endsAt },
  });
  await tx.creditGrant.update({
    where: { id: grant.id },
    data: { remaining: 0n, revokedAt: now },
  });
  await tx.creditLedger.create({
    data: {
      userId,
      grantId: grant.id,
      kind: 'ADJUST',
      deltaRemaining: -grant.amount,
      deltaHeld: 0n,
      operationKey: `promotion-redemption-revoke:${periodId}`,
      reason: '待生效的订阅兑换已撤销',
      actorId,
    },
  });
}
