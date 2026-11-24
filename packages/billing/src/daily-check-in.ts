import type { Prisma } from '@prisma/client';
import {
  DAILY_CHECK_IN_SOURCE,
  type DailyCheckInReceipt,
  type DailyCheckInStatus,
} from '../../contracts/src/billing';
import { creditsString } from '../../contracts/src/credits';
import { BillingError } from './calendar';
import { findActiveSubscriptionPeriod, lockAccount, requireActiveSubscription } from './credits';

type Tx = Prisma.TransactionClient;
export const dailyCheckInGrantInclude = {
  grant: { select: { amount: true, expiresAt: true, revokedAt: true } },
} as const;

export function businessDateAt(now: Date) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

function dateColumn(businessDate: string) {
  return new Date(`${businessDate}T00:00:00.000Z`);
}

export function dailyCheckInReceipt(
  entry: Prisma.DailyCheckInGetPayload<{ include: typeof dailyCheckInGrantInclude }>,
): DailyCheckInReceipt {
  return {
    grantId: entry.grantId,
    businessDate: entry.businessDate.toISOString().slice(0, 10),
    amount: creditsString(entry.grant.amount),
    claimedAt: entry.claimedAt.toISOString(),
    expiresAt: entry.grant.expiresAt.toISOString(),
    revokedAt: entry.grant.revokedAt?.toISOString() ?? null,
  };
}

export async function dailyCheckInStatus(
  tx: Tx,
  userId: string,
  now = new Date(),
): Promise<DailyCheckInStatus> {
  const settings = await tx.dailyCheckInSettings.findUniqueOrThrow({ where: { id: 'default' } });
  if (!settings.enabled) return { state: 'UNAVAILABLE' };
  const period = await findActiveSubscriptionPeriod(tx, userId, now);
  if (!period) return { state: 'UNAVAILABLE' };

  const businessDate = businessDateAt(now);
  const today = await tx.dailyCheckIn.findUnique({
    where: { userId_businessDate: { userId, businessDate: dateColumn(businessDate) } },
    include: dailyCheckInGrantInclude,
  });
  const nextMidnight = new Date(`${businessDate}T00:00:00+08:00`).getTime() + 86400000;
  const refreshAfterMs = Math.min(period.endsAt.getTime(), nextMidnight) - now.getTime();
  return today
    ? { state: 'CLAIMED', receipt: dailyCheckInReceipt(today), refreshAfterMs }
    : {
        state: 'AVAILABLE',
        businessDate,
        amount: creditsString(settings.rewardAmount),
        expiresAt: period.endsAt.toISOString(),
        refreshAfterMs,
      };
}

export async function claimDailyCheckIn(
  tx: Tx,
  userId: string,
  expectedDate: string,
  clock = () => new Date(),
): Promise<DailyCheckInReceipt> {
  const creditEpoch = await lockAccount(tx, userId);
  const businessDate = dateColumn(expectedDate);
  const previous = await tx.dailyCheckIn.findUnique({
    where: { userId_businessDate: { userId, businessDate } },
    include: dailyCheckInGrantInclude,
  });
  if (previous) return dailyCheckInReceipt(previous);

  // Keep activity changes atomic with issuance. Use the time after waiting for both locks.
  await tx.$queryRaw`SELECT "id" FROM "DailyCheckInSettings" WHERE "id" = 'default' FOR SHARE`;
  const settings = await tx.dailyCheckInSettings.findUniqueOrThrow({ where: { id: 'default' } });
  const now = clock();
  if (businessDateAt(now) !== expectedDate)
    throw new BillingError(409, '签到日期已更新，请刷新后领取');
  if (!settings.enabled) throw new BillingError(409, '每日签到活动当前未开放');
  const period = await requireActiveSubscription(tx, userId, now);
  const key = `daily-check-in:${userId}:${expectedDate}`;
  const grant = await tx.creditGrant.create({
    data: {
      userId,
      creditEpoch,
      source: DAILY_CHECK_IN_SOURCE,
      sourceKey: key,
      amount: settings.rewardAmount,
      remaining: settings.rewardAmount,
      validFrom: now,
      expiresAt: period.endsAt,
    },
  });
  await tx.creditLedger.create({
    data: {
      userId,
      grantId: grant.id,
      kind: 'GRANT',
      deltaRemaining: grant.amount,
      deltaHeld: 0n,
      operationKey: key,
      reason: '每日签到奖励',
      createdAt: now,
    },
  });
  const entry = await tx.dailyCheckIn.create({
    data: { userId, businessDate, periodId: period.id, grantId: grant.id, claimedAt: now },
    include: dailyCheckInGrantInclude,
  });
  return dailyCheckInReceipt(entry);
}

// The caller holds the same account lock as claims and consumption.
export async function revokeDailyCheckInGrants(
  tx: Tx,
  userId: string,
  periodId: string,
  actorId: string,
  now: Date,
) {
  const entries = await tx.dailyCheckIn.findMany({
    where: { userId, periodId },
    include: { grant: true },
  });
  if (entries.some(({ grant }) => grant.held !== 0n || grant.remaining !== grant.amount))
    throw new BillingError(409, '该周期的签到积分已有消费或冻结，无法登记全额退款');
  for (const { grant } of entries) {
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
        operationKey: `daily-check-in-refund:${grant.id}`,
        reason: '订阅退款撤回签到积分',
        actorId,
        createdAt: now,
      },
    });
  }
}
