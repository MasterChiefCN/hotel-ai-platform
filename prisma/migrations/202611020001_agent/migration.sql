-- CreateTable
CREATE TABLE "AgentSettings" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'default',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "currentVersionId" UUID,
    "draft" JSONB NOT NULL,

    CONSTRAINT "AgentSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentConfigVersion" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentMemory" (
    "userId" UUID NOT NULL,
    "encryptedPreferences" TEXT NOT NULL,
    "onboardingDismissed" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentMemory_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AgentTask" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentRun" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "configVersionId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'QUEUED',
    "encryptedInput" TEXT NOT NULL,
    "encryptedContext" TEXT,
    "memoryRevision" INTEGER NOT NULL DEFAULT 0,
    "profileRevision" INTEGER NOT NULL DEFAULT 0,
    "turnCount" INTEGER NOT NULL DEFAULT 0,
    "toolCount" INTEGER NOT NULL DEFAULT 0,
    "imageCount" INTEGER NOT NULL DEFAULT 0,
    "stopRequested" BOOLEAN NOT NULL DEFAULT false,
    "leaseToken" UUID,
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "errorCode" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentStep" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "key" VARCHAR(240) NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "encryptedInput" TEXT NOT NULL,
    "encryptedOutput" TEXT,
    "requestId" UUID,
    "errorCode" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentMessage" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "key" VARCHAR(240) NOT NULL,
    "role" VARCHAR(20) NOT NULL,
    "encryptedContent" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentArtifact" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "stepId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "operationRevisionId" UUID,
    "visualRevisionId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentConfigVersion_version_key" ON "AgentConfigVersion"("version");

-- CreateIndex
CREATE INDEX "AgentTask_userId_deletedAt_updatedAt_idx" ON "AgentTask"("userId", "deletedAt", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentTask_id_userId_key" ON "AgentTask"("id", "userId");

-- CreateIndex
CREATE INDEX "AgentRun_status_leaseExpiresAt_idx" ON "AgentRun"("status", "leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentRun_userId_idempotencyKey_key" ON "AgentRun"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "AgentRun_id_userId_key" ON "AgentRun"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_requestId_key" ON "AgentStep"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_runId_key_key" ON "AgentStep"("runId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_id_userId_key" ON "AgentStep"("id", "userId");

-- CreateIndex
CREATE INDEX "AgentMessage_taskId_createdAt_idx" ON "AgentMessage"("taskId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMessage_taskId_key_key" ON "AgentMessage"("taskId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "AgentArtifact_stepId_key" ON "AgentArtifact"("stepId");

-- CreateIndex
CREATE INDEX "AgentArtifact_taskId_userId_idx" ON "AgentArtifact"("taskId", "userId");

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "AgentTask"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "AgentConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentStep" ADD CONSTRAINT "AgentStep_runId_userId_fkey" FOREIGN KEY ("runId", "userId") REFERENCES "AgentRun"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMessage" ADD CONSTRAINT "AgentMessage_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "AgentTask"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Personal scope and exactly-once request/artifact association are database boundaries.
ALTER TABLE "AgentStep" ADD COLUMN "encryptedPreview" TEXT;
CREATE UNIQUE INDEX "VisualRevision_id_userId_key" ON "VisualRevision"(id,"userId");
CREATE UNIQUE INDEX "Session_id_userId_key" ON "Session"(id,"userId");
ALTER TABLE "AgentRun" ADD CONSTRAINT agent_run_session_scope FOREIGN KEY ("sessionId","userId") REFERENCES "Session"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "AgentSettings" ADD CONSTRAINT agent_settings_version_fk FOREIGN KEY ("currentVersionId") REFERENCES "AgentConfigVersion"(id) ON DELETE RESTRICT;
ALTER TABLE "AgentStep" ADD CONSTRAINT agent_step_request_scope FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "AgentArtifact" ADD CONSTRAINT agent_artifact_task_scope FOREIGN KEY ("taskId","userId") REFERENCES "AgentTask"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "AgentArtifact" ADD CONSTRAINT agent_artifact_run_scope FOREIGN KEY ("runId","userId") REFERENCES "AgentRun"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "AgentArtifact" ADD CONSTRAINT agent_artifact_step_scope FOREIGN KEY ("stepId","userId") REFERENCES "AgentStep"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "AgentArtifact" ADD CONSTRAINT agent_artifact_operation_scope FOREIGN KEY ("operationRevisionId","userId") REFERENCES "OperationRevision"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "AgentArtifact" ADD CONSTRAINT agent_artifact_visual_scope FOREIGN KEY ("visualRevisionId","userId") REFERENCES "VisualRevision"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "AgentArtifact" ADD CONSTRAINT agent_artifact_one_result CHECK (("operationRevisionId" IS NOT NULL)::integer+("visualRevisionId" IS NOT NULL)::integer=1);
ALTER TABLE "AgentRun" ADD CONSTRAINT agent_run_state CHECK (status IN ('QUEUED','FOLLOWUP','RUNNING','WAITING_TOOL','WAITING_INPUT','RECONCILIATION','STOPPED','PARTIAL','SUCCEEDED','FAILED') AND "turnCount">=0 AND "toolCount">=0 AND "imageCount">=0 AND "memoryRevision">=0 AND "profileRevision">=0);
ALTER TABLE "AgentStep" ADD CONSTRAINT agent_step_state CHECK (status IN ('PENDING','WAITING','RECONCILIATION','SUCCEEDED','FAILED'));
ALTER TABLE "AgentMessage" ADD CONSTRAINT agent_message_role CHECK (role IN ('user','assistant'));
ALTER TABLE "AgentMemory" ADD CONSTRAINT agent_memory_revision CHECK (revision>0);
ALTER TABLE "AgentSettings" ADD CONSTRAINT agent_settings_singleton CHECK (id='default' AND revision>0 AND jsonb_typeof(draft)='object');
CREATE UNIQUE INDEX agent_one_active_run ON "AgentRun"("userId") WHERE status IN ('QUEUED','RUNNING','WAITING_TOOL','RECONCILIATION');
CREATE TRIGGER agent_config_immutable BEFORE UPDATE OR DELETE ON "AgentConfigVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER agent_message_immutable BEFORE UPDATE OR DELETE ON "AgentMessage" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER agent_artifact_immutable BEFORE UPDATE OR DELETE ON "AgentArtifact" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER agent_task_preserved BEFORE DELETE ON "AgentTask" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER agent_run_preserved BEFORE DELETE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER agent_step_preserved BEFORE DELETE ON "AgentStep" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION agent_preserve_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'immutable agent owner'; END IF;
  IF TG_TABLE_NAME='AgentTask' THEN
    IF OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" THEN RAISE EXCEPTION 'deleted task cannot be restored'; END IF;
  ELSIF TG_TABLE_NAME='AgentRun' THEN
    IF (to_jsonb(NEW)->'taskId') IS DISTINCT FROM (to_jsonb(OLD)->'taskId') OR (to_jsonb(NEW)->'sessionId') IS DISTINCT FROM (to_jsonb(OLD)->'sessionId') OR (to_jsonb(NEW)->'configVersionId') IS DISTINCT FROM (to_jsonb(OLD)->'configVersionId') OR (to_jsonb(NEW)->'encryptedInput') IS DISTINCT FROM (to_jsonb(OLD)->'encryptedInput') OR (to_jsonb(NEW)->'payloadHash') IS DISTINCT FROM (to_jsonb(OLD)->'payloadHash') OR (to_jsonb(NEW)->'idempotencyKey') IS DISTINCT FROM (to_jsonb(OLD)->'idempotencyKey') THEN RAISE EXCEPTION 'immutable agent run'; END IF;
    IF NEW."turnCount"<OLD."turnCount" OR NEW."toolCount"<OLD."toolCount" OR NEW."imageCount"<OLD."imageCount" OR (OLD."stopRequested" AND NOT NEW."stopRequested") THEN RAISE EXCEPTION 'agent limits cannot be reset'; END IF;
  ELSIF TG_TABLE_NAME='AgentStep' THEN
    IF NEW."runId" IS DISTINCT FROM OLD."runId" OR NEW.key IS DISTINCT FROM OLD.key OR NEW.name IS DISTINCT FROM OLD.name OR NEW."encryptedInput" IS DISTINCT FROM OLD."encryptedInput" OR (OLD."requestId" IS NOT NULL AND NEW."requestId" IS DISTINCT FROM OLD."requestId") THEN RAISE EXCEPTION 'immutable agent step'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_task_identity BEFORE UPDATE ON "AgentTask" FOR EACH ROW EXECUTE FUNCTION agent_preserve_identity();
CREATE TRIGGER agent_run_identity BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION agent_preserve_identity();
CREATE TRIGGER agent_step_identity BEFORE UPDATE ON "AgentStep" FOR EACH ROW EXECUTE FUNCTION agent_preserve_identity();
CREATE FUNCTION agent_artifact_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "AgentRun"; s "AgentStep";
BEGIN
  SELECT * INTO STRICT r FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
  SELECT * INTO STRICT s FROM "AgentStep" WHERE id=NEW."stepId" AND "userId"=NEW."userId";
  IF r."taskId"<>NEW."taskId" OR s."runId"<>r.id OR s."requestId" IS NULL THEN RAISE EXCEPTION 'artifact outside task'; END IF;
  IF NEW."operationRevisionId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "OperationRevision" WHERE id=NEW."operationRevisionId" AND "requestId"=s."requestId") THEN RAISE EXCEPTION 'artifact request mismatch'; END IF;
  IF NEW."visualRevisionId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "VisualRevision" WHERE id=NEW."visualRevisionId" AND "requestId"=s."requestId") THEN RAISE EXCEPTION 'artifact request mismatch'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_artifact_consistency BEFORE INSERT ON "AgentArtifact" FOR EACH ROW EXECUTE FUNCTION agent_artifact_consistency();
