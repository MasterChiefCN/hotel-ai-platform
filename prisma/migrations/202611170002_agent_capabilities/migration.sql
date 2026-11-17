-- AlterTable
ALTER TABLE "AgentRun" ADD COLUMN     "encryptedOutcome" TEXT,
ADD COLUMN     "skillCatalog" JSONB;
ALTER TABLE "AgentRun" ADD COLUMN "deliveryCount" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "completedCount" INTEGER NOT NULL DEFAULT 0,
 ADD CONSTRAINT agent_delivery_counts CHECK ("completedCount">=0 AND "deliveryCount">="completedCount");

-- CreateTable
CREATE TABLE "AgentSkill" (
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "currentVersionId" UUID,
    "draft" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentSkill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentSkillVersion" (
    "id" UUID NOT NULL,
    "skillId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentSkillVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentRunSkill" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "skillId" UUID NOT NULL,
    "skillVersionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentRunSkill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentTaskState" (
    "taskId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "memoryRevision" INTEGER NOT NULL,
    "profileRevision" INTEGER NOT NULL,
    "encryptedState" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentTaskState_pkey" PRIMARY KEY ("taskId")
);

-- CreateTable
CREATE TABLE "AgentExperience" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sourceTaskId" UUID NOT NULL,
    "sourceMessageId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "memoryRevision" INTEGER NOT NULL,
    "profileRevision" INTEGER NOT NULL,
    "encryptedContent" TEXT NOT NULL,
    "tokenHashes" TEXT[],
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentExperience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialUnderstanding" (
    "materialId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "encryptedContent" TEXT NOT NULL,
    "tokenHashes" TEXT[],
    "source" VARCHAR(10) NOT NULL,
    "requestId" UUID,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MaterialUnderstanding_pkey" PRIMARY KEY ("materialId")
);

-- CreateTable
CREATE TABLE "AgentOtaLink" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "renderId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentOtaLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentSkill_code_key" ON "AgentSkill"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AgentSkill_currentVersionId_key" ON "AgentSkill"("currentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentSkillVersion_skillId_version_key" ON "AgentSkillVersion"("skillId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "AgentSkillVersion_id_skillId_key" ON "AgentSkillVersion"("id", "skillId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentRunSkill_runId_skillId_key" ON "AgentRunSkill"("runId", "skillId");

-- CreateIndex
CREATE INDEX "AgentExperience_userId_deletedAt_idx" ON "AgentExperience"("userId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentExperience_userId_sourceMessageId_key" ON "AgentExperience"("userId", "sourceMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialUnderstanding_requestId_key" ON "MaterialUnderstanding"("requestId");

-- CreateIndex
CREATE INDEX "MaterialUnderstanding_userId_idx" ON "MaterialUnderstanding"("userId");

-- CreateIndex
CREATE INDEX "AgentOtaLink_taskId_userId_idx" ON "AgentOtaLink"("taskId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMessage_id_userId_key" ON "AgentMessage"("id", "userId");

ALTER TABLE "AgentSkill" ADD CONSTRAINT skill_revision CHECK (revision > 0),
 ADD CONSTRAINT skill_code CHECK (code ~ '^[a-z][a-z0-9-]{1,59}$'),
 ADD CONSTRAINT skill_draft CHECK (jsonb_typeof(draft)='object' AND draft->>'code'=code),
 ADD CONSTRAINT skill_enabled CHECK (NOT enabled OR "currentVersionId" IS NOT NULL);
ALTER TABLE "AgentSkillVersion" ADD CONSTRAINT skill_version_positive CHECK (version > 0),
 ADD CONSTRAINT skill_version_owner FOREIGN KEY ("skillId") REFERENCES "AgentSkill"(id) ON DELETE RESTRICT,
 ADD CONSTRAINT skill_version_config CHECK (jsonb_typeof(config)='object');
ALTER TABLE "AgentSkill" ADD CONSTRAINT skill_current_owner FOREIGN KEY ("currentVersionId",id) REFERENCES "AgentSkillVersion"(id,"skillId") ON DELETE RESTRICT;
ALTER TABLE "AgentRunSkill" ADD CONSTRAINT run_skill_owner FOREIGN KEY ("runId","userId") REFERENCES "AgentRun"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT run_skill_version FOREIGN KEY ("skillVersionId","skillId") REFERENCES "AgentSkillVersion"(id,"skillId") ON DELETE RESTRICT;
ALTER TABLE "AgentTaskState" ADD CONSTRAINT task_state_owner FOREIGN KEY ("taskId","userId") REFERENCES "AgentTask"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT task_state_run FOREIGN KEY ("runId","userId") REFERENCES "AgentRun"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT task_state_revision CHECK (revision > 0);
ALTER TABLE "AgentExperience" ADD CONSTRAINT experience_user FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT,
 ADD CONSTRAINT experience_task FOREIGN KEY ("sourceTaskId","userId") REFERENCES "AgentTask"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT experience_message FOREIGN KEY ("sourceMessageId","userId") REFERENCES "AgentMessage"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT experience_revision CHECK (revision > 0);
ALTER TABLE "MaterialUnderstanding" ADD CONSTRAINT understanding_owner FOREIGN KEY ("materialId","userId") REFERENCES "Material"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT understanding_request FOREIGN KEY ("requestId","userId") REFERENCES "AiRequest"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT understanding_source CHECK (source IN ('MANUAL','AI') AND (source <> 'AI' OR "requestId" IS NOT NULL)),
 ADD CONSTRAINT understanding_revision CHECK (revision > 0);
ALTER TABLE "AgentOtaLink" ADD CONSTRAINT agent_ota_step FOREIGN KEY (id,"userId") REFERENCES "AgentStep"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT agent_ota_run FOREIGN KEY ("runId","userId") REFERENCES "AgentRun"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT agent_ota_task FOREIGN KEY ("taskId","userId") REFERENCES "AgentTask"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT agent_ota_revision FOREIGN KEY ("revisionId","userId") REFERENCES "OtaRevision"(id,"userId") ON DELETE RESTRICT,
 ADD CONSTRAINT agent_ota_render FOREIGN KEY ("renderId","userId") REFERENCES "OtaRender"(id,"userId") ON DELETE RESTRICT;
CREATE INDEX experience_search ON "AgentExperience" USING gin ("tokenHashes");
CREATE INDEX understanding_search ON "MaterialUnderstanding" USING gin ("tokenHashes");
CREATE TRIGGER skill_version_immutable BEFORE UPDATE OR DELETE ON "AgentSkillVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER run_skill_immutable BEFORE UPDATE OR DELETE ON "AgentRunSkill" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER agent_ota_immutable BEFORE UPDATE OR DELETE ON "AgentOtaLink" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

CREATE FUNCTION agent_capability_integrity() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
 IF TG_TABLE_NAME='AgentRun' THEN
  IF NEW."skillCatalog" IS DISTINCT FROM OLD."skillCatalog" OR (OLD."encryptedOutcome" IS NOT NULL AND NEW."encryptedOutcome" IS DISTINCT FROM OLD."encryptedOutcome") THEN RAISE EXCEPTION 'agent capability snapshot immutable'; END IF;
 ELSIF TG_TABLE_NAME='AgentSkill' THEN
  IF NEW.id<>OLD.id OR NEW.code<>OLD.code OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'skill identity/revision invalid'; END IF;
 ELSIF TG_TABLE_NAME='AgentRunSkill' THEN
  IF NOT EXISTS (SELECT 1 FROM "AgentRun" r, jsonb_array_elements(COALESCE(r."skillCatalog",'[]'::jsonb)) c WHERE r.id=NEW."runId" AND r."userId"=NEW."userId" AND c->>'id'=NEW."skillId"::text AND c->>'versionId'=NEW."skillVersionId"::text) THEN RAISE EXCEPTION 'skill outside run catalog'; END IF;
 ELSIF TG_TABLE_NAME IN ('AgentTaskState','AgentOtaLink') THEN
  IF NOT EXISTS (SELECT 1 FROM "AgentRun" WHERE id=NEW."runId" AND "taskId"=NEW."taskId" AND "userId"=NEW."userId") THEN RAISE EXCEPTION 'agent capability task mismatch'; END IF;
  IF TG_TABLE_NAME='AgentTaskState' AND TG_OP='UPDATE' THEN
   IF NEW."taskId"<>OLD."taskId" OR NEW."userId"<>OLD."userId" OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'task state identity/revision invalid'; END IF;
  END IF;
  IF TG_TABLE_NAME='AgentOtaLink' THEN
   IF NOT EXISTS (SELECT 1 FROM "AgentStep" WHERE id=NEW.id AND "runId"=NEW."runId") THEN RAISE EXCEPTION 'agent ota step mismatch'; END IF;
   IF NEW."renderId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "OtaRender" WHERE id=NEW."renderId" AND "revisionId"=NEW."revisionId") THEN RAISE EXCEPTION 'agent ota render mismatch'; END IF;
   IF NOT EXISTS (SELECT 1 FROM "AgentStep" s JOIN "OtaRevision" r ON r.id=NEW."revisionId" WHERE s.id=NEW.id AND ((s.name='analyze_ota' AND s."requestId"=r."requestId" AND NEW."renderId" IS NULL) OR (s.name='render_ota' AND NEW."renderId" IS NOT NULL))) THEN RAISE EXCEPTION 'agent ota request mismatch'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='AgentExperience' THEN
  IF NOT EXISTS (SELECT 1 FROM "AgentMessage" WHERE id=NEW."sourceMessageId" AND "taskId"=NEW."sourceTaskId" AND "userId"=NEW."userId") THEN RAISE EXCEPTION 'experience source mismatch'; END IF;
  IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW."userId"<>OLD."userId" OR NEW."sourceTaskId"<>OLD."sourceTaskId" OR NEW."sourceMessageId"<>OLD."sourceMessageId" OR NEW.revision<>OLD.revision+1 OR (OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS NULL)) THEN RAISE EXCEPTION 'experience identity/revision invalid'; END IF;
 ELSIF TG_TABLE_NAME='MaterialUnderstanding' THEN
  IF TG_OP='UPDATE' AND (NEW."materialId"<>OLD."materialId" OR NEW."userId"<>OLD."userId" OR NEW.revision<>OLD.revision+1) THEN RAISE EXCEPTION 'understanding identity/revision invalid'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Material" WHERE id=NEW."materialId" AND "userId"=NEW."userId" AND state='READY') THEN RAISE EXCEPTION 'understanding material unavailable'; END IF;
  IF NEW."requestId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "RequestMaterial" m JOIN "AiRequest" r ON r.id=m."requestId" WHERE m."requestId"=NEW."requestId" AND m."materialId"=NEW."materialId" AND m."userId"=NEW."userId" AND r.status='SUCCEEDED') THEN RAISE EXCEPTION 'understanding request mismatch'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER agent_capability_snapshot BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION agent_capability_integrity();
CREATE TRIGGER skill_revision_guard BEFORE UPDATE ON "AgentSkill" FOR EACH ROW EXECUTE FUNCTION agent_capability_integrity();
CREATE TRIGGER run_skill_catalog_guard BEFORE INSERT ON "AgentRunSkill" FOR EACH ROW EXECUTE FUNCTION agent_capability_integrity();
CREATE TRIGGER task_state_guard BEFORE INSERT OR UPDATE ON "AgentTaskState" FOR EACH ROW EXECUTE FUNCTION agent_capability_integrity();
CREATE TRIGGER experience_guard BEFORE INSERT OR UPDATE ON "AgentExperience" FOR EACH ROW EXECUTE FUNCTION agent_capability_integrity();
CREATE TRIGGER understanding_guard BEFORE INSERT OR UPDATE ON "MaterialUnderstanding" FOR EACH ROW EXECUTE FUNCTION agent_capability_integrity();
CREATE TRIGGER agent_ota_guard BEFORE INSERT ON "AgentOtaLink" FOR EACH ROW EXECUTE FUNCTION agent_capability_integrity();

CREATE FUNCTION invalidate_material_understanding() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
 IF NEW.state <> 'READY' THEN DELETE FROM "MaterialUnderstanding" WHERE "materialId"=NEW.id; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER material_understanding_invalidation AFTER UPDATE OF state ON "Material" FOR EACH ROW EXECUTE FUNCTION invalidate_material_understanding();
