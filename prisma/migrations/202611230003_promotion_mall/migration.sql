-- CreateEnum
CREATE TYPE "PromotionRedemptionStatus" AS ENUM ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'REJECTED', 'CLOSED');

-- AlterTable
ALTER TABLE "PromotionLedger" ADD COLUMN     "redemptionId" UUID;

-- CreateTable
CREATE TABLE "PromotionProduct" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "pointCost" BIGINT NOT NULL,
    "cashMinor" INTEGER NOT NULL,
    "image" BYTEA NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PromotionProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromotionRedemption" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "productRevision" INTEGER NOT NULL,
    "productName" VARCHAR(100) NOT NULL,
    "pointCost" BIGINT NOT NULL,
    "cashMinor" INTEGER NOT NULL,
    "requestId" VARCHAR(32) NOT NULL,
    "encryptedAccount" TEXT NOT NULL,
    "maskedAccount" VARCHAR(32) NOT NULL,
    "status" "PromotionRedemptionStatus" NOT NULL DEFAULT 'PENDING',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "reviewedBy" UUID,
    "reviewedAt" TIMESTAMPTZ(3),
    "claimedBy" UUID,
    "claimedAt" TIMESTAMPTZ(3),
    "paidBy" UUID,
    "paidAt" TIMESTAMPTZ(3),
    "transactionNo" VARCHAR(64),
    "reason" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PromotionRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PromotionProduct_active_createdAt_id_idx" ON "PromotionProduct"("active", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionRedemption_transactionNo_key" ON "PromotionRedemption"("transactionNo");

-- CreateIndex
CREATE INDEX "PromotionRedemption_userId_createdAt_id_idx" ON "PromotionRedemption"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "PromotionRedemption_status_createdAt_id_idx" ON "PromotionRedemption"("status", "createdAt", "id");

-- CreateIndex
CREATE INDEX "PromotionRedemption_createdAt_id_idx" ON "PromotionRedemption"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionRedemption_id_userId_key" ON "PromotionRedemption"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionRedemption_userId_requestId_key" ON "PromotionRedemption"("userId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionLedger_redemptionId_kind_key" ON "PromotionLedger"("redemptionId", "kind");

-- AddForeignKey
ALTER TABLE "PromotionLedger" ADD CONSTRAINT "PromotionLedger_redemptionId_userId_fkey" FOREIGN KEY ("redemptionId", "userId") REFERENCES "PromotionRedemption"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_userId_fkey" FOREIGN KEY ("userId") REFERENCES "PromotionAccount"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_productId_fkey" FOREIGN KEY ("productId") REFERENCES "PromotionProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PromotionProduct" ADD CONSTRAINT promotion_product_valid CHECK (
  length(btrim(name)) BETWEEN 1 AND 100 AND "pointCost" > 0 AND "cashMinor" > 0
  AND revision > 0 AND octet_length(image) BETWEEN 1 AND 262144
);

ALTER TABLE "PromotionRedemption" ADD CONSTRAINT promotion_redemption_state CHECK (
  "pointCost" > 0 AND "cashMinor" > 0 AND "productRevision" > 0 AND revision > 0
  AND ("reviewedBy" IS NOT NULL) = (status <> 'PENDING')
  AND ("reviewedBy" IS NULL) = ("reviewedAt" IS NULL)
  AND ("claimedBy" IS NULL) = ("claimedAt" IS NULL)
  AND (status NOT IN ('PROCESSING', 'PAID') OR "claimedBy" IS NOT NULL)
  AND (status IN ('PROCESSING', 'PAID', 'CLOSED') OR "claimedBy" IS NULL)
  AND ("paidBy" IS NOT NULL) = (status = 'PAID')
  AND ("paidAt" IS NOT NULL) = (status = 'PAID')
  AND ("transactionNo" IS NOT NULL) = (status = 'PAID')
  AND ("transactionNo" IS NULL OR "transactionNo" ~ '^[0-9]{8,64}$')
  AND (COALESCE(length(btrim(reason)), 0) >= 2) = (status IN ('REJECTED', 'CLOSED'))
  AND (reason IS NULL OR status IN ('REJECTED', 'CLOSED'))
);

ALTER TABLE "PromotionLedger" DROP CONSTRAINT promotion_ledger_entry;
ALTER TABLE "PromotionLedger" ADD CONSTRAINT promotion_ledger_entry CHECK (
  (kind = 'ADJUST' AND delta < 0 AND "orderId" IS NULL AND level IS NULL AND "redemptionId" IS NULL)
  OR (kind IN ('GRANT', 'REFUND') AND "orderId" IS NOT NULL AND level IS NOT NULL
      AND "redemptionId" IS NULL AND ((kind = 'GRANT' AND delta > 0) OR (kind = 'REFUND' AND delta < 0)))
  OR (kind IN ('REDEEM', 'REDEEM_BACK') AND "redemptionId" IS NOT NULL
      AND "orderId" IS NULL AND level IS NULL
      AND ((kind = 'REDEEM' AND delta < 0) OR (kind = 'REDEEM_BACK' AND delta > 0)))
);

CREATE FUNCTION guard_promotion_redemption() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'promotion redemption must be preserved'; END IF;
  IF ROW(OLD.id, OLD."userId", OLD."productId", OLD."productRevision", OLD."productName",
         OLD."pointCost", OLD."cashMinor", OLD."requestId", OLD."encryptedAccount",
         OLD."maskedAccount", OLD."createdAt")
     IS DISTINCT FROM
     ROW(NEW.id, NEW."userId", NEW."productId", NEW."productRevision", NEW."productName",
         NEW."pointCost", NEW."cashMinor", NEW."requestId", NEW."encryptedAccount",
         NEW."maskedAccount", NEW."createdAt") THEN
    RAISE EXCEPTION 'immutable promotion redemption snapshot';
  END IF;
  IF NEW.revision <> OLD.revision + 1 OR NOT (
    (OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('PROCESSING', 'CLOSED'))
    OR (OLD.status = 'PROCESSING' AND NEW.status IN ('APPROVED', 'PAID', 'CLOSED'))
  ) THEN
    RAISE EXCEPTION 'invalid promotion redemption transition';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER promotion_redemption_snapshot BEFORE UPDATE OR DELETE ON "PromotionRedemption"
  FOR EACH ROW EXECUTE FUNCTION guard_promotion_redemption();

CREATE FUNCTION validate_promotion_redemption_ledger() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  redemption "PromotionRedemption"%ROWTYPE;
BEGIN
  IF NEW."redemptionId" IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO redemption FROM "PromotionRedemption" WHERE id = NEW."redemptionId";
  IF NOT FOUND
    OR (NEW.kind = 'REDEEM' AND (NEW.delta <> -redemption."pointCost" OR redemption.status <> 'PENDING'))
    OR (NEW.kind = 'REDEEM_BACK' AND (NEW.delta <> redemption."pointCost"
        OR redemption.status NOT IN ('REJECTED', 'CLOSED'))) THEN
    RAISE EXCEPTION 'invalid promotion redemption ledger entry';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER promotion_redemption_ledger_validate BEFORE INSERT ON "PromotionLedger"
  FOR EACH ROW EXECUTE FUNCTION validate_promotion_redemption_ledger();
