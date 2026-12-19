BEGIN;

CREATE TYPE "DailyCheckInExpirationMode" AS ENUM ('DURATION', 'BUSINESS_DAY_END', 'SUBSCRIPTION_END', 'PERMANENT');

ALTER TABLE "DailyCheckInSettings"
  ADD COLUMN "expirationMode" "DailyCheckInExpirationMode" NOT NULL DEFAULT 'DURATION',
  ADD COLUMN "expirationHours" INTEGER DEFAULT 24,
  ADD CONSTRAINT daily_check_in_expiration_valid CHECK (
    ("expirationMode" = 'DURATION' AND "expirationHours" IS NOT NULL AND "expirationHours" BETWEEN 1 AND 87600)
    OR ("expirationMode" <> 'DURATION' AND "expirationHours" IS NULL)
  );

ALTER TABLE "CreditGrant"
  ALTER COLUMN "expiresAt" DROP NOT NULL,
  ADD CONSTRAINT credit_grant_permanent_check_in CHECK (
    "expiresAt" IS NOT NULL OR (source = 'DAILY_CHECK_IN' AND "periodId" IS NULL)
  );

CREATE OR REPLACE FUNCTION check_daily_check_in_grant() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  settings "DailyCheckInSettings"%ROWTYPE;
BEGIN
  SELECT * INTO STRICT settings FROM "DailyCheckInSettings" WHERE id = 'default' FOR SHARE;
  IF NOT EXISTS (
    SELECT 1 FROM "CreditGrant" g
    JOIN "SubscriptionPeriod" p ON p.id = NEW."periodId" AND p."userId" = NEW."userId"
    WHERE g.id = NEW."grantId" AND g."userId" = NEW."userId"
      AND g.source = 'DAILY_CHECK_IN' AND g."periodId" IS NULL AND g."revokedAt" IS NULL
      AND g."validFrom" = NEW."claimedAt"
      AND g."expiresAt" IS NOT DISTINCT FROM (
        CASE settings."expirationMode"
          WHEN 'DURATION' THEN NEW."claimedAt" + settings."expirationHours" * INTERVAL '1 hour'
          WHEN 'BUSINESS_DAY_END' THEN ((NEW."businessDate" + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')
          WHEN 'SUBSCRIPTION_END' THEN p."endsAt"
          WHEN 'PERMANENT' THEN NULL
        END
      )
      AND p."voidedAt" IS NULL AND p."terminatedAt" IS NULL
      AND p."startsAt" <= NEW."claimedAt" AND NEW."claimedAt" < p."endsAt"
  ) THEN
    RAISE EXCEPTION 'daily check-in grant schedule mismatch';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
