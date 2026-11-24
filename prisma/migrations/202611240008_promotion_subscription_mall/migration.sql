BEGIN;

CREATE TYPE "PromotionProductKind" AS ENUM ('CASH', 'SUBSCRIPTION');
ALTER TYPE "PromotionRedemptionStatus" ADD VALUE 'FULFILLED';

CREATE TABLE "PromotionUserGroup" (
  id UUID PRIMARY KEY,
  name VARCHAR(60) NOT NULL UNIQUE CHECK (length(btrim(name)) > 0 AND name = btrim(name)),
  "builtIn" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "PromotionUserGroup" (id, name, "builtIn")
VALUES ('d6ffd65e-1e1a-449e-ae05-3e19de7aa082', '推广经理', true);

CREATE TABLE "PromotionGroupMember" (
  "groupId" UUID NOT NULL REFERENCES "PromotionUserGroup"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  PRIMARY KEY ("groupId", "userId")
);
CREATE INDEX "PromotionGroupMember_userId_groupId_idx" ON "PromotionGroupMember"("userId", "groupId");

CREATE TABLE "PromotionProductAudience" (
  "productId" UUID NOT NULL REFERENCES "PromotionProduct"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "groupId" UUID NOT NULL REFERENCES "PromotionUserGroup"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  PRIMARY KEY ("productId", "groupId")
);
CREATE INDEX "PromotionProductAudience_groupId_idx" ON "PromotionProductAudience"("groupId");

ALTER TABLE "PromotionProduct"
  ADD COLUMN kind "PromotionProductKind" NOT NULL DEFAULT 'CASH',
  ADD COLUMN "planId" UUID,
  ADD COLUMN restricted BOOLEAN NOT NULL DEFAULT false,
  ALTER COLUMN "cashMinor" DROP NOT NULL,
  DROP CONSTRAINT promotion_product_valid,
  ADD CONSTRAINT "PromotionProduct_planId_fkey" FOREIGN KEY ("planId")
    REFERENCES "Plan"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT promotion_product_valid CHECK (
    length(btrim(name)) BETWEEN 1 AND 100 AND "pointCost" > 0 AND revision > 0
    AND ((kind = 'CASH' AND "cashMinor" IS NOT NULL AND "cashMinor" > 0 AND "planId" IS NULL)
      OR (kind = 'SUBSCRIPTION' AND "cashMinor" IS NULL AND "planId" IS NOT NULL))
  );

ALTER TABLE "PromotionRedemption"
  ADD COLUMN kind "PromotionProductKind" NOT NULL DEFAULT 'CASH',
  ADD COLUMN "periodId" UUID,
  ALTER COLUMN "cashMinor" DROP NOT NULL,
  ALTER COLUMN "encryptedAccount" DROP NOT NULL,
  ALTER COLUMN "maskedAccount" DROP NOT NULL,
  DROP CONSTRAINT promotion_redemption_state,
  ADD CONSTRAINT "PromotionRedemption_periodId_userId_fkey" FOREIGN KEY ("periodId", "userId")
    REFERENCES "SubscriptionPeriod"(id, "userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT promotion_redemption_state CHECK (
    "pointCost" > 0 AND "productRevision" > 0 AND revision > 0
    AND ("reviewedBy" IS NULL) = ("reviewedAt" IS NULL)
    AND ("claimedBy" IS NULL) = ("claimedAt" IS NULL)
    AND (COALESCE(length(btrim(reason)), 0) >= 2) = (status IN ('REJECTED', 'CLOSED'))
    AND (reason IS NULL OR status IN ('REJECTED', 'CLOSED'))
    AND (
      (kind = 'CASH' AND "periodId" IS NULL AND "cashMinor" IS NOT NULL AND "cashMinor" > 0
        AND "encryptedAccount" IS NOT NULL AND "maskedAccount" IS NOT NULL
        AND status::text <> 'FULFILLED'
        AND ("reviewedBy" IS NOT NULL) = (status <> 'PENDING')
        AND (status NOT IN ('PROCESSING', 'PAID') OR "claimedBy" IS NOT NULL)
        AND (status IN ('PROCESSING', 'PAID', 'CLOSED') OR "claimedBy" IS NULL)
        AND ("paidBy" IS NOT NULL) = (status = 'PAID')
        AND ("paidAt" IS NOT NULL) = (status = 'PAID')
        AND ("transactionNo" IS NOT NULL) = (status = 'PAID')
        AND ("transactionNo" IS NULL OR "transactionNo" ~ '^[0-9]{8,64}$'))
      OR
      (kind = 'SUBSCRIPTION' AND "periodId" IS NOT NULL AND "cashMinor" IS NULL
        AND "encryptedAccount" IS NULL AND "maskedAccount" IS NULL
        AND status::text IN ('FULFILLED', 'CLOSED')
        AND ("reviewedBy" IS NOT NULL) = (status = 'CLOSED')
        AND "claimedBy" IS NULL AND "paidBy" IS NULL AND "paidAt" IS NULL AND "transactionNo" IS NULL)
    )
  );

CREATE UNIQUE INDEX "PromotionRedemption_periodId_userId_key"
  ON "PromotionRedemption"("periodId", "userId");

CREATE OR REPLACE FUNCTION guard_promotion_redemption() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.kind = 'SUBSCRIPTION' AND NOT EXISTS (
      SELECT 1 FROM "CreditGrant" WHERE "periodId" = NEW."periodId" AND "userId" = NEW."userId"
        AND source = 'PROMOTION_REDEMPTION'
    ) THEN
      RAISE EXCEPTION 'subscription redemption must reference its issued grant';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'promotion redemption must be preserved'; END IF;
  IF ROW(OLD.id, OLD."userId", OLD."productId", OLD."productRevision", OLD."productName", OLD.kind,
         OLD."pointCost", OLD."cashMinor", OLD."periodId", OLD."requestId", OLD."encryptedAccount",
         OLD."maskedAccount", OLD."createdAt")
     IS DISTINCT FROM
     ROW(NEW.id, NEW."userId", NEW."productId", NEW."productRevision", NEW."productName", NEW.kind,
         NEW."pointCost", NEW."cashMinor", NEW."periodId", NEW."requestId", NEW."encryptedAccount",
         NEW."maskedAccount", NEW."createdAt") THEN
    RAISE EXCEPTION 'immutable promotion redemption snapshot';
  END IF;
  IF NEW.revision <> OLD.revision + 1 OR NOT (
    (OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('PROCESSING', 'CLOSED'))
    OR (OLD.status = 'PROCESSING' AND NEW.status IN ('APPROVED', 'PAID', 'CLOSED'))
    OR (OLD.status::text = 'FULFILLED' AND NEW.status = 'CLOSED' AND EXISTS (
      SELECT 1 FROM "SubscriptionPeriod" WHERE id = OLD."periodId"
        AND "userId" = OLD."userId" AND "voidedAt" < "startsAt"
    ))
  ) THEN
    RAISE EXCEPTION 'invalid promotion redemption transition';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER promotion_redemption_snapshot ON "PromotionRedemption";
CREATE TRIGGER promotion_redemption_snapshot BEFORE INSERT OR UPDATE OR DELETE ON "PromotionRedemption"
  FOR EACH ROW EXECUTE FUNCTION guard_promotion_redemption();

CREATE OR REPLACE FUNCTION validate_promotion_redemption_ledger() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  redemption "PromotionRedemption"%ROWTYPE;
BEGIN
  IF NEW."redemptionId" IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO redemption FROM "PromotionRedemption" WHERE id = NEW."redemptionId";
  IF NOT FOUND
    OR (NEW.kind = 'REDEEM' AND (NEW.delta <> -redemption."pointCost"
      OR redemption.status::text NOT IN ('PENDING', 'FULFILLED')))
    OR (NEW.kind = 'REDEEM_BACK' AND (NEW.delta <> redemption."pointCost"
        OR redemption.status NOT IN ('REJECTED', 'CLOSED'))) THEN
    RAISE EXCEPTION 'invalid promotion redemption ledger entry';
  END IF;
  RETURN NEW;
END
$$;

COMMIT;
