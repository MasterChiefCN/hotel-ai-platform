CREATE TYPE "PlanKind" AS ENUM ('PAID', 'GIFT_ONLY');
ALTER TABLE "Plan" ADD COLUMN "kind" "PlanKind" NOT NULL DEFAULT 'PAID';
ALTER TABLE "Plan" ADD CONSTRAINT plan_gift_only_not_for_sale CHECK ("kind" <> 'GIFT_ONLY' OR NOT "enabled");

CREATE TABLE "RegistrationTrialSettings" (
  "id" VARCHAR(20) NOT NULL DEFAULT 'default' PRIMARY KEY,
  "planId" UUID UNIQUE REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "dailyLimit" INTEGER,
  "revision" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT registration_trial_settings_limits CHECK ("id" = 'default' AND "revision" >= 1 AND ("dailyLimit" IS NULL OR "dailyLimit" > 0))
);
INSERT INTO "RegistrationTrialSettings" ("id") VALUES ('default');

CREATE TABLE "RegistrationTrial" (
  "userId" UUID NOT NULL PRIMARY KEY,
  "periodId" UUID NOT NULL,
  "grantedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "RegistrationTrial_periodId_userId_fkey" FOREIGN KEY ("periodId", "userId")
    REFERENCES "SubscriptionPeriod"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RegistrationTrial_periodId_userId_key" ON "RegistrationTrial"("periodId", "userId");
CREATE INDEX "RegistrationTrial_grantedAt_userId_idx" ON "RegistrationTrial"("grantedAt", "userId");

CREATE FUNCTION protect_registration_trial() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'registration trial history cannot be changed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "SubscriptionPeriod" p
    JOIN "PlanVersion" v ON v.id = p."planVersionId"
    JOIN "Plan" plan ON plan.id = v."planId"
    JOIN "CreditGrant" g ON g."periodId" = p.id
    WHERE p.id = NEW."periodId" AND p."userId" = NEW."userId"
      AND p."startsAt" = NEW."grantedAt" AND plan."kind" = 'GIFT_ONLY'
      AND v."priceMinor" = 0 AND g."source" = 'REGISTRATION_TRIAL'
  ) THEN
    RAISE EXCEPTION 'registration trial must reference an issued gift-only period';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER registration_trial_immutable BEFORE INSERT OR UPDATE OR DELETE ON "RegistrationTrial"
  FOR EACH ROW EXECUTE FUNCTION protect_registration_trial();
