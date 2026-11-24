import type { Prisma, PrismaClient, PromotionOrder } from '@prisma/client';
import { BillingError } from '../../billing/src/calendar';

type Tx = Prisma.TransactionClient;

export const promotionRuleFields = {
  revision: true,
  enabled: true,
  directBps: true,
  manualEnabled: true,
  holdHours: true,
  createdAt: true,
} satisfies Prisma.PromotionRuleSelect;

export const currentPromotionRule = (tx: Tx) =>
  tx.promotionRule.findFirstOrThrow({ orderBy: { revision: 'desc' }, select: promotionRuleFields });

export const promotionCredits = (netMinor: bigint, rateBps: number) =>
  (netMinor * BigInt(rateBps)) / 10000n;

export async function snapshotPromotion(tx: Tx, orderId: string, buyerId: string) {
  const source = await tx.promotionReferral.findUnique({
    where: { buyerId },
    select: { directId: true },
  });
  if (!source) return;
  const rule = await currentPromotionRule(tx);
  if (!rule.enabled || rule.directBps === 0) return;
  await tx.promotionOrder.create({
    data: {
      orderId,
      ruleRevision: rule.revision,
      rewards: { create: { userId: source.directId, level: 1, rateBps: rule.directBps } },
    },
  });
}

export async function lockPromotionOrder(tx: Tx, orderId: string) {
  await tx.$queryRaw`SELECT "orderId" FROM "PromotionOrder" WHERE "orderId" = ${orderId}::uuid FOR UPDATE`;
  return tx.promotionOrder.findUnique({ where: { orderId }, include: { rule: true } });
}

export async function recordPromotionPayment(
  tx: Tx,
  orderId: string,
  now: Date,
  channel: 'MANUAL' | 'WECHAT',
  paidMinor: bigint | null,
  queried = false,
) {
  const order = await lockPromotionOrder(tx, orderId);
  if (!order || (channel === 'MANUAL' && !order.rule.manualEnabled)) return;
  const settleAfter = order.settleAfter ?? new Date(now.getTime() + order.rule.holdHours * 3600000);
  const missing = order.paidMinor === null && paidMinor === null;
  const inconsistent =
    order.paidMinor !== null && paidMinor !== null && order.paidMinor !== paidMinor;
  const reason = missing || inconsistent ? 'PAYMENT_AMOUNT' : null;
  // 观察到退款后须凭已验签的退款单核对，后续收款查询不能解除该暂停。
  const reviewReason = order.reviewReason === 'WECHAT_REFUND' ? order.reviewReason : reason;
  const verified = order.settleAfter && !order.reviewReason && order.nextCheckAt === null;
  let nextCheckAt: Date | null = null;
  if (
    channel === 'WECHAT' &&
    !order.settledAt &&
    reviewReason !== 'WECHAT_REFUND' &&
    (order.paidMinor ?? paidMinor) !== 0n
  ) {
    if (reason) nextCheckAt = new Date(now.getTime() + 300000);
    else if (!verified && !(queried && now >= settleAfter)) nextCheckAt = settleAfter;
  }
  await tx.promotionOrder.update({
    where: { orderId },
    data: {
      channel,
      settleAfter,
      paidMinor: order.paidMinor ?? paidMinor,
      reviewReason,
      nextCheckAt,
    },
  });
}

export async function flagPromotionRefund(tx: Tx, orderId: string) {
  const order = await lockPromotionOrder(tx, orderId);
  if (!order || order.channel !== 'WECHAT') return;
  await tx.promotionOrder.update({
    where: { orderId },
    data: { reviewReason: 'WECHAT_REFUND', nextCheckAt: null },
  });
}

type Entry = {
  userId: string;
  operationKey: string;
  delta: bigint;
  reason: string;
} & (
  | { kind: 'GRANT' | 'REFUND'; orderId: string; level: number }
  | { kind: 'ADJUST' }
  | { kind: 'REDEEM' | 'REDEEM_BACK'; redemptionId: string }
);

export async function lockPromotionAccount(tx: Tx, userId: string) {
  await tx.promotionAccount.createMany({ data: { userId }, skipDuplicates: true });
  const [account] = await tx.$queryRaw<{ balance: bigint }[]>`
    SELECT balance FROM "PromotionAccount" WHERE "userId" = ${userId}::uuid FOR NO KEY UPDATE`;
  return account!;
}

export async function postPromotionEntry(tx: Tx, entry: Entry) {
  if (!entry.delta) return false;
  await lockPromotionAccount(tx, entry.userId);
  const inserted = await tx.promotionLedger.createMany({ data: entry, skipDuplicates: true });
  if (!inserted.count) return false;
  await tx.promotionAccount.update({
    where: { userId: entry.userId },
    data: { balance: { increment: entry.delta } },
  });
  return true;
}

async function syncRewards(
  tx: Tx,
  order: PromotionOrder,
  operation: { kind: 'GRANT' | 'REFUND'; key: string; reason: string },
) {
  const rewards = await tx.promotionReward.findMany({
    where: { orderId: order.orderId },
    orderBy: { userId: 'asc' },
  });
  for (const reward of rewards) {
    const target = promotionCredits(order.paidMinor! - order.refundedMinor, reward.rateBps);
    if (target === reward.credited) continue;
    await postPromotionEntry(tx, {
      userId: reward.userId,
      orderId: order.orderId,
      level: reward.level,
      kind: operation.kind,
      operationKey: `promotion:${operation.key}:${order.orderId}:${reward.level}`,
      delta: target - reward.credited,
      reason: operation.reason,
    });
    await tx.promotionReward.update({
      where: { orderId_level: { orderId: order.orderId, level: reward.level } },
      data: { credited: target },
    });
  }
}

export async function settlePromotion(tx: Tx, orderId: string, now: Date) {
  const order = await lockPromotionOrder(tx, orderId);
  if (
    !order?.settleAfter ||
    order.settleAfter > now ||
    order.settledAt ||
    order.paused ||
    order.reviewReason ||
    order.nextCheckAt ||
    order.paidMinor === null
  )
    return false;
  await syncRewards(tx, order, { kind: 'GRANT', key: 'grant', reason: '推广订单奖励到账' });
  await tx.promotionOrder.update({ where: { orderId }, data: { settledAt: now } });
  return true;
}

export async function settleDuePromotions(db: PrismaClient, now = new Date()) {
  const candidates = await db.promotionOrder.findMany({
    where: {
      settleAfter: { lte: now },
      settledAt: null,
      reviewReason: null,
      nextCheckAt: null,
      paused: false,
      paidMinor: { not: null },
    },
    orderBy: [{ settleAfter: 'asc' }, { orderId: 'asc' }],
    take: 50,
    select: { orderId: true },
  });
  let count = 0;
  for (const { orderId } of candidates) {
    if (await db.$transaction((tx) => settlePromotion(tx, orderId, now))) count++;
  }
  return count;
}

export async function recordPromotionRefund(
  tx: Tx,
  orderId: string,
  refund: { key: string; amountMinor: bigint; paidMinor: bigint },
) {
  const order = await lockPromotionOrder(tx, orderId);
  if (!order?.settleAfter || !order.channel) return false;
  const previous = await tx.promotionRefund.findUnique({ where: { key: refund.key } });
  if (previous) {
    if (previous.orderId !== orderId || previous.amountMinor !== refund.amountMinor)
      throw new BillingError(409, '退款凭据已用于不同的订单或金额');
    return false;
  }
  const total = order.paidMinor ?? refund.paidMinor;
  const refundedMinor = order.refundedMinor + refund.amountMinor;
  if (total !== refund.paidMinor || refund.amountMinor < 0n || refundedMinor > total)
    throw new BillingError(409, '退款金额与已确认实付金额不一致');
  await tx.promotionRefund.create({
    data: { key: refund.key, orderId, amountMinor: refund.amountMinor },
  });
  const updated = await tx.promotionOrder.update({
    where: { orderId },
    data: {
      paidMinor: total,
      refundedMinor,
      ...(refundedMinor === total ? { reviewReason: null, nextCheckAt: null } : {}),
    },
  });
  if (updated.settledAt)
    await syncRewards(tx, updated, {
      kind: 'REFUND',
      key: refund.key,
      reason: '订单退款冲正推广积分',
    });
  return true;
}
