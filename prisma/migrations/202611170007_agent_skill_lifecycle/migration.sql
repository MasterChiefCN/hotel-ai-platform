ALTER TABLE "AgentSkill" ADD COLUMN "autoSelectable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AgentRun" ADD COLUMN "skillContextPurged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AgentRun" DROP CONSTRAINT run_skill_selection_version,
  ADD CONSTRAINT run_skill_selection_version CHECK ("skillSelectionVersion" IN (1, 2, 3));
CREATE INDEX agent_run_skill_catalog ON "AgentRun" USING GIN ("skillCatalog" jsonb_path_ops);

ALTER TABLE "UserAgentSkill" DROP CONSTRAINT "UserAgentSkill_skillId_fkey",
  ADD CONSTRAINT "UserAgentSkill_skillId_fkey" FOREIGN KEY ("skillId")
    REFERENCES "AgentSkill"(id) ON DELETE CASCADE;
ALTER TABLE "AgentSkillVersion" DROP CONSTRAINT skill_version_owner,
  ADD CONSTRAINT skill_version_owner FOREIGN KEY ("skillId") REFERENCES "AgentSkill"(id) ON DELETE CASCADE;
ALTER TABLE "AgentRunSkill" DROP CONSTRAINT run_skill_version,
  ADD CONSTRAINT run_skill_version FOREIGN KEY ("skillVersionId", "skillId")
    REFERENCES "AgentSkillVersion"(id, "skillId") ON DELETE CASCADE;
CREATE INDEX user_agent_skill_skill ON "UserAgentSkill" ("skillId");
CREATE INDEX agent_run_skill_version ON "AgentRunSkill" ("skillVersionId", "skillId");

-- Published versions and load records can only disappear with their parent skill.
CREATE FUNCTION protect_agent_skill_history() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "AgentSkill" WHERE id = OLD."skillId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'skill history is immutable while the skill exists';
END $$;
DROP TRIGGER skill_version_immutable ON "AgentSkillVersion";
CREATE TRIGGER skill_version_immutable BEFORE UPDATE OR DELETE ON "AgentSkillVersion"
  FOR EACH ROW EXECUTE FUNCTION protect_agent_skill_history();
DROP TRIGGER run_skill_immutable ON "AgentRunSkill";
CREATE TRIGGER run_skill_immutable BEFORE UPDATE OR DELETE ON "AgentRunSkill"
  FOR EACH ROW EXECUTE FUNCTION protect_agent_skill_history();

CREATE FUNCTION protect_agent_skill_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE remaining jsonb;
BEGIN
  IF NEW."skillSelectionVersion" IS DISTINCT FROM OLD."skillSelectionVersion"
     OR (OLD."encryptedOutcome" IS NOT NULL AND NEW."encryptedOutcome" IS DISTINCT FROM OLD."encryptedOutcome")
     OR (OLD."skillContextPurged" AND NOT NEW."skillContextPurged") THEN
    RAISE EXCEPTION 'agent capability snapshot immutable';
  END IF;
  IF NEW."skillCatalog" IS DISTINCT FROM OLD."skillCatalog" THEN
    SELECT COALESCE(jsonb_agg(entry ORDER BY pos), '[]'::jsonb) INTO remaining
    FROM jsonb_array_elements(OLD."skillCatalog") WITH ORDINALITY AS c(entry, pos)
    WHERE EXISTS (SELECT 1 FROM "AgentSkill" s WHERE s.id = (c.entry->>'id')::uuid);
    IF OLD."skillCatalog" IS NULL OR NEW."skillCatalog" IS DISTINCT FROM remaining
       OR NOT NEW."skillContextPurged" OR NEW."encryptedContext" IS NOT NULL THEN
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
DROP TRIGGER agent_capability_snapshot ON "AgentRun";
CREATE TRIGGER agent_capability_snapshot BEFORE UPDATE ON "AgentRun"
  FOR EACH ROW EXECUTE FUNCTION protect_agent_skill_snapshot();

CREATE FUNCTION assert_agent_skill_catalog_purged() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "AgentRun"
    WHERE "skillCatalog" @> jsonb_build_array(jsonb_build_object('id', OLD.id))
  ) THEN RAISE EXCEPTION 'deleted skill still has an agent run snapshot'; END IF;
  RETURN OLD;
END $$;
CREATE CONSTRAINT TRIGGER agent_skill_catalog_purged AFTER DELETE ON "AgentSkill"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_agent_skill_catalog_purged();

-- A load step holds a copy of the Markdown. Other steps retain their identity and links.
CREATE FUNCTION protect_agent_step_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF OLD.name = 'load_skill' AND OLD."requestId" IS NULL AND EXISTS (
    SELECT 1 FROM "AgentRun" WHERE id = OLD."runId" AND "skillContextPurged"
  ) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'agent step is immutable';
END $$;
DROP TRIGGER agent_step_preserved ON "AgentStep";
CREATE TRIGGER agent_step_preserved BEFORE DELETE ON "AgentStep"
  FOR EACH ROW EXECUTE FUNCTION protect_agent_step_delete();

-- Clear private planner prompt caches after quiescence without touching billing or request identity.
CREATE OR REPLACE FUNCTION protect_generation_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF ROW(NEW."userId", NEW."platformModelId", NEW."priceVersionId", NEW."idempotencyKey", NEW."payloadHash", NEW."purpose")
    IS DISTINCT FROM ROW(OLD."userId", OLD."platformModelId", OLD."priceVersionId", OLD."idempotencyKey", OLD."payloadHash", OLD."purpose") THEN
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
