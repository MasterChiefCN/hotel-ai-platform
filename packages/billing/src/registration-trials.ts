import type { Prisma } from '@prisma/client';
import { REGISTRATION_TRIAL_SOURCE } from '../../contracts/src/billing';
import { creditsString } from '../../contracts/src/credits';
import { periodEnd } from '../../contracts/src/subscription-policy';
import { lockAccount } from './credits';
import { businessDateAt } from './daily-check-in';
import { issueSubscriptionPeriod, planTerms } from './subscriptions';

type Tx = Prisma.TransactionClient;

export function countRegistrationTrialsToday(tx: Tx, now: Date) {
  const start = new Date(businessDateAt(now) + 'T00:00:00+08:00');
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return tx.registrationTrial.count({ where: { grantedAt: { gte: start, lt: end } } });
}

export async function issueRegistrationTrial(tx: Tx, userId: string, clock = () => new Date()) {
  const campaign = await tx.registrationTrialSettings.findUnique({
    where: { id: 'default' },
    select: { planId: true },
  });
  if (!campaign?.planId) return;
  const creditEpoch = await lockAccount(tx, userId);
  // The same lock serializes campaign changes and capped grants across API processes.
  const [settings] = await tx.$queryRaw<{ planId: string | null; dailyLimit: number | null }[]>`
    SELECT "planId", "dailyLimit" FROM "RegistrationTrialSettings" WHERE id = 'default' FOR UPDATE`;
  if (!settings?.planId) return;
  if (await tx.registrationTrial.findUnique({ where: { userId } })) return;

  const startsAt = clock();
  if (
    settings.dailyLimit !== null &&
    (await countRegistrationTrialsToday(tx, startsAt)) >= settings.dailyLimit
  )
    return;

  const plan = await tx.plan.findFirstOrThrow({
    where: { id: settings.planId, kind: 'GIFT_ONLY', priceMinor: 0n },
  });
  const subscription = await tx.subscription.create({
    data: {
      userId,
      planId: plan.id,
      startedAt: startsAt,
      paidThrough: periodEnd(startsAt),
    },
  });
  const period = await issueSubscriptionPeriod(tx, {
    userId,
    subscriptionId: subscription.id,
    terms: planTerms(plan),
    startsAt,
    creditEpoch,
    actorId: null,
    source: REGISTRATION_TRIAL_SOURCE,
    reason: '新用户体验积分',
  });
  await tx.registrationTrial.create({ data: { userId, periodId: period.id, grantedAt: startsAt } });
  await tx.auditLog.create({
    data: {
      action: 'billing.registration-trial-issued',
      targetType: 'SubscriptionPeriod',
      targetId: period.id,
      detail: {
        userId,
        planId: plan.id,
        planRevision: plan.revision,
        credits: creditsString(plan.periodCredits),
      },
    },
  });
}
