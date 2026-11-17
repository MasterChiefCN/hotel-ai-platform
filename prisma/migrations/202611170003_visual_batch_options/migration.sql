-- CreateTable
CREATE TABLE "VisualBatch" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "templateVersionId" UUID NOT NULL,
    "creditEpoch" INTEGER NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "encryptedInput" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisualBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisualBatchItem" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "materialId" UUID NOT NULL,
    "creationId" UUID,
    "error" VARCHAR(200),

    CONSTRAINT "VisualBatchItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VisualBatch_userId_createdAt_idx" ON "VisualBatch"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "VisualBatch_id_userId_key" ON "VisualBatch"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "VisualBatch_userId_idempotencyKey_key" ON "VisualBatch"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "VisualBatchItem_creationId_key" ON "VisualBatchItem"("creationId");

-- CreateIndex
CREATE INDEX "VisualBatchItem_creationId_error_idx" ON "VisualBatchItem"("creationId", "error");

-- CreateIndex
CREATE UNIQUE INDEX "VisualBatchItem_creationId_userId_key" ON "VisualBatchItem"("creationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "VisualBatchItem_batchId_position_key" ON "VisualBatchItem"("batchId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "VisualBatchItem_batchId_materialId_key" ON "VisualBatchItem"("batchId", "materialId");

-- AddForeignKey
ALTER TABLE "VisualBatch" ADD CONSTRAINT "VisualBatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualBatch" ADD CONSTRAINT "VisualBatch_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "VisualTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualBatchItem" ADD CONSTRAINT "VisualBatchItem_batchId_userId_fkey" FOREIGN KEY ("batchId", "userId") REFERENCES "VisualBatch"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualBatchItem" ADD CONSTRAINT "VisualBatchItem_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualBatchItem" ADD CONSTRAINT "VisualBatchItem_creationId_userId_fkey" FOREIGN KEY ("creationId", "userId") REFERENCES "VisualCreation"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Requests, pricing and private batch inputs are immutable after acceptance.
ALTER TABLE "VisualBatch" ADD CONSTRAINT "VisualBatch_creditEpoch_check" CHECK ("creditEpoch" >= 0);
ALTER TABLE "VisualBatchItem" ADD CONSTRAINT "VisualBatchItem_position_check" CHECK ("position" >= 0 AND "position" < 30);
ALTER TABLE "VisualBatchItem" ADD CONSTRAINT "VisualBatchItem_result_check" CHECK ("creationId" IS NULL OR "error" IS NULL);
CREATE FUNCTION protect_visual_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'visual batch input is immutable';
END;
$$;
CREATE TRIGGER "VisualBatch_immutable" BEFORE UPDATE OR DELETE ON "VisualBatch" FOR EACH ROW EXECUTE FUNCTION protect_visual_batch();
CREATE FUNCTION protect_visual_batch_item() RETURNS trigger LANGUAGE plpgsql AS $$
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
      AND (SELECT COUNT(*) FROM "RequestMaterial" x WHERE x."requestId" = r."requestId") = 1
  ) THEN RAISE EXCEPTION 'visual batch item source mismatch'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "VisualBatchItem_guard" BEFORE UPDATE OR DELETE ON "VisualBatchItem" FOR EACH ROW EXECUTE FUNCTION protect_visual_batch_item();

-- Retire style requirements without rewriting any immutable published version.
CREATE FUNCTION valid_visual_config_v2(c jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE item jsonb; ids text[] := ARRAY[]::text[];
BEGIN
  IF jsonb_typeof(c) <> 'object' OR NOT c ?& ARRAY['name','description','prompt','defaultModelId']
    OR jsonb_typeof(c->'name') <> 'string' OR length(trim(c->>'name')) NOT BETWEEN 1 AND 80
    OR jsonb_typeof(c->'description') <> 'string' OR length(c->>'description') > 200
    OR jsonb_typeof(c->'prompt') <> 'string' OR length(trim(c->>'prompt')) = 0 THEN RETURN false; END IF;
  IF c ? 'allowBatch' AND jsonb_typeof(c->'allowBatch') <> 'boolean' THEN RETURN false; END IF;
  IF c->>'allowBatch' = 'true' AND c->>'referenceMode' = 'compose' THEN RETURN false; END IF;
  IF c ? 'creditsPerImage' THEN
    IF jsonb_typeof(c->'creditsPerImage') <> 'string' OR c->>'creditsPerImage' !~ '^(0|[1-9][0-9]{0,16})([.][0-9]{1,2})?$' THEN RETURN false; END IF;
    IF (c->>'creditsPerImage')::numeric > 92233720368547758.07 THEN RETURN false; END IF;
  END IF;
  IF c ? 'options' THEN
    IF jsonb_typeof(c->'options') <> 'array' OR jsonb_array_length(c->'options') > 20 THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(c->'options') LOOP
      IF jsonb_typeof(item) <> 'object' OR NOT item ?& ARRAY['id','label','prompt']
        OR jsonb_typeof(item->'id') <> 'string' OR item->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        OR jsonb_typeof(item->'label') <> 'string' OR length(trim(item->>'label')) NOT BETWEEN 1 AND 60
        OR jsonb_typeof(item->'prompt') <> 'string' OR length(trim(item->>'prompt')) NOT BETWEEN 1 AND 2000
        OR item->>'id' = ANY(ids) THEN RETURN false; END IF;
      ids := array_append(ids, item->>'id');
    END LOOP;
  END IF;
  RETURN true;
END;
$$;
ALTER TABLE "VisualTemplateVersion" DROP CONSTRAINT "visual_template_config";
ALTER TABLE "VisualTemplateVersion" ADD CONSTRAINT "visual_template_config" CHECK (version > 0 AND valid_visual_config_v2(config));

CREATE INDEX "VisualBatchItem_materialId_creationId_idx" ON "VisualBatchItem"("materialId", "creationId");
