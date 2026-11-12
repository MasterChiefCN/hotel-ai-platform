ALTER TABLE "PlatformSettings"
  ADD COLUMN "generationRevision" INTEGER NOT NULL DEFAULT 0 CHECK ("generationRevision" >= 0),
  ADD COLUMN "textModelId" UUID REFERENCES "PlatformModel"(id) ON DELETE RESTRICT,
  ADD COLUMN "imageModelId" UUID REFERENCES "PlatformModel"(id) ON DELETE RESTRICT;

CREATE FUNCTION check_global_generation_models() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."textModelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PlatformModel" WHERE id=NEW."textModelId" AND kind='text') THEN
    RAISE EXCEPTION 'global text model kind mismatch';
  END IF;
  IF NEW."imageModelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PlatformModel" WHERE id=NEW."imageModelId" AND kind='image-generation') THEN
    RAISE EXCEPTION 'global image model kind mismatch';
  END IF;
  IF TG_OP='UPDATE' AND (NEW."textModelId",NEW."imageModelId") IS DISTINCT FROM (OLD."textModelId",OLD."imageModelId") AND NEW."generationRevision" <> OLD."generationRevision"+1 THEN
    RAISE EXCEPTION 'global generation revision must advance';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER global_generation_models_check BEFORE INSERT OR UPDATE ON "PlatformSettings" FOR EACH ROW EXECUTE FUNCTION check_global_generation_models();

CREATE FUNCTION protect_global_model_kind() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind AND EXISTS (SELECT 1 FROM "PlatformSettings" WHERE "textModelId"=OLD.id OR "imageModelId"=OLD.id) THEN
    RAISE EXCEPTION 'global model kind is fixed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER global_model_kind_check BEFORE UPDATE ON "PlatformModel" FOR EACH ROW EXECUTE FUNCTION protect_global_model_kind();

ALTER TABLE "AgentRun" ADD COLUMN "modelSnapshot" JSONB;
ALTER TABLE "AgentRun" ADD CONSTRAINT agent_model_snapshot_shape CHECK (
  "modelSnapshot" IS NULL OR (
    jsonb_typeof("modelSnapshot")='object' AND "modelSnapshot" ?& ARRAY['textModelId','imageModelId'] AND
    ("modelSnapshot" - 'textModelId' - 'imageModelId')='{}'::jsonb AND
    ("modelSnapshot"->'textModelId'='null'::jsonb OR (jsonb_typeof("modelSnapshot"->'textModelId')='string' AND "modelSnapshot"->>'textModelId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')) AND
    ("modelSnapshot"->'imageModelId'='null'::jsonb OR (jsonb_typeof("modelSnapshot"->'imageModelId')='string' AND "modelSnapshot"->>'imageModelId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'))
  )
);
CREATE FUNCTION protect_agent_model_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."modelSnapshot" IS DISTINCT FROM OLD."modelSnapshot" THEN RAISE EXCEPTION 'agent model snapshot is immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_model_snapshot_immutable BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION protect_agent_model_snapshot();

DO $$ DECLARE fn TEXT; BEGIN
  FOREACH fn IN ARRAY ARRAY['check_global_generation_models','protect_global_model_kind','protect_agent_model_snapshot'] LOOP
    EXECUTE format('ALTER FUNCTION %I() SET search_path = pg_catalog, %I', fn, current_schema());
  END LOOP;
END $$;
