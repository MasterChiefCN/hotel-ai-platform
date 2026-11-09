BEGIN;
CREATE FUNCTION announcement_body_valid(value jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE block jsonb; images integer := 0; chars integer := 0; meaningful boolean := false;
BEGIN
  IF value IS NULL THEN RETURN true; END IF;
  IF jsonb_typeof(value) <> 'array' OR jsonb_array_length(value) NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
  FOR block IN SELECT jsonb_array_elements(value) LOOP
    IF jsonb_typeof(block) <> 'object' THEN RETURN false; END IF;
    IF block->>'type' = 'text' THEN
      IF NOT (block ?& ARRAY['type','text']) OR (block - ARRAY['type','text']) <> '{}' OR jsonb_typeof(block->'text') <> 'string' THEN RETURN false; END IF;
      chars := chars + length(block->>'text');
      meaningful := meaningful OR length(btrim(block->>'text')) > 0;
    ELSIF block->>'type' = 'image' THEN
      IF NOT (block ?& ARRAY['type','assetId','caption']) OR (block - ARRAY['type','assetId','caption']) <> '{}' OR
        jsonb_typeof(block->'assetId') <> 'string' OR (block->>'assetId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR
        jsonb_typeof(block->'caption') <> 'string' OR length(block->>'caption') > 200 THEN RETURN false; END IF;
      images := images + 1; meaningful := true;
    ELSE RETURN false;
    END IF;
  END LOOP;
  RETURN meaningful AND images <= 20 AND chars <= 5000;
END $$;
ALTER TABLE "Announcement" ADD COLUMN body jsonb,
  ADD CONSTRAINT announcement_body_valid CHECK (announcement_body_valid(body) AND (body IS NULL OR channel='OTA'));

CREATE TABLE "AnnouncementAsset" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "storageDriver" varchar(10) NOT NULL CHECK ("storageDriver" IN ('local','cos')),
  bucket text NOT NULL, region text NOT NULL, "objectKey" text NOT NULL UNIQUE,
  "contentType" varchar(30) NOT NULL CHECK ("contentType" IN ('image/jpeg','image/png','image/webp')),
  "sizeBytes" bigint NOT NULL CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 16777216),
  state varchar(20) NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','READY','FAILED','DELETING')),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "AnnouncementImage" (
  "announcementId" uuid NOT NULL REFERENCES "Announcement"(id) ON DELETE CASCADE,
  "assetId" uuid NOT NULL REFERENCES "AnnouncementAsset"(id) ON DELETE RESTRICT,
  PRIMARY KEY ("announcementId","assetId")
);
CREATE INDEX "AnnouncementImage_assetId_idx" ON "AnnouncementImage"("assetId");
CREATE FUNCTION announcement_image_ready() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "AnnouncementAsset" WHERE id=NEW."assetId" AND state='READY' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'announcement image not ready'; END IF;
  PERFORM id FROM "Announcement" WHERE id=NEW."announcementId" AND channel='OTA';
  IF NOT FOUND THEN RAISE EXCEPTION 'images require OTA channel'; END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  EXECUTE format('ALTER FUNCTION announcement_image_ready() SET search_path = pg_catalog, %I', current_schema());
END $$;
CREATE TRIGGER announcement_image_ready BEFORE INSERT OR UPDATE ON "AnnouncementImage" FOR EACH ROW EXECUTE FUNCTION announcement_image_ready();
COMMIT;
