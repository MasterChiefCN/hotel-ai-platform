BEGIN;

ALTER TABLE "Plan"
  ADD COLUMN revision INTEGER,
  ADD COLUMN "periodCredits" BIGINT,
  ADD COLUMN "priceMinor" BIGINT,
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'CNY',
  ADD COLUMN "billingDays" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN concurrency INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "materialQuotaBytes" BIGINT,
  ADD COLUMN "salePriceMinor" BIGINT,
  ADD COLUMN "saleStartsAt" TIMESTAMPTZ(3),
  ADD COLUMN "saleEndsAt" TIMESTAMPTZ(3),
  ADD COLUMN "showCompareAtPrice" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN entitlements JSONB;

UPDATE "Plan" AS plan SET
  revision = latest.version,
  "periodCredits" = latest."periodCredits",
  "priceMinor" = latest."priceMinor",
  currency = latest.currency,
  "billingDays" = latest."billingDays",
  concurrency = latest.concurrency,
  "materialQuotaBytes" = latest."materialQuotaBytes",
  "salePriceMinor" = latest."salePriceMinor",
  "saleStartsAt" = latest."saleStartsAt",
  "saleEndsAt" = latest."saleEndsAt",
  "showCompareAtPrice" = latest."showCompareAtPrice",
  entitlements = latest.entitlements
FROM (
  SELECT DISTINCT ON ("planId") *
  FROM "PlanVersion"
  ORDER BY "planId", version DESC
) AS latest
WHERE plan.id = latest."planId";

ALTER TABLE "Plan"
  ALTER COLUMN revision SET DEFAULT 1,
  ALTER COLUMN revision SET NOT NULL,
  ALTER COLUMN "periodCredits" SET NOT NULL,
  ALTER COLUMN "priceMinor" SET NOT NULL,
  ALTER COLUMN entitlements SET NOT NULL,
  ADD CONSTRAINT plan_positive_limits CHECK (
    "periodCredits" > 0 AND "priceMinor" >= 0 AND "billingDays" = 30
    AND currency = 'CNY' AND concurrency > 0 AND revision > 0
  ),
  ADD CONSTRAINT plan_material_quota_gib CHECK (
    "materialQuotaBytes" IS NULL OR (
      "materialQuotaBytes" BETWEEN 1073741824 AND 1099511627776
      AND "materialQuotaBytes" % 1073741824 = 0
    )
  ),
  ADD CONSTRAINT plan_sale_window CHECK (
    ("salePriceMinor" IS NULL AND "saleStartsAt" IS NULL AND "saleEndsAt" IS NULL
      AND NOT "showCompareAtPrice")
    OR
    (kind = 'PAID' AND "salePriceMinor" IS NOT NULL AND "saleStartsAt" IS NOT NULL AND "saleEndsAt" IS NOT NULL
      AND "salePriceMinor" > 0 AND "salePriceMinor" < "priceMinor"
      AND isfinite("saleStartsAt") AND isfinite("saleEndsAt") AND "saleStartsAt" < "saleEndsAt")
  );

ALTER TABLE "Subscription" ADD COLUMN "planId" UUID;
ALTER TABLE "Order"
  ADD COLUMN "planId" UUID,
  ADD COLUMN "planRevision" INTEGER,
  ADD COLUMN "planName" VARCHAR(120),
  ADD COLUMN "regularPriceMinor" BIGINT,
  ADD COLUMN "periodCredits" BIGINT,
  ADD COLUMN "materialQuotaBytes" BIGINT,
  ADD COLUMN entitlements JSONB;
ALTER TABLE "SubscriptionPeriod"
  ADD COLUMN "planId" UUID,
  ADD COLUMN "planRevision" INTEGER,
  ADD COLUMN "planName" VARCHAR(120),
  ADD COLUMN "regularPriceMinor" BIGINT,
  ADD COLUMN "periodCredits" BIGINT,
  ADD COLUMN "materialQuotaBytes" BIGINT,
  ADD COLUMN entitlements JSONB;

UPDATE "Subscription" AS subscription SET "planId" = version."planId"
FROM "PlanVersion" AS version WHERE subscription."planVersionId" = version.id;

-- The old schema stored plan names on Plan only. Carry forward the name used by existing records.
UPDATE "Order" AS purchase SET
  "planId" = version."planId", "planRevision" = version.version, "planName" = plan.name,
  "regularPriceMinor" = version."priceMinor", "periodCredits" = version."periodCredits",
  "materialQuotaBytes" = version."materialQuotaBytes", entitlements = version.entitlements
FROM "PlanVersion" AS version JOIN "Plan" AS plan ON plan.id = version."planId"
WHERE purchase."planVersionId" = version.id;

-- Schedule and identity remain protected while the newly added terms are populated.
CREATE OR REPLACE FUNCTION protect_subscription_schedule() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW."userId", NEW."subscriptionId") IS DISTINCT FROM
        (OLD.id, OLD."userId", OLD."subscriptionId") THEN
      RAISE EXCEPTION 'immutable subscription period';
    END IF;
    IF (NEW."startsAt", NEW."endsAt", NEW."voidedAt", NEW."terminatedAt") IS NOT DISTINCT FROM
        (OLD."startsAt", OLD."endsAt", OLD."voidedAt", OLD."terminatedAt") THEN
      RETURN NEW;
    END IF;
    IF OLD."voidedAt" IS NOT NULL OR OLD."terminatedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'immutable subscription period';
    END IF;
  END IF;
  PERFORM 1 FROM "CreditAccount" WHERE "userId" = NEW."userId" FOR UPDATE;
  IF NEW."voidedAt" IS NULL AND EXISTS (
    SELECT 1 FROM "SubscriptionPeriod" p
    WHERE p."userId" = NEW."userId" AND p.id <> NEW.id AND p."voidedAt" IS NULL
      AND tstzrange(p."startsAt", COALESCE(p."terminatedAt", p."endsAt"), '[)') &&
        tstzrange(NEW."startsAt", COALESCE(NEW."terminatedAt", NEW."endsAt"), '[)')
  ) THEN
    RAISE EXCEPTION 'overlapping subscription periods';
  END IF;
  RETURN NEW;
END;
$$;

-- Flush the existing deferred grant checks before altering the table or removing its old columns.
SET CONSTRAINTS subscription_grant_period IMMEDIATE;

UPDATE "SubscriptionPeriod" AS period SET
  "planId" = version."planId", "planRevision" = version.version, "planName" = plan.name,
  "regularPriceMinor" = version."priceMinor", "periodCredits" = version."periodCredits",
  "materialQuotaBytes" = version."materialQuotaBytes", entitlements = version.entitlements
FROM "PlanVersion" AS version JOIN "Plan" AS plan ON plan.id = version."planId"
WHERE period."planVersionId" = version.id;

ALTER TABLE "Subscription"
  ALTER COLUMN "planId" SET NOT NULL,
  ADD CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId")
    REFERENCES "Plan"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "Order"
  ALTER COLUMN "planId" SET NOT NULL,
  ALTER COLUMN "planRevision" SET NOT NULL,
  ALTER COLUMN "planName" SET NOT NULL,
  ALTER COLUMN "regularPriceMinor" SET NOT NULL,
  ALTER COLUMN "periodCredits" SET NOT NULL,
  ALTER COLUMN entitlements SET NOT NULL,
  ADD CONSTRAINT "Order_planId_fkey" FOREIGN KEY ("planId")
    REFERENCES "Plan"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "SubscriptionPeriod"
  ALTER COLUMN "planId" SET NOT NULL,
  ALTER COLUMN "planRevision" SET NOT NULL,
  ALTER COLUMN "planName" SET NOT NULL,
  ALTER COLUMN "regularPriceMinor" SET NOT NULL,
  ALTER COLUMN "periodCredits" SET NOT NULL,
  ALTER COLUMN entitlements SET NOT NULL,
  ADD CONSTRAINT "SubscriptionPeriod_planId_fkey" FOREIGN KEY ("planId")
    REFERENCES "Plan"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION protect_order_snapshot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."userId", NEW."planId", NEW."planRevision", NEW."planName", NEW."regularPriceMinor",
      NEW."periodCredits", NEW."materialQuotaBytes", NEW.entitlements, NEW."orderNo", NEW."amountMinor",
      NEW.currency, NEW."idempotencyKey", NEW."startsAt", NEW."endsAt", NEW."expiresAt", NEW."createdAt",
      NEW.kind, NEW."basePeriodId")
    IS DISTINCT FROM
     (OLD."userId", OLD."planId", OLD."planRevision", OLD."planName", OLD."regularPriceMinor",
      OLD."periodCredits", OLD."materialQuotaBytes", OLD.entitlements, OLD."orderNo", OLD."amountMinor",
      OLD.currency, OLD."idempotencyKey", OLD."startsAt", OLD."endsAt", OLD."expiresAt", OLD."createdAt",
      OLD.kind, OLD."basePeriodId")
    OR (OLD.status IN ('PAID','REFUNDED') AND (NEW."paidAt", NEW."periodId", NEW."subscriptionId")
      IS DISTINCT FROM (OLD."paidAt", OLD."periodId", OLD."subscriptionId")) THEN
    RAISE EXCEPTION 'immutable order snapshot';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_plan_sale_order() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  plan "Plan";
  expected_price BIGINT;
BEGIN
  SELECT * INTO STRICT plan FROM "Plan" WHERE id = NEW."planId" FOR SHARE;
  SELECT CASE
    WHEN NEW."createdAt" >= plan."saleStartsAt" AND NEW."createdAt" < plan."saleEndsAt"
      THEN plan."salePriceMinor"
    ELSE plan."priceMinor"
  END INTO expected_price;
  IF plan.kind <> 'PAID' OR NOT plan.enabled
    OR (NEW."planRevision", NEW."planName", NEW."regularPriceMinor", NEW."periodCredits",
        NEW."materialQuotaBytes", NEW.entitlements, NEW.currency, NEW."amountMinor")
      IS DISTINCT FROM (plan.revision, plan.name, plan."priceMinor", plan."periodCredits",
        plan."materialQuotaBytes", plan.entitlements, plan.currency, expected_price) THEN
    RAISE EXCEPTION 'Order must use the plan and price effective at creation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION check_subscription_grant() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE target_period UUID;
BEGIN
  IF TG_TABLE_NAME = 'CreditGrant' THEN
    target_period := NEW."periodId";
  ELSE
    target_period := NEW.id;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "CreditGrant" g JOIN "SubscriptionPeriod" p ON p.id = g."periodId"
    WHERE p.id = target_period AND p."voidedAt" IS NULL
      AND (g."validFrom" <> p."startsAt" OR g."expiresAt" <> p."endsAt"
        OR g.amount <> p."periodCredits"
        OR (g."revokedAt" IS NOT NULL AND g."revokedAt" IS DISTINCT FROM p."terminatedAt"))
  ) THEN
    RAISE EXCEPTION 'subscription grant schedule mismatch';
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION protect_registration_trial() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'registration trial history cannot be changed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "SubscriptionPeriod" p
    JOIN "Plan" plan ON plan.id = p."planId"
    JOIN "CreditGrant" g ON g."periodId" = p.id
    WHERE p.id = NEW."periodId" AND p."userId" = NEW."userId"
      AND p."startsAt" = NEW."grantedAt" AND plan."kind" = 'GIFT_ONLY'
      AND p."regularPriceMinor" = 0 AND g."source" = 'REGISTRATION_TRIAL'
  ) THEN
    RAISE EXCEPTION 'registration trial must reference an issued gift-only period';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION protect_subscription_period_terms() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."planId", NEW."planRevision", NEW."planName", NEW."regularPriceMinor", NEW."periodCredits",
      NEW."materialQuotaBytes", NEW.entitlements)
    IS DISTINCT FROM
     (OLD."planId", OLD."planRevision", OLD."planName", OLD."regularPriceMinor", OLD."periodCredits",
      OLD."materialQuotaBytes", OLD.entitlements) THEN
    RAISE EXCEPTION 'immutable subscription period terms';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER subscription_period_terms_immutable BEFORE UPDATE ON "SubscriptionPeriod"
  FOR EACH ROW EXECUTE FUNCTION protect_subscription_period_terms();

ALTER TABLE "Order" DROP COLUMN "planVersionId";
ALTER TABLE "SubscriptionPeriod" DROP COLUMN "planVersionId";
ALTER TABLE "Subscription" DROP COLUMN "planVersionId";
DROP TABLE "PlanVersion";

COMMIT;
