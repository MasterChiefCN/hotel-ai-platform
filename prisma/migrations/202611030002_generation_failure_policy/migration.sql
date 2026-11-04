BEGIN;
ALTER TABLE "AiRequest" ADD COLUMN "failureHandledAt" TIMESTAMPTZ(3),
  ADD COLUMN "failureRefundedCredits" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "AiRequest" ADD CONSTRAINT generation_failure_policy CHECK (
  "failureRefundedCredits" >= 0 AND
  ("failureHandledAt" IS NULL OR status = 'FAILED') AND
  ("failureRefundedCredits" = 0 OR "failureHandledAt" IS NOT NULL)
);
CREATE INDEX "AiRequest_status_failureHandledAt_idx" ON "AiRequest"(status,"failureHandledAt");
CREATE FUNCTION preserve_generation_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."failureHandledAt" IS NOT NULL AND
    (NEW."failureHandledAt" IS DISTINCT FROM OLD."failureHandledAt" OR
     NEW."failureRefundedCredits" IS DISTINCT FROM OLD."failureRefundedCredits" OR
     NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'resolved generation failures cannot be reopened';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER generation_failure_preserved BEFORE UPDATE ON "AiRequest"
  FOR EACH ROW EXECUTE FUNCTION preserve_generation_failure();
DROP INDEX agent_one_active_run;
CREATE UNIQUE INDEX agent_one_active_run ON "AgentRun"("userId")
  WHERE status IN ('QUEUED','RUNNING','WAITING_TOOL');
ALTER TABLE "AgentRun" ADD COLUMN "retryStepId" UUID;
ALTER TABLE "AgentRun" ADD CONSTRAINT agent_retry_owner FOREIGN KEY ("retryStepId","userId")
  REFERENCES "AgentStep"(id,"userId") ON DELETE RESTRICT;
CREATE FUNCTION preserve_agent_retry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."retryStepId" IS DISTINCT FROM OLD."retryStepId" THEN
    RAISE EXCEPTION 'retry source is immutable';
  END IF;
  IF TG_OP = 'INSERT' AND NEW."retryStepId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "AgentStep" s JOIN "AgentRun" r ON r.id=s."runId"
    WHERE s.id=NEW."retryStepId" AND s."userId"=NEW."userId" AND r."taskId"=NEW."taskId"
      AND s.status='FAILED' AND s.name IN ('generate_image','revise_image','generate_copy','revise_copy')
  ) THEN RAISE EXCEPTION 'invalid retry source'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_retry_preserved BEFORE INSERT OR UPDATE ON "AgentRun"
  FOR EACH ROW EXECUTE FUNCTION preserve_agent_retry();
DO $$
DECLARE validation_schema TEXT;
BEGIN
  SELECT n.nspname INTO STRICT validation_schema FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE p.oid='preserve_agent_retry()'::regprocedure;
  EXECUTE format('ALTER FUNCTION %I.preserve_agent_retry() SET search_path TO pg_catalog, %I',
    validation_schema,validation_schema);
END $$;
COMMIT;
