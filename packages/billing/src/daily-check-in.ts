import type { DailyCheckInSettings, Prisma } from '@prisma/client';
import {
  DAILY_CHECK_IN_SOURCE,
  type DailyCheckInReceipt,
  type DailyCheckInStatus,
  type DailyCheckInExpiration,
  type DailyCheckInSettingsView,
} from '../../contracts/src/billing';
import { creditsString } from '../../contracts/src/credits';
import { BillingError } from './calendar';
import { findActiveSubscriptionPeriod, lockAccount, requireActiveSubscription } from './credits';

type Tx = Prisma.TransactionClient;
const DAY_MS = 86400000;
export const dailyCheckInGrantInclude = {
  grant: { select: { amount: true, expiresAt: true, revokedAt: true } },
} as const;

export function dailyCheckInSettingsView(settings: DailyCheckInSettings): DailyCheckInSettingsView {
  const {
    enabled,
    rewardAmount,
    rewardMode,
    streakRewards,
    revision,
    expirationMode,
    expirationHours,
  } = settings;
  return {
    enabled,
    rewardAmount: creditsString(rewardAmount),
    rewardPolicy: { mode: rewardMode, streakAmounts: streakRewards.map(creditsString) },
    revision,
    expiration:
      expirationMode === 'DURATION'
        ? { mode: expirationMode, hours: expirationHours! }
        : { mode: expirationMode },
  };
}

function checkInExpiresAt(expiration: DailyCheckInExpiration, now: Date, periodEnd: Date) {
  switch (expiration.mode) {
    case 'DURATION':
      return new Date(now.getTime() + expiration.hours * 3600000);
    case 'BUSINESS_DAY_END':
      return nextBusinessMidnight(businessDateAt(now));
    case 'SUBSCRIPTION_END':
      return periodEnd;
    case 'PERMANENT':
      return null;
  }
}

export function businessDateAt(now: Date) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

function nextBusinessMidnight(businessDate: string) {
  const midnight = new Date(businessDate + 'T00:00:00+08:00');
  return new Date(midnight.getTime() + DAY_MS);
}

function dateColumn(businessDate: string) {
  return new Date(`${businessDate}T00:00:00.000Z`);
}

async function checkInReward(tx: Tx, userId: string, date: Date, settings: DailyCheckInSettings) {
  if (settings.rewardMode === 'FIXED') return { amount: settings.rewardAmount };

  const dateMs = date.getTime();
  const dates = await tx.dailyCheckIn.findMany({
    where: {
      userId,
      businessDate: {
        gte: new Date(dateMs - (settings.streakRewards.length - 1) * DAY_MS),
        lt: date,
      },
    },
    orderBy: { businessDate: 'desc' },
    select: { businessDate: true },
  });
  // The reward caps at the last tier. The nearest gap breaks continuity.
  let index = 0;
  for (const { businessDate } of dates) {
    if (dateMs - businessDate.getTime() !== (index + 1) * DAY_MS) break;
    index++;
  }
  return { amount: settings.streakRewards[index]!, streakTier: index + 1 };
}

export function dailyCheckInReceipt(
  entry: Prisma.DailyCheckInGetPayload<{ include: typeof dailyCheckInGrantInclude }>,
): DailyCheckInReceipt {
  return {
    grantId: entry.grantId,
    businessDate: entry.businessDate.toISOString().slice(0, 10),
    amount: creditsString(entry.grant.amount),
    claimedAt: entry.claimedAt.toISOString(),
    expiresAt: entry.grant.expiresAt?.toISOString() ?? null,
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
  const date = dateColumn(businessDate);
  const today = await tx.dailyCheckIn.findUnique({
    where: { userId_businessDate: { userId, businessDate: date } },
    include: dailyCheckInGrantInclude,
  });
  const nextMidnight = nextBusinessMidnight(businessDate).getTime();
  const refreshAfterMs = Math.min(period.endsAt.getTime(), nextMidnight) - now.getTime();
  const { amount, streakTier } = await checkInReward(tx, userId, date, settings);
  const streak =
    streakTier === undefined
      ? undefined
      : {
          nextAmount: creditsString(
            settings.streakRewards[Math.min(streakTier, settings.streakRewards.length - 1)]!,
          ),
          atLastTier: streakTier === settings.streakRewards.length,
        };
  if (today)
    return { state: 'CLAIMED', receipt: dailyCheckInReceipt(today), streak, refreshAfterMs };
  const { expiration } = dailyCheckInSettingsView(settings);
  return {
    state: 'AVAILABLE',
    businessDate,
    amount: creditsString(amount),
    ...(streakTier !== undefined ? { streakTier, streak } : {}),
    expiration,
    expiresAt: checkInExpiresAt(expiration, now, period.endsAt)?.toISOString() ?? null,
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
  const { amount } = await checkInReward(tx, userId, businessDate, settings);
  const key = `daily-check-in:${userId}:${expectedDate}`;
  const grant = await tx.creditGrant.create({
    data: {
      userId,
      creditEpoch,
      source: DAILY_CHECK_IN_SOURCE,
      sourceKey: key,
      amount,
      remaining: amount,
      validFrom: now,
      expiresAt: checkInExpiresAt(
        dailyCheckInSettingsView(settings).expiration,
        now,
        period.endsAt,
      ),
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
    include: {
      grant: {
        include: { entries: { where: { kind: 'EXPIRE' }, select: { deltaRemaining: true } } },
      },
    },
  });
  for (const { grant } of entries) {
    const expired = grant.entries.reduce((sum, entry) => sum - entry.deltaRemaining, 0n);
    if (grant.held !== 0n || grant.remaining + expired !== grant.amount)
      throw new BillingError(409, '该周期的签到积分已有消费或冻结，无法登记全额退款');
    if (grant.remaining === 0n) continue;
    await tx.creditGrant.update({
      where: { id: grant.id },
      data: { remaining: 0n, revokedAt: now },
    });
    await tx.creditLedger.create({
      data: {
        userId,
        grantId: grant.id,
        kind: 'ADJUST',
        deltaRemaining: -grant.remaining,
        deltaHeld: 0n,
        operationKey: `daily-check-in-refund:${grant.id}`,
        reason: '订阅退款撤回签到积分',
        actorId,
        createdAt: now,
      },
    });
  }
}
