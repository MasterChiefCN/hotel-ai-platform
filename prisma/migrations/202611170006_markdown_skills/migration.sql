-- Stop old API/Worker before applying. Experience content is deliberately retired.
ALTER TABLE "AgentRun" ADD COLUMN "skillSelectionVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "AgentRun" ALTER COLUMN "skillSelectionVersion" SET DEFAULT 2;
ALTER TABLE "AgentRun" ADD CONSTRAINT run_skill_selection_version CHECK ("skillSelectionVersion" IN (1,2));
CREATE TABLE "UserAgentSkill" (
 "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
 "skillId" UUID NOT NULL REFERENCES "AgentSkill"(id) ON DELETE RESTRICT,
 enabled BOOLEAN NOT NULL DEFAULT false,
 revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
 "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("userId", "skillId")
);
CREATE FUNCTION user_agent_skill_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."userId"<>OLD."userId" OR NEW."skillId"<>OLD."skillId" OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'user skill identity/revision invalid'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER user_agent_skill_revision BEFORE UPDATE ON "UserAgentSkill" FOR EACH ROW EXECUTE FUNCTION user_agent_skill_guard();
CREATE OR REPLACE FUNCTION agent_capability_integrity() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
 IF TG_TABLE_NAME='AgentRun' THEN
  IF NEW."skillSelectionVersion" IS DISTINCT FROM OLD."skillSelectionVersion" OR NEW."skillCatalog" IS DISTINCT FROM OLD."skillCatalog" OR (OLD."encryptedOutcome" IS NOT NULL AND NEW."encryptedOutcome" IS DISTINCT FROM OLD."encryptedOutcome") THEN RAISE EXCEPTION 'agent capability snapshot immutable'; END IF;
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
 ELSIF TG_TABLE_NAME='MaterialUnderstanding' THEN
  IF TG_OP='UPDATE' AND (NEW."materialId"<>OLD."materialId" OR NEW."userId"<>OLD."userId" OR NEW.revision<>OLD.revision+1) THEN RAISE EXCEPTION 'understanding identity/revision invalid'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Material" WHERE id=NEW."materialId" AND "userId"=NEW."userId" AND state='READY') THEN RAISE EXCEPTION 'understanding material unavailable'; END IF;
  IF NEW."requestId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "RequestMaterial" m JOIN "AiRequest" r ON r.id=m."requestId" WHERE m."requestId"=NEW."requestId" AND m."materialId"=NEW."materialId" AND m."userId"=NEW."userId" AND r.status='SUCCEEDED') THEN RAISE EXCEPTION 'understanding request mismatch'; END IF;
 END IF;
 RETURN NEW;
END $$;

DROP TABLE "AgentExperience";
