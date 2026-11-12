CREATE TABLE "AgentActionProposal" (
  id UUID NOT NULL PRIMARY KEY,
  "userId" UUID NOT NULL,
  "taskId" UUID NOT NULL,
  "runId" UUID NOT NULL,
  "approvedRunId" UUID,
  "modelId" UUID NOT NULL,
  "priceVersionId" UUID NOT NULL,
  "creditsPerImage" BIGINT NOT NULL,
  "encryptedContent" TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "decisionKey" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT agent_proposal_state CHECK (
    status IN ('PENDING','APPROVED','REJECTED','STALE') AND revision > 0
    AND "creditsPerImage" >= 0 AND length("encryptedContent") > 0
    AND ((status='APPROVED') = ("approvedRunId" IS NOT NULL))
    AND ((status IN ('APPROVED','REJECTED')) = ("decisionKey" IS NOT NULL))
  ),
  FOREIGN KEY ("taskId","userId") REFERENCES "AgentTask"(id,"userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("runId","userId") REFERENCES "AgentRun"(id,"userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("approvedRunId","userId") REFERENCES "AgentRun"(id,"userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (id,"userId") REFERENCES "AgentStep"(id,"userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("priceVersionId","modelId") REFERENCES "ModelPriceVersion"(id,"platformModelId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AgentActionProposal_id_userId_key" ON "AgentActionProposal"(id,"userId");
CREATE UNIQUE INDEX "AgentActionProposal_approvedRunId_key" ON "AgentActionProposal"("approvedRunId");
CREATE UNIQUE INDEX "AgentActionProposal_userId_decisionKey_key" ON "AgentActionProposal"("userId","decisionKey");
CREATE INDEX "AgentActionProposal_taskId_userId_createdAt_idx" ON "AgentActionProposal"("taskId","userId","createdAt");
CREATE UNIQUE INDEX agent_one_pending_proposal ON "AgentActionProposal"("taskId","userId") WHERE status='PENDING';

ALTER TABLE "AgentRun" DROP CONSTRAINT agent_run_state;
ALTER TABLE "AgentRun" ADD CONSTRAINT agent_run_state CHECK (
  status IN ('QUEUED','FOLLOWUP','RUNNING','WAITING_TOOL','WAITING_INPUT','WAITING_APPROVAL','RECONCILIATION','STOPPED','PARTIAL','SUCCEEDED','FAILED')
  AND "turnCount">=0 AND "toolCount">=0 AND "imageCount">=0 AND "memoryRevision">=0 AND "profileRevision">=0
);
-- WAITING_APPROVAL is deliberately excluded from agent_one_active_run and worker leasing.
CREATE FUNCTION agent_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source "AgentRun"; step "AgentStep"; execution "AgentRun";
BEGIN
  SELECT * INTO STRICT source FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
  SELECT * INTO STRICT step FROM "AgentStep" WHERE id=NEW.id AND "userId"=NEW."userId";
  IF source."taskId"<>NEW."taskId" OR step."runId"<>source.id OR step.name<>'propose_action' OR step."requestId" IS NOT NULL THEN
    RAISE EXCEPTION 'proposal outside source task';
  END IF;
  IF TG_OP='INSERT' AND (NEW.status<>'PENDING' OR NEW.revision<>1) THEN RAISE EXCEPTION 'proposal must start pending'; END IF;
  IF TG_OP='UPDATE' THEN
    IF (NEW.id,NEW."userId",NEW."taskId",NEW."runId",NEW."modelId",NEW."priceVersionId",NEW."creditsPerImage",NEW."createdAt")
       IS DISTINCT FROM (OLD.id,OLD."userId",OLD."taskId",OLD."runId",OLD."modelId",OLD."priceVersionId",OLD."creditsPerImage",OLD."createdAt") THEN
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
CREATE TRIGGER agent_proposal_guard BEFORE INSERT OR UPDATE ON "AgentActionProposal" FOR EACH ROW EXECUTE FUNCTION agent_proposal_guard();
CREATE TRIGGER agent_proposal_preserved BEFORE DELETE ON "AgentActionProposal" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
