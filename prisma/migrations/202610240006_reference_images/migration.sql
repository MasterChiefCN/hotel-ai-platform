ALTER TABLE "StorageSettings" ADD COLUMN "referenceRetentionDays" INTEGER NOT NULL DEFAULT 7,
  ADD CONSTRAINT "StorageSettings_reference_retention" CHECK ("referenceRetentionDays" BETWEEN 1 AND 30);
ALTER TABLE "ProviderModel" ADD COLUMN "imageInput" VARCHAR(20) NOT NULL DEFAULT 'none',
  ADD COLUMN "maxReferenceImages" INTEGER NOT NULL DEFAULT 4,
  ADD COLUMN "imageTokenBudget" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "ProviderModel_reference_input" CHECK (
    "imageInput" IN ('none', 'auto', 'base64', 'multipart') AND "maxReferenceImages" BETWEEN 1 AND 4
    AND "imageTokenBudget" BETWEEN 0 AND 1000000
    AND ("imageInput" = 'none' OR protocol IN ('chat_completions', 'images_generations'))
    AND ("imageInput" <> 'multipart' OR protocol = 'images_generations')
    AND ("imageInput" = 'none' OR protocol <> 'chat_completions' OR "imageTokenBudget" > 0)
  );
CREATE TABLE "ReferenceImage" (
  id UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  state VARCHAR(20) NOT NULL DEFAULT 'UPLOADING', "storageDriver" VARCHAR(10) NOT NULL,
  bucket TEXT NOT NULL, region TEXT NOT NULL, "objectKey" TEXT NOT NULL,
  "contentType" VARCHAR(30) NOT NULL, "sizeBytes" BIGINT NOT NULL,
  width INTEGER NOT NULL, height INTEGER NOT NULL, sha256 CHAR(64) NOT NULL,
  "retentionDays" INTEGER NOT NULL DEFAULT 7, "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "deletedAt" TIMESTAMPTZ(3),
  "cleanupLeaseUntil" TIMESTAMPTZ(3), "cleanupToken" UUID, "cleanupError" VARCHAR(60),
  UNIQUE (id, "userId"), UNIQUE (bucket, "objectKey"),
  CONSTRAINT "ReferenceImage_fields" CHECK (
    state IN ('UPLOADING','READY','DELETING','DELETED') AND "storageDriver" IN ('local','cos')
    AND "contentType" IN ('image/png','image/jpeg','image/webp') AND "sizeBytes" BETWEEN 1 AND 10485760
    AND width BETWEEN 1 AND 8192 AND height BETWEEN 1 AND 8192 AND width::bigint * height <= 16777216
    AND sha256 ~ '^[0-9a-f]{64}$' AND "retentionDays" BETWEEN 1 AND 30
    AND (state = 'DELETED') = ("deletedAt" IS NOT NULL)
  )
);
CREATE INDEX "ReferenceImage_userId_createdAt_idx" ON "ReferenceImage"("userId", "createdAt");
CREATE INDEX "ReferenceImage_state_expiresAt_cleanupLeaseUntil_idx" ON "ReferenceImage"(state, "expiresAt", "cleanupLeaseUntil");
CREATE TABLE "RequestReference" (
  "requestId" UUID NOT NULL, "referenceId" UUID NOT NULL, "userId" UUID NOT NULL, position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 3),
  PRIMARY KEY ("requestId", "referenceId"), UNIQUE ("requestId", position),
  FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id,"userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("referenceId", "userId") REFERENCES "ReferenceImage"(id,"userId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "RequestReference_referenceId_idx" ON "RequestReference"("referenceId");
CREATE TRIGGER "request_reference_immutable" BEFORE UPDATE OR DELETE ON "RequestReference" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION reference_identity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW."storageDriver",NEW.bucket,NEW.region,NEW."objectKey",NEW."contentType",NEW."sizeBytes",NEW.width,NEW.height,NEW.sha256,NEW."createdAt")
    IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD."storageDriver",OLD.bucket,OLD.region,OLD."objectKey",OLD."contentType",OLD."sizeBytes",OLD.width,OLD.height,OLD.sha256,OLD."createdAt")
    OR OLD.state = 'DELETED' AND NEW.state <> 'DELETED'
    OR OLD.state = 'DELETING' AND NEW.state NOT IN ('DELETING','DELETED') THEN
    RAISE EXCEPTION 'reference identity or deletion is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "reference_identity_immutable" BEFORE UPDATE ON "ReferenceImage" FOR EACH ROW EXECUTE FUNCTION reference_identity_immutable();
CREATE TRIGGER "reference_metadata_preserved" BEFORE DELETE ON "ReferenceImage" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
