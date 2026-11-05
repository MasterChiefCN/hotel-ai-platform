-- Only for an empty development billing database. Never reinterpret existing whole-credit ledgers.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM "PlanVersion") OR EXISTS(SELECT 1 FROM "CreditGrant")
    OR EXISTS(SELECT 1 FROM "CreditReservation") OR EXISTS(SELECT 1 FROM "CreditLedger")
    OR EXISTS(SELECT 1 FROM "SearchRequest") THEN
    RAISE EXCEPTION 'decimal credits require a fresh development database; existing billing records are not converted';
  END IF;
END $$;

COMMENT ON COLUMN "PlanVersion"."periodCredits" IS 'Hundredths of a credit (scale 100). Public JSON uses decimal credit strings.';
COMMENT ON TABLE "CreditGrant" IS 'All credit amounts, remaining and held are integer hundredths (scale 100).';
COMMENT ON TABLE "CreditLedger" IS 'Immutable credit deltas in integer hundredths (scale 100).';
COMMENT ON TABLE "CreditReservation" IS 'Credit amount and settled use integer hundredths (scale 100).';
COMMENT ON TABLE "ReservationAllocation" IS 'Credit amount uses integer hundredths (scale 100).';
COMMENT ON COLUMN "AiRequest"."failureRefundedCredits" IS 'Integer hundredths of a credit (scale 100).';
COMMENT ON TABLE "SearchRequest" IS 'unitCredits, amount and settled use integer hundredths (scale 100).';

ALTER TABLE "SearchConfigVersion" DROP CONSTRAINT search_config_valid;
ALTER TABLE "SearchConfigVersion" ADD CONSTRAINT search_config_valid CHECK (
  version>0 AND jsonb_typeof(config)='object' AND config ?& ARRAY['enabled','creditsPerSearch','maxSearches','maxPages']
  AND jsonb_typeof(config->'enabled')='boolean' AND jsonb_typeof(config->'creditsPerSearch')='string'
  AND jsonb_typeof(config->'maxSearches')='number' AND jsonb_typeof(config->'maxPages')='number'
  AND (config->>'creditsPerSearch') ~ '^(0|[1-9][0-9]{0,8})(\.[0-9]{1,2})?$'
  AND (config->>'maxSearches')::int BETWEEN 1 AND 10
  AND (config->>'maxPages')::int BETWEEN 0 AND 5
  AND (NOT (config->>'enabled')::boolean OR "encryptedApiKey" IS NOT NULL)
);
ALTER TABLE "SearchRequest" DROP CONSTRAINT search_request_valid;
ALTER TABLE "SearchRequest" ADD CONSTRAINT search_request_valid CHECK (
  status IN ('RUNNING','SUCCEEDED','EMPTY','FAILED') AND "unitCredits" BETWEEN 0 AND 99999999999 AND "sourceStart">=0 AND "sourceStart"%5=0
  AND amount>=0 AND settled>=0 AND settled<=amount
  AND ((status='RUNNING' AND "completedAt" IS NULL AND amount=0 AND settled=0)
    OR (status='SUCCEEDED' AND "completedAt" IS NOT NULL AND "encryptedResult" IS NOT NULL AND amount="unitCredits")
    OR (status IN ('EMPTY','FAILED') AND "completedAt" IS NOT NULL AND amount=0 AND settled=0))
);
CREATE OR REPLACE FUNCTION search_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "AgentRun"; s "AgentStep"; c "SearchConfigVersion";
BEGIN
  IF TG_OP='INSERT' AND TG_TABLE_NAME='SearchRequest' THEN
    SELECT * INTO STRICT r FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
    SELECT * INTO STRICT s FROM "AgentStep" WHERE id=NEW.id AND "userId"=NEW."userId";
    SELECT * INTO STRICT c FROM "SearchConfigVersion" WHERE id=NEW."configVersionId";
    IF s."runId"<>r.id OR s.name<>'web_search' OR r."searchVersionId" IS DISTINCT FROM c.id
      OR NOT (c.config->>'enabled')::boolean
      OR NEW."unitCredits"<>((c.config->>'creditsPerSearch')::numeric * 100)::bigint THEN RAISE EXCEPTION 'search scope or price mismatch'; END IF;
  ELSIF TG_OP='INSERT' AND TG_TABLE_NAME='SearchPage' THEN
    IF NOT EXISTS(SELECT 1 FROM "SearchRequest" WHERE id=NEW."searchId" AND "userId"=NEW."userId" AND status='SUCCEEDED') THEN RAISE EXCEPTION 'page outside successful search'; END IF;
  ELSIF TG_TABLE_NAME='AgentRun' THEN
    IF NEW."searchVersionId" IS DISTINCT FROM OLD."searchVersionId" THEN RAISE EXCEPTION 'immutable search snapshot'; END IF;
  ELSIF TG_TABLE_NAME='SearchSettings' THEN
    IF NEW.id<>OLD.id OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'search revision conflict'; END IF;
  ELSIF TG_TABLE_NAME='SearchRequest' THEN
    IF NEW.id<>OLD.id OR NEW."userId"<>OLD."userId" OR NEW."runId"<>OLD."runId"
      OR NEW."configVersionId"<>OLD."configVersionId" OR NEW."unitCredits"<>OLD."unitCredits"
      OR NEW."queryHash"<>OLD."queryHash" OR NEW."createdAt"<>OLD."createdAt"
      OR NEW."sourceStart"<>OLD."sourceStart"
      OR (OLD.status<>'RUNNING' AND NEW IS DISTINCT FROM OLD) THEN RAISE EXCEPTION 'immutable search receipt'; END IF;
  ELSIF TG_TABLE_NAME='SearchPage' THEN
    IF NEW.id<>OLD.id OR NEW."userId"<>OLD."userId" OR NEW."searchId"<>OLD."searchId"
      OR NEW."sourceIndex"<>OLD."sourceIndex" OR NEW."createdAt"<>OLD."createdAt"
      OR (OLD.status<>'RUNNING' AND NEW IS DISTINCT FROM OLD) THEN RAISE EXCEPTION 'immutable search page'; END IF;
  END IF;
  RETURN NEW;
END $$;
