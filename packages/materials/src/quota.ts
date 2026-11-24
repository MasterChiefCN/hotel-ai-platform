import { Prisma } from '@prisma/client';

// The caller joins StorageAccount as a. A user without an account still has a quota.
export function materialQuotaJoin(userId: Prisma.Sql, now: Date) {
  return Prisma.sql`
    JOIN "MaterialSettings" material_settings ON material_settings.id = 'default'
    LEFT JOIN LATERAL (
      SELECT v."materialQuotaBytes" AS bytes
      FROM "Subscription" subscription
      JOIN "SubscriptionPeriod" p
        ON p."subscriptionId" = subscription.id AND p."userId" = subscription."userId"
      JOIN "PlanVersion" v ON v.id = p."planVersionId"
      WHERE subscription."userId" = ${userId} AND subscription.status = 'ACTIVE'
        AND p."startsAt" <= ${now} AND p."endsAt" > ${now}
        AND p."voidedAt" IS NULL AND p."terminatedAt" IS NULL
      ORDER BY p."startsAt" DESC
      LIMIT 1
    ) plan_quota ON true
    CROSS JOIN LATERAL (
      SELECT COALESCE(GREATEST(plan_quota.bytes, a."quotaOverride"),
                      material_settings."defaultQuotaBytes") AS bytes,
        CASE
          WHEN plan_quota.bytes IS NOT NULL
            AND (a."quotaOverride" IS NULL OR plan_quota.bytes >= a."quotaOverride") THEN 'PLAN'
          WHEN a."quotaOverride" IS NOT NULL THEN 'PERSONAL'
          ELSE 'PLATFORM_DEFAULT'
        END AS source
    ) material_quota`;
}
