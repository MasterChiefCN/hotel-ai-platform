BEGIN;

ALTER TABLE "PlatformModel" ADD COLUMN "creditRates" jsonb;
ALTER TABLE "AiRequest" ADD COLUMN "creditRates" jsonb;

-- Preserve the price currently used by each model. Future scheduled prices are discarded.
UPDATE "PlatformModel" AS model
SET "creditRates" = current_price."creditRates"
FROM (
  SELECT DISTINCT ON ("platformModelId") "platformModelId", "creditRates"
  FROM "ModelPriceVersion"
  WHERE "effectiveAt" <= CURRENT_TIMESTAMP
  ORDER BY "platformModelId", "effectiveAt" DESC, version DESC
) AS current_price
WHERE current_price."platformModelId" = model.id;

-- Older requests may have no attempt. Where applicable, preserve the scene's override.
UPDATE "AiRequest" AS request
SET "creditRates" = COALESCE((
  SELECT CASE WHEN attempt."routeSnapshot"->>'priceSource' IN ('visual-template', 'visual-free')
    THEN attempt."routeSnapshot"->'creditRates'
  END
  FROM "AiAttempt" AS attempt
  WHERE attempt."requestId" = request.id
  ORDER BY attempt.sequence
  LIMIT 1
), price."creditRates")
FROM "ModelPriceVersion" AS price
WHERE (price.id, price."platformModelId") = (request."priceVersionId", request."platformModelId");

ALTER TABLE "AiRequest"
  ALTER COLUMN "creditRates" SET NOT NULL,
  DROP CONSTRAINT "AiRequest_priceVersionId_platformModelId_fkey",
  DROP COLUMN "priceVersionId";

CREATE OR REPLACE FUNCTION protect_generation_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF ROW(NEW."userId", NEW."platformModelId", NEW."creditRates", NEW."idempotencyKey", NEW."payloadHash", NEW."purpose")
    IS DISTINCT FROM ROW(OLD."userId", OLD."platformModelId", OLD."creditRates", OLD."idempotencyKey", OLD."payloadHash", OLD."purpose") THEN
    RAISE EXCEPTION 'generation request snapshot is immutable';
  END IF;
  IF NEW."encryptedInput" IS DISTINCT FROM OLD."encryptedInput" AND NOT (
    NEW."encryptedInput" IS NULL AND NEW."encryptedResult" IS NULL
    AND OLD.status IN ('SUCCEEDED', 'FAILED') AND EXISTS (
      SELECT 1 FROM "AgentStep" s JOIN "AgentRun" r ON r.id = s."runId"
      WHERE s."requestId" = OLD.id AND s.name = 'planner' AND r."skillContextPurged"
    )
  ) THEN RAISE EXCEPTION 'generation request snapshot is immutable'; END IF;
  RETURN NEW;
END $$;

ALTER TABLE "AgentActionProposal"
  DROP CONSTRAINT "AgentActionProposal_priceVersionId_modelId_fkey",
  DROP COLUMN "priceVersionId",
  ADD CONSTRAINT "AgentActionProposal_modelId_fkey" FOREIGN KEY ("modelId")
    REFERENCES "PlatformModel"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION agent_proposal_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE source "AgentRun"; step "AgentStep"; execution "AgentRun";
BEGIN
  SELECT * INTO STRICT source FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
  SELECT * INTO STRICT step FROM "AgentStep" WHERE id=NEW.id AND "userId"=NEW."userId";
  IF source."taskId"<>NEW."taskId" OR step."runId"<>source.id OR step.name<>'propose_action' OR step."requestId" IS NOT NULL THEN
    RAISE EXCEPTION 'proposal outside source task';
  END IF;
  IF TG_OP='INSERT' AND (NEW.status<>'PENDING' OR NEW.revision<>1) THEN RAISE EXCEPTION 'proposal must start pending'; END IF;
  IF TG_OP='UPDATE' THEN
    IF (NEW.id,NEW."userId",NEW."taskId",NEW."runId",NEW."modelId",NEW."creditsPerImage",NEW."createdAt")
       IS DISTINCT FROM (OLD.id,OLD."userId",OLD."taskId",OLD."runId",OLD."modelId",OLD."creditsPerImage",OLD."createdAt") THEN
      RAISE EXCEPTION 'immutable proposal scope';
    END IF;
    IF OLD.status<>'PENDING' AND (to_jsonb(NEW)-'updatedAt') IS DISTINCT FROM (to_jsonb(OLD)-'updatedAt') THEN
      RAISE EXCEPTION 'proposal decision is final';
    END IF;
    IF NEW."encryptedContent" IS DISTINCT FROM OLD."encryptedContent" THEN
      IF NEW.status<>'PENDING' OR OLD.status<>'PENDING' OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'proposal edit requires a new revision'; END IF;
    ELSIF NEW.revision<>OLD.revision THEN RAISE EXCEPTION 'proposal revision without edit';
    END IF;
  END IF;
  IF NEW."approvedRunId" IS NOT NULL THEN
    SELECT * INTO STRICT execution FROM "AgentRun" WHERE id=NEW."approvedRunId" AND "userId"=NEW."userId";
    IF execution.id=source.id OR execution."taskId"<>source."taskId" OR execution."configVersionId"<>source."configVersionId"
       OR execution."profileRevision"<>source."profileRevision" OR execution."memoryRevision"<>source."memoryRevision"
       OR execution."idempotencyKey"<>NEW."decisionKey" THEN RAISE EXCEPTION 'approval execution scope mismatch'; END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TABLE "ModelPriceVersion";

COMMIT;
