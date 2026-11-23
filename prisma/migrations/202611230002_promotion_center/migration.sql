-- CreateTable
CREATE TABLE "PromotionCode" (
    "userId" UUID NOT NULL,
    "code" VARCHAR(43) NOT NULL,

    CONSTRAINT "PromotionCode_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PromotionReferral" (
    "buyerId" UUID NOT NULL,
    "directId" UUID NOT NULL,
    "indirectId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromotionReferral_pkey" PRIMARY KEY ("buyerId")
);

-- CreateTable
CREATE TABLE "PromotionRule" (
    "revision" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "directBps" INTEGER NOT NULL,
    "indirectBps" INTEGER NOT NULL,
    "manualEnabled" BOOLEAN NOT NULL,
    "holdHours" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromotionRule_pkey" PRIMARY KEY ("revision")
);

-- CreateTable
CREATE TABLE "PromotionOrder" (
    "orderId" UUID NOT NULL,
    "ruleRevision" INTEGER NOT NULL,
    "channel" VARCHAR(10),
    "paidMinor" BIGINT,
    "refundedMinor" BIGINT NOT NULL DEFAULT 0,
    "settleAfter" TIMESTAMPTZ(3),
    "settledAt" TIMESTAMPTZ(3),
    "nextCheckAt" TIMESTAMPTZ(3),
    "reviewReason" VARCHAR(30),
    "paused" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PromotionOrder_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "PromotionReward" (
    "orderId" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "userId" UUID NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "credited" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "PromotionReward_pkey" PRIMARY KEY ("orderId","level")
);

-- CreateTable
CREATE TABLE "PromotionRefund" (
    "key" VARCHAR(110) NOT NULL,
    "orderId" UUID NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromotionRefund_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "PromotionAccount" (
    "userId" UUID NOT NULL,
    "balance" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "PromotionAccount_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PromotionLedger" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "orderId" UUID,
    "level" INTEGER,
    "kind" VARCHAR(12) NOT NULL,
    "operationKey" VARCHAR(200) NOT NULL,
    "delta" BIGINT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromotionLedger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PromotionCode_code_key" ON "PromotionCode"("code");

-- CreateIndex
CREATE INDEX "PromotionReferral_directId_createdAt_idx" ON "PromotionReferral"("directId", "createdAt");

-- CreateIndex
CREATE INDEX "PromotionReferral_indirectId_createdAt_idx" ON "PromotionReferral"("indirectId", "createdAt");

-- CreateIndex
CREATE INDEX "PromotionOrder_settledAt_settleAfter_idx" ON "PromotionOrder"("settledAt", "settleAfter");

-- CreateIndex
CREATE INDEX "PromotionOrder_nextCheckAt_idx" ON "PromotionOrder"("nextCheckAt");

-- CreateIndex
CREATE INDEX "PromotionReward_userId_orderId_idx" ON "PromotionReward"("userId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionReward_orderId_userId_key" ON "PromotionReward"("orderId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionReward_orderId_level_userId_key" ON "PromotionReward"("orderId", "level", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionLedger_operationKey_key" ON "PromotionLedger"("operationKey");

-- CreateIndex
CREATE INDEX "PromotionLedger_userId_createdAt_id_idx" ON "PromotionLedger"("userId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "PromotionCode" ADD CONSTRAINT "PromotionCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionReferral" ADD CONSTRAINT "PromotionReferral_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionReferral" ADD CONSTRAINT "PromotionReferral_directId_fkey" FOREIGN KEY ("directId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionReferral" ADD CONSTRAINT "PromotionReferral_indirectId_fkey" FOREIGN KEY ("indirectId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionOrder" ADD CONSTRAINT "PromotionOrder_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionOrder" ADD CONSTRAINT "PromotionOrder_ruleRevision_fkey" FOREIGN KEY ("ruleRevision") REFERENCES "PromotionRule"("revision") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionReward" ADD CONSTRAINT "PromotionReward_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PromotionOrder"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionReward" ADD CONSTRAINT "PromotionReward_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRefund" ADD CONSTRAINT "PromotionRefund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PromotionOrder"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionAccount" ADD CONSTRAINT "PromotionAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionLedger" ADD CONSTRAINT "PromotionLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "PromotionAccount"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionLedger" ADD CONSTRAINT "PromotionLedger_orderId_level_userId_fkey" FOREIGN KEY ("orderId", "level", "userId") REFERENCES "PromotionReward"("orderId", "level", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PromotionReferral" ADD CONSTRAINT promotion_referral_distinct CHECK (
  "buyerId" <> "directId" AND ("indirectId" IS NULL OR "indirectId" NOT IN ("buyerId", "directId"))
);
ALTER TABLE "PromotionRule" ADD CONSTRAINT promotion_rule_range CHECK (
  revision >= 0 AND "directBps" BETWEEN 0 AND 10000 AND "indirectBps" BETWEEN 0 AND 10000
  AND "directBps" + "indirectBps" <= 10000 AND "holdHours" BETWEEN 0 AND 720
);
ALTER TABLE "PromotionOrder" ADD CONSTRAINT promotion_order_state CHECK (
  (channel IS NULL) = ("settleAfter" IS NULL) AND (channel IS NULL OR channel IN ('WECHAT','MANUAL'))
  AND "refundedMinor" >= 0 AND "refundedMinor" <= COALESCE("paidMinor", 0)
  AND ("settledAt" IS NULL OR ("paidMinor" IS NOT NULL AND "settledAt" >= "settleAfter"))
);
ALTER TABLE "PromotionReward" ADD CONSTRAINT promotion_reward_range CHECK (
  level IN (1, 2) AND "rateBps" BETWEEN 1 AND 10000 AND credited >= 0
);
ALTER TABLE "PromotionRefund" ADD CONSTRAINT promotion_refund_amount CHECK ("amountMinor" >= 0);
ALTER TABLE "PromotionLedger" ADD CONSTRAINT promotion_ledger_entry CHECK (
  (kind = 'ADJUST' AND delta < 0 AND "orderId" IS NULL AND level IS NULL)
  OR (kind IN ('GRANT','REFUND') AND "orderId" IS NOT NULL AND level IS NOT NULL
      AND ((kind = 'GRANT' AND delta > 0) OR (kind = 'REFUND' AND delta < 0)))
);

CREATE FUNCTION validate_promotion_referral() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW."indirectId" IS DISTINCT FROM (
    SELECT "directId" FROM "PromotionReferral" WHERE "buyerId" = NEW."directId"
  ) THEN
    RAISE EXCEPTION 'incorrect indirect promoter';
  END IF;
  IF EXISTS (SELECT 1 FROM "PromotionReferral" WHERE "directId" = NEW."buyerId") THEN
    RAISE EXCEPTION 'promotion source must be established before inviting others';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER promotion_referral_validate BEFORE INSERT ON "PromotionReferral"
  FOR EACH ROW EXECUTE FUNCTION validate_promotion_referral();

CREATE TRIGGER promotion_rule_immutable BEFORE UPDATE OR DELETE ON "PromotionRule"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER promotion_referral_immutable BEFORE UPDATE OR DELETE ON "PromotionReferral"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER promotion_refund_immutable BEFORE UPDATE OR DELETE ON "PromotionRefund"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER promotion_ledger_immutable BEFORE UPDATE OR DELETE ON "PromotionLedger"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

CREATE FUNCTION guard_promotion_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'promotion snapshot must be preserved'; END IF;
  IF TG_TABLE_NAME = 'PromotionOrder' THEN
    IF ROW(OLD."orderId", OLD."ruleRevision") IS DISTINCT FROM ROW(NEW."orderId", NEW."ruleRevision") THEN
      RAISE EXCEPTION 'immutable promotion order snapshot';
    END IF;
  ELSIF ROW(OLD."orderId", OLD.level, OLD."userId", OLD."rateBps")
        IS DISTINCT FROM ROW(NEW."orderId", NEW.level, NEW."userId", NEW."rateBps") THEN
    RAISE EXCEPTION 'immutable promotion reward snapshot';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER promotion_order_snapshot BEFORE UPDATE OR DELETE ON "PromotionOrder"
  FOR EACH ROW EXECUTE FUNCTION guard_promotion_snapshot();
CREATE TRIGGER promotion_reward_snapshot BEFORE UPDATE OR DELETE ON "PromotionReward"
  FOR EACH ROW EXECUTE FUNCTION guard_promotion_snapshot();

INSERT INTO "PromotionRule" (revision, enabled, "directBps", "indirectBps", "manualEnabled", "holdHours")
VALUES (0, false, 0, 0, false, 168);
