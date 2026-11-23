-- Replace publication history with one current document per skill.
BEGIN;

ALTER TABLE "AgentSkill" ADD COLUMN "contentId" uuid;
UPDATE "AgentSkill" s
SET "contentId" = v.id, draft = v.config, revision = s.revision + 1
FROM "AgentSkillVersion" v
WHERE v.id = s."currentVersionId";
UPDATE "AgentSkill"
SET "contentId" = gen_random_uuid(), revision = revision + 1
WHERE "contentId" IS NULL;
ALTER TABLE "AgentSkill" DROP CONSTRAINT skill_current_owner,
  DROP CONSTRAINT skill_enabled, DROP COLUMN "currentVersionId",
  ALTER COLUMN "contentId" SET NOT NULL;
ALTER TABLE "AgentSkill" RENAME COLUMN draft TO config;
ALTER TABLE "AgentSkill" RENAME CONSTRAINT skill_draft TO skill_config;
CREATE UNIQUE INDEX "AgentSkill_contentId_key" ON "AgentSkill" ("contentId");
ALTER TABLE "AgentRunSkill" DROP CONSTRAINT run_skill_version,
  ADD CONSTRAINT run_skill_identity FOREIGN KEY ("skillId") REFERENCES "AgentSkill"(id) ON DELETE CASCADE;
DROP TABLE "AgentSkillVersion";

-- Keep the original catalog field names for already queued and encrypted tool requests.
CREATE FUNCTION current_agent_skill_catalog(catalog jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
  SELECT COALESCE(jsonb_agg(entry ORDER BY pos), '[]'::jsonb)
  FROM jsonb_array_elements(catalog) WITH ORDINALITY AS c(entry, pos)
  WHERE EXISTS (
    SELECT 1 FROM "AgentSkill" s
    WHERE s.id = (c.entry->>'id')::uuid AND s."contentId" = (c.entry->>'versionId')::uuid
  )
$$;

CREATE OR REPLACE FUNCTION protect_agent_skill_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW."skillSelectionVersion" IS DISTINCT FROM OLD."skillSelectionVersion"
     OR (OLD."encryptedOutcome" IS NOT NULL AND NEW."encryptedOutcome" IS DISTINCT FROM OLD."encryptedOutcome")
     OR (OLD."skillContextPurged" AND NOT NEW."skillContextPurged") THEN
    RAISE EXCEPTION 'agent capability snapshot immutable';
  END IF;
  IF NEW."skillCatalog" IS DISTINCT FROM OLD."skillCatalog" THEN
    IF OLD."skillCatalog" IS NULL
       OR NEW."skillCatalog" IS DISTINCT FROM current_agent_skill_catalog(OLD."skillCatalog")
       OR NOT NEW."skillContextPurged" THEN
      RAISE EXCEPTION 'agent capability snapshot immutable';
    END IF;
  ELSIF NEW."skillContextPurged" IS DISTINCT FROM OLD."skillContextPurged" THEN
    RAISE EXCEPTION 'agent capability snapshot immutable';
  END IF;
  IF NEW."skillContextPurged" AND NEW."encryptedContext" IS NOT NULL THEN
    RAISE EXCEPTION 'purged agent context cannot be restored';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION protect_agent_skill_history() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (
    SELECT 1 FROM "AgentSkill" WHERE id = OLD."skillId" AND "contentId" = OLD."skillVersionId"
  ) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'current skill load records are immutable';
END $$;

CREATE FUNCTION assert_current_agent_skill_load() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  PERFORM 1 FROM "AgentSkill" WHERE id = NEW."skillId" AND "contentId" = NEW."skillVersionId" FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'skill content no longer current'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER run_skill_current_guard BEFORE INSERT ON "AgentRunSkill"
  FOR EACH ROW EXECUTE FUNCTION assert_current_agent_skill_load();

CREATE FUNCTION protect_agent_skill_content_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW.config IS DISTINCT FROM OLD.config AND NEW."contentId" = OLD."contentId" THEN
    RAISE EXCEPTION 'skill content identity must change when content changes';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_skill_content_identity BEFORE UPDATE ON "AgentSkill"
  FOR EACH ROW EXECUTE FUNCTION protect_agent_skill_content_identity();

CREATE OR REPLACE FUNCTION assert_agent_skill_catalog_purged() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."contentId" = OLD."contentId" THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM "AgentRun"
    WHERE "skillCatalog" @> jsonb_build_array(jsonb_build_object('id', OLD.id, 'versionId', OLD."contentId"))
  ) OR EXISTS (
    SELECT 1 FROM "AgentRunSkill" WHERE "skillId" = OLD.id AND "skillVersionId" = OLD."contentId"
  ) THEN RAISE EXCEPTION 'retired skill still has an agent run snapshot'; END IF;
  RETURN OLD;
END $$;
DROP TRIGGER agent_skill_catalog_purged ON "AgentSkill";
CREATE CONSTRAINT TRIGGER agent_skill_catalog_purged AFTER UPDATE OR DELETE ON "AgentSkill"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_agent_skill_catalog_purged();

CREATE FUNCTION purge_retired_agent_skill_content(skill_id uuid, reason text) RETURNS integer
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE run_ids uuid[];
BEGIN
  SELECT array_agg(affected.id) INTO run_ids
  FROM (
    SELECT r.id FROM "AgentRun" r
    WHERE (skill_id IS NULL OR r."skillCatalog" @> jsonb_build_array(jsonb_build_object('id', skill_id)))
      AND r."skillCatalog" IS DISTINCT FROM current_agent_skill_catalog(r."skillCatalog")
      AND r."skillCatalog" IS NOT NULL
    ORDER BY r.id FOR UPDATE NOWAIT
  ) affected;
  IF run_ids IS NULL THEN RETURN 0; END IF;

  IF EXISTS (
    SELECT 1 FROM "AgentRun" WHERE id = ANY(run_ids)
      AND (status IN ('RUNNING', 'WAITING_TOOL', 'RECONCILIATION') OR "leaseExpiresAt" > now())
  ) OR EXISTS (
    SELECT 1 FROM "AgentStep" s WHERE s."runId" = ANY(run_ids)
      AND s.status IN ('WAITING', 'RECONCILIATION')
      AND (s."requestId" IS NOT NULL OR s.name IN ('render_ota', 'web_search'))
  ) THEN
    RAISE EXCEPTION 'wait for tasks using retired skill content to finish' USING ERRCODE = '55006';
  END IF;

  UPDATE "AgentActionProposal" SET status = 'STALE', "updatedAt" = now()
  WHERE "runId" = ANY(run_ids) AND status = 'PENDING';
  UPDATE "AgentRun"
  SET "skillCatalog" = current_agent_skill_catalog("skillCatalog"),
      "skillContextPurged" = true, "encryptedContext" = NULL,
      "leaseToken" = NULL, "leaseExpiresAt" = NULL, "updatedAt" = now(),
      "errorCode" = CASE WHEN status IN ('QUEUED', 'FOLLOWUP', 'WAITING_APPROVAL') THEN reason ELSE "errorCode" END,
      "stopRequested" = "stopRequested" OR status IN ('QUEUED', 'FOLLOWUP', 'WAITING_APPROVAL'),
      status = CASE WHEN status IN ('QUEUED', 'FOLLOWUP', 'WAITING_APPROVAL') THEN 'STOPPED' ELSE status END
  WHERE id = ANY(run_ids);

  DELETE FROM "AgentRunSkill" rs
  WHERE rs."runId" = ANY(run_ids) AND NOT EXISTS (
    SELECT 1 FROM "AgentSkill" s WHERE s.id = rs."skillId" AND s."contentId" = rs."skillVersionId"
  );
  DELETE FROM "AgentStep" WHERE "runId" = ANY(run_ids) AND name = 'load_skill';
  UPDATE "AgentStep" SET "encryptedOutput" = NULL, "encryptedPreview" = NULL, "updatedAt" = now()
  WHERE "runId" = ANY(run_ids) AND name = 'planner';
  UPDATE "AiRequest" SET "encryptedInput" = NULL, "encryptedResult" = NULL
  WHERE id IN (SELECT "requestId" FROM "AgentStep" WHERE "runId" = ANY(run_ids) AND name = 'planner')
    AND status IN ('SUCCEEDED', 'FAILED');
  UPDATE "AgentTask" SET revision = revision + 1, "updatedAt" = now()
  WHERE id IN (SELECT "taskId" FROM "AgentRun" WHERE id = ANY(run_ids));
  RETURN cardinality(run_ids);
END $$;

SELECT purge_retired_agent_skill_content(NULL, 'SKILL_CHANGED');

COMMIT;
