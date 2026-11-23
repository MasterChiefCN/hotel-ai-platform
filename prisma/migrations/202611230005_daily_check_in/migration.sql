CREATE TABLE "DailyCheckInSettings" (
  "id" VARCHAR(20) NOT NULL DEFAULT 'default',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "rewardAmount" BIGINT NOT NULL DEFAULT 1000,
  "revision" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "DailyCheckInSettings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT daily_check_in_settings_valid CHECK ("id" = 'default' AND "rewardAmount" > 0 AND "revision" > 0)
);

INSERT INTO "DailyCheckInSettings" ("id") VALUES ('default');

CREATE TABLE "DailyCheckIn" (
  "userId" UUID NOT NULL,
  "businessDate" DATE NOT NULL,
  "periodId" UUID NOT NULL,
  "grantId" UUID NOT NULL,
  "claimedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "DailyCheckIn_pkey" PRIMARY KEY ("userId", "businessDate"),
  CONSTRAINT "DailyCheckIn_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DailyCheckIn_periodId_userId_fkey" FOREIGN KEY ("periodId", "userId") REFERENCES "SubscriptionPeriod" ("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DailyCheckIn_grantId_userId_fkey" FOREIGN KEY ("grantId", "userId") REFERENCES "CreditGrant" ("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT daily_check_in_local_date CHECK ("businessDate" = ("claimedAt" AT TIME ZONE 'Asia/Shanghai')::date)
);

CREATE UNIQUE INDEX "DailyCheckIn_grantId_key" ON "DailyCheckIn" ("grantId");
CREATE INDEX "DailyCheckIn_periodId_userId_idx" ON "DailyCheckIn" ("periodId", "userId");
CREATE INDEX "DailyCheckIn_businessDate_claimedAt_grantId_idx" ON "DailyCheckIn" ("businessDate", "claimedAt", "grantId");

CREATE TRIGGER daily_check_in_append_only BEFORE DELETE OR UPDATE ON "DailyCheckIn"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

CREATE FUNCTION check_daily_check_in_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "CreditGrant" g
    JOIN "SubscriptionPeriod" p ON p.id = NEW."periodId" AND p."userId" = NEW."userId"
    WHERE g.id = NEW."grantId" AND g."userId" = NEW."userId"
      AND g.source = 'DAILY_CHECK_IN' AND g."periodId" IS NULL AND g."revokedAt" IS NULL
      AND g."validFrom" = NEW."claimedAt" AND g."expiresAt" = p."endsAt"
      AND p."voidedAt" IS NULL AND p."terminatedAt" IS NULL
      AND p."startsAt" <= NEW."claimedAt" AND NEW."claimedAt" < p."endsAt"
  ) THEN
    RAISE EXCEPTION 'daily check-in grant schedule mismatch';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER daily_check_in_grant_valid BEFORE INSERT ON "DailyCheckIn"
  FOR EACH ROW EXECUTE FUNCTION check_daily_check_in_grant();
