-- Keep dish and shared tableware roles separate while a batch waits for dispatch.
ALTER TABLE "VisualBatch" ADD COLUMN "tablewareMaterialId" UUID;
CREATE INDEX "VisualBatch_tablewareMaterialId_idx" ON "VisualBatch"("tablewareMaterialId");
ALTER TABLE "VisualBatch" ADD CONSTRAINT "VisualBatch_tablewareMaterialId_userId_fkey"
  FOREIGN KEY ("tablewareMaterialId", "userId") REFERENCES "Material"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "VisualTemplateVersion" DROP CONSTRAINT "visual_reference_mode";
ALTER TABLE "VisualTemplateVersion" ADD CONSTRAINT "visual_reference_mode"
  CHECK (NOT (config ? 'referenceMode') OR
    (jsonb_typeof(config->'referenceMode') = 'string' AND config->>'referenceMode' IN ('primary','compose','tableware')));
ALTER TABLE "VisualTemplate" DROP CONSTRAINT "visual_draft_reference_mode";
ALTER TABLE "VisualTemplate" ADD CONSTRAINT "visual_draft_reference_mode"
  CHECK (draft IS NULL OR NOT (draft ? 'referenceMode') OR
    (jsonb_typeof(draft->'referenceMode') = 'string' AND draft->>'referenceMode' IN ('primary','compose','tableware')));

CREATE OR REPLACE FUNCTION protect_visual_batch_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'visual batch item cannot be deleted'; END IF;
  IF NEW.id <> OLD.id OR NEW."batchId" <> OLD."batchId" OR NEW."userId" <> OLD."userId" OR NEW.position <> OLD.position OR NEW."materialId" <> OLD."materialId"
    OR OLD."creationId" IS NOT NULL OR OLD.error IS NOT NULL THEN
    RAISE EXCEPTION 'visual batch item is immutable';
  END IF;
  IF NEW."creationId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "VisualRevision" r JOIN "VisualBatch" b ON b.id = NEW."batchId"
    JOIN "RequestMaterial" m ON m."requestId" = r."requestId"
    WHERE r."creationId" = NEW."creationId" AND r.sequence = 1 AND r."userId" = NEW."userId"
      AND r."templateVersionId" = b."templateVersionId" AND m."materialId" = NEW."materialId" AND m.position = 0
      AND (SELECT COUNT(*) FROM "RequestMaterial" x WHERE x."requestId" = r."requestId") = CASE WHEN b."tablewareMaterialId" IS NULL THEN 1 ELSE 2 END
      AND (b."tablewareMaterialId" IS NULL OR (b."tablewareMaterialId" <> NEW."materialId" AND EXISTS (
        SELECT 1 FROM "RequestMaterial" target WHERE target."requestId" = r."requestId"
          AND target.position = 1 AND target."materialId" = b."tablewareMaterialId"
      )))
  ) THEN RAISE EXCEPTION 'visual batch item source mismatch'; END IF;
  RETURN NEW;
END;
$$;

-- TABLEWARE_CARD_UPGRADE: append a version; never rewrite historical prompts or admin settings.
DO $$
DECLARE t record; next_id uuid; next_version integer;
BEGIN
  FOR t IN SELECT h.*, v.config FROM "VisualTemplate" h
    JOIN "VisualTemplateVersion" v ON v.id=h."currentVersionId"
    WHERE h."key"='food-plate' AND v.config->>'referenceMode' IS DISTINCT FROM 'tableware'
    FOR UPDATE OF h
  LOOP
    next_id := gen_random_uuid();
    SELECT COALESCE(MAX(version),0)+1 INTO next_version FROM "VisualTemplateVersion" WHERE "templateId"=t.id;
    INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config)
      VALUES (next_id,t.id,next_version,jsonb_set(t.config,'{referenceMode}','"tableware"'::jsonb));
    UPDATE "VisualTemplate" SET "currentVersionId"=next_id,revision=revision+1,
      draft=CASE WHEN draft IS NULL THEN NULL ELSE jsonb_set(draft,'{referenceMode}','"tableware"'::jsonb) END
      WHERE id=t.id;
  END LOOP;
END;
$$;
