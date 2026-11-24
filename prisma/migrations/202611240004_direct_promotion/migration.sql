BEGIN;

-- Preserve historical attribution and rule versions; new rows are direct-only.
ALTER TABLE "PromotionReferral" ADD CONSTRAINT promotion_referral_direct_only
  CHECK ("indirectId" IS NULL) NOT VALID;
ALTER TABLE "PromotionRule" ALTER COLUMN "indirectBps" SET DEFAULT 0;
ALTER TABLE "PromotionRule" ADD CONSTRAINT promotion_rule_direct_only
  CHECK ("indirectBps" = 0) NOT VALID;

CREATE OR REPLACE FUNCTION validate_promotion_referral() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PromotionReferral" WHERE "directId" = NEW."buyerId") THEN
    RAISE EXCEPTION 'promotion source must be established before inviting others';
  END IF;
  RETURN NEW;
END
$$;

-- Existing rewards must still be updatable when settled or reversed.
CREATE FUNCTION require_direct_promotion_reward() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'new promotion rewards must be direct';
END
$$;
CREATE TRIGGER promotion_reward_direct_only BEFORE INSERT ON "PromotionReward"
  FOR EACH ROW WHEN (NEW.level <> 1) EXECUTE FUNCTION require_direct_promotion_reward();

INSERT INTO "PromotionRule" (revision, enabled, "directBps", "manualEnabled", "holdHours")
SELECT revision + 1, enabled, "directBps", "manualEnabled", "holdHours"
FROM (SELECT * FROM "PromotionRule" ORDER BY revision DESC LIMIT 1) AS current_rule
WHERE "indirectBps" <> 0;

COMMIT;
