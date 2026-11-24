BEGIN;

CREATE TABLE "PromotionRuleCurrent" (
  id VARCHAR(20) PRIMARY KEY,
  revision INTEGER NOT NULL,
  enabled BOOLEAN NOT NULL,
  "directBps" INTEGER NOT NULL,
  "manualEnabled" BOOLEAN NOT NULL,
  "holdHours" INTEGER NOT NULL,
  CONSTRAINT promotion_rule_singleton CHECK (id = 'default'),
  CONSTRAINT promotion_rule_range CHECK (
    revision >= 0 AND "directBps" BETWEEN 0 AND 10000 AND "holdHours" BETWEEN 0 AND 720
  )
);

INSERT INTO "PromotionRuleCurrent" (id, revision, enabled, "directBps", "manualEnabled", "holdHours")
SELECT 'default', revision, enabled, "directBps", "manualEnabled", "holdHours"
FROM "PromotionRule" ORDER BY revision DESC LIMIT 1;

-- Rates and recipients are already frozen in PromotionReward, including historical indirect rewards.
ALTER TABLE "PromotionOrder"
  ADD COLUMN "manualEnabled" BOOLEAN,
  ADD COLUMN "holdHours" INTEGER;

UPDATE "PromotionOrder" AS orders
SET "manualEnabled" = rules."manualEnabled", "holdHours" = rules."holdHours"
FROM "PromotionRule" AS rules WHERE rules.revision = orders."ruleRevision";

ALTER TABLE "PromotionOrder"
  ALTER COLUMN "manualEnabled" SET NOT NULL,
  ALTER COLUMN "holdHours" SET NOT NULL,
  ADD CONSTRAINT promotion_order_hold_hours CHECK ("holdHours" BETWEEN 0 AND 720),
  DROP CONSTRAINT "PromotionOrder_ruleRevision_fkey",
  DROP COLUMN "ruleRevision";

CREATE OR REPLACE FUNCTION guard_promotion_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'promotion snapshot must be preserved'; END IF;
  IF TG_TABLE_NAME = 'PromotionOrder' THEN
    IF ROW(OLD."orderId", OLD."manualEnabled", OLD."holdHours")
       IS DISTINCT FROM ROW(NEW."orderId", NEW."manualEnabled", NEW."holdHours") THEN
      RAISE EXCEPTION 'immutable promotion order snapshot';
    END IF;
  ELSIF ROW(OLD."orderId", OLD.level, OLD."userId", OLD."rateBps")
        IS DISTINCT FROM ROW(NEW."orderId", NEW.level, NEW."userId", NEW."rateBps") THEN
    RAISE EXCEPTION 'immutable promotion reward snapshot';
  END IF;
  RETURN NEW;
END
$$;

DROP TABLE "PromotionRule";
ALTER TABLE "PromotionRuleCurrent" RENAME TO "PromotionRule";
ALTER TABLE "PromotionRule" RENAME CONSTRAINT "PromotionRuleCurrent_pkey" TO "PromotionRule_pkey";
CREATE TRIGGER promotion_rule_no_delete BEFORE DELETE ON "PromotionRule"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

COMMIT;
