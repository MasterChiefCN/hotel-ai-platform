-- 升级前必须停止旧 Worker；旧到期清理进程不能与素材迁移并行。
CREATE TABLE "MaterialSettings" (
  id TEXT PRIMARY KEY DEFAULT 'default', "defaultQuotaBytes" BIGINT NOT NULL DEFAULT 1073741824,
  revision INTEGER NOT NULL DEFAULT 1,
  CHECK (id = 'default' AND "defaultQuotaBytes" BETWEEN 1 AND 1099511627776 AND revision > 0)
);
INSERT INTO "MaterialSettings" (id) VALUES ('default');
CREATE TABLE "StorageAccount" (
  "userId" UUID PRIMARY KEY REFERENCES "User"(id) ON DELETE RESTRICT,
  "usedBytes" BIGINT NOT NULL DEFAULT 0, "reservedBytes" BIGINT NOT NULL DEFAULT 0,
  "quotaOverride" BIGINT, revision INTEGER NOT NULL DEFAULT 1,
  "checkedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("usedBytes" >= 0 AND "reservedBytes" >= 0 AND revision > 0 AND
    ("quotaOverride" IS NULL OR "quotaOverride" BETWEEN 1 AND 1099511627776))
);
CREATE INDEX "StorageAccount_checkedAt_idx" ON "StorageAccount"("checkedAt");
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_id_userId_key" UNIQUE (id,"userId");
CREATE TABLE "Material" (
  id UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
  source VARCHAR(10) NOT NULL, name VARCHAR(120) NOT NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'UPLOADING', width INTEGER, height INTEGER,
  "requestId" UUID, "legacyReferenceId" UUID UNIQUE,
  "legacyAssetId" UUID UNIQUE, indexed BOOLEAN NOT NULL DEFAULT true,
  "cleanupToken" UUID, "leaseUntil" TIMESTAMPTZ(3), "cleanupError" VARCHAR(60),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "deletedAt" TIMESTAMPTZ(3),
  UNIQUE (id, "userId"),
  FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id,"userId") ON DELETE RESTRICT,
  FOREIGN KEY ("legacyReferenceId", "userId") REFERENCES "ReferenceImage"(id,"userId") ON DELETE RESTRICT,
  FOREIGN KEY ("legacyAssetId", "userId") REFERENCES "Asset"(id,"userId") ON DELETE RESTRICT,
  CHECK (source IN ('UPLOAD','AIGC') AND length(trim(name)) > 0 AND
    state IN ('UPLOADING','READY','DELETING','DELETED','MISSING') AND
    (width IS NULL AND height IS NULL OR width IS NOT NULL AND height IS NOT NULL AND width BETWEEN 1 AND 8192 AND height BETWEEN 1 AND 8192 AND width::bigint * height <= 16777216) AND
    (state = 'DELETED') = ("deletedAt" IS NOT NULL))
);
CREATE INDEX "Material_userId_createdAt_id_idx" ON "Material"("userId","createdAt",id);
CREATE INDEX "Material_state_leaseUntil_idx" ON "Material"(state,"leaseUntil");
CREATE TABLE "MaterialFile" (
  id UUID PRIMARY KEY, "materialId" UUID NOT NULL, "userId" UUID NOT NULL,
  role VARCHAR(20) NOT NULL, "storageDriver" VARCHAR(10) NOT NULL,
  bucket TEXT NOT NULL, region TEXT NOT NULL, "objectKey" TEXT NOT NULL,
  "contentType" VARCHAR(30) NOT NULL, "sizeBytes" BIGINT NOT NULL, sha256 CHAR(64),
  state VARCHAR(20) NOT NULL DEFAULT 'PENDING', accounted BOOLEAN NOT NULL DEFAULT false,
  FOREIGN KEY ("materialId","userId") REFERENCES "Material"(id,"userId") ON DELETE RESTRICT,
  UNIQUE ("materialId",role), UNIQUE ("storageDriver",bucket,"objectKey"),
  CHECK (role IN ('ORIGINAL','THUMBNAIL','REFERENCE') AND "storageDriver" IN ('local','cos') AND
    "contentType" IN ('image/png','image/jpeg','image/webp') AND
    state IN ('PENDING','READY','DELETED') AND "sizeBytes" BETWEEN 1 AND 16777216 AND
    (role <> 'THUMBNAIL' OR "sizeBytes" <= 262144) AND
    (role <> 'REFERENCE' OR "sizeBytes" <= 10485760) AND
    (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$') AND (state <> 'DELETED' OR NOT accounted))
);
CREATE INDEX "MaterialFile_userId_state_idx" ON "MaterialFile"("userId",state);
CREATE TABLE "StorageReservation" (
  id UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"(id),
  operation VARCHAR(160) NOT NULL UNIQUE, "requestId" UUID UNIQUE, "materialId" UUID,
  amount BIGINT NOT NULL, state VARCHAR(20) NOT NULL DEFAULT 'HELD',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("requestId","userId") REFERENCES "AiRequest"(id,"userId") ON DELETE RESTRICT,
  FOREIGN KEY ("materialId","userId") REFERENCES "Material"(id,"userId") ON DELETE RESTRICT,
  CHECK (amount >= 0 AND state IN ('HELD','COMMITTED','RELEASED') AND length(operation) > 0)
);
CREATE INDEX "StorageReservation_userId_state_idx" ON "StorageReservation"("userId",state);
CREATE TABLE "RequestMaterial" (
  "requestId" UUID NOT NULL, "materialId" UUID NOT NULL, "userId" UUID NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 8),
  PRIMARY KEY ("requestId","materialId"), UNIQUE ("requestId",position),
  FOREIGN KEY ("requestId","userId") REFERENCES "AiRequest"(id,"userId") ON DELETE RESTRICT,
  FOREIGN KEY ("materialId","userId") REFERENCES "Material"(id,"userId") ON DELETE RESTRICT
);
CREATE INDEX "RequestMaterial_materialId_idx" ON "RequestMaterial"("materialId");
CREATE TRIGGER "request_material_immutable" BEFORE UPDATE OR DELETE ON "RequestMaterial" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

-- 同一旧 ID 映射到统一素材，不改写历史引用、对象位置和账本。
INSERT INTO "Material" (id,"userId",source,name,state,width,height,"legacyReferenceId",indexed,"createdAt","deletedAt")
SELECT r.id,r."userId",'UPLOAD','历史上传图片',
  CASE WHEN r.state = 'DELETED' THEN 'DELETED'
    WHEN r.state = 'UPLOADING' THEN 'DELETING'
    WHEN r.state = 'DELETING' AND EXISTS (SELECT 1 FROM "AuditLog" a WHERE a.action = 'reference.removed' AND a."targetId" = r.id::text) THEN 'DELETING'
    ELSE 'READY' END,
  r.width,r.height,r.id,false,r."createdAt",r."deletedAt" FROM "ReferenceImage" r;
INSERT INTO "Material" (id,"userId",source,name,state,"requestId","legacyAssetId",indexed,"createdAt")
SELECT a.id,a."userId",'AIGC','历史 AI 生成图片','READY',j."requestId",a.id,false,a."createdAt"
FROM "Asset" a LEFT JOIN "GenerationJob" j ON j.id = a."jobId";
INSERT INTO "MaterialFile" (id,"materialId","userId",role,"storageDriver",bucket,region,"objectKey","contentType","sizeBytes",sha256,state)
SELECT r.id,r.id,r."userId",'ORIGINAL',r."storageDriver",r.bucket,r.region,r."objectKey",r."contentType",r."sizeBytes",r.sha256,
  CASE WHEN r.state = 'DELETED' THEN 'DELETED' ELSE 'READY' END FROM "ReferenceImage" r;
INSERT INTO "MaterialFile" (id,"materialId","userId",role,"storageDriver",bucket,region,"objectKey","contentType","sizeBytes",state)
SELECT a.id,a.id,a."userId",'ORIGINAL',a."storageDriver",a.bucket,a.region,a."objectKey",a."contentType",a."sizeBytes",'READY' FROM "Asset" a;
INSERT INTO "RequestMaterial" ("requestId","materialId","userId",position)
SELECT "requestId","referenceId","userId",position FROM "RequestReference";
INSERT INTO "StorageAccount" ("userId","usedBytes")
SELECT u.id,COALESCE((SELECT SUM(f."sizeBytes") FROM "MaterialFile" f WHERE f."userId" = u.id AND f.state <> 'DELETED'),0)
FROM "User" u;
UPDATE "MaterialFile" SET accounted = true WHERE state <> 'DELETED';

CREATE FUNCTION material_identity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.source,NEW."requestId",NEW."legacyReferenceId",NEW."legacyAssetId",NEW."createdAt")
    IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.source,OLD."requestId",OLD."legacyReferenceId",OLD."legacyAssetId",OLD."createdAt")
    OR OLD.state = 'DELETED' AND NEW.state <> 'DELETED'
    OR OLD.state = 'DELETING' AND NEW.state NOT IN ('DELETING','DELETED') THEN
    RAISE EXCEPTION 'material identity or deletion is immutable';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "material_identity_immutable" BEFORE UPDATE ON "Material" FOR EACH ROW EXECUTE FUNCTION material_identity_immutable();
CREATE TRIGGER "material_preserved" BEFORE DELETE ON "Material" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION material_file_identity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW."materialId",NEW."userId",NEW.role,NEW."storageDriver",NEW.bucket,NEW.region,NEW."objectKey",NEW."contentType",NEW."sizeBytes")
    IS DISTINCT FROM ROW(OLD.id,OLD."materialId",OLD."userId",OLD.role,OLD."storageDriver",OLD.bucket,OLD.region,OLD."objectKey",OLD."contentType",OLD."sizeBytes")
    OR OLD.sha256 IS NOT NULL AND NEW.sha256 IS DISTINCT FROM OLD.sha256
    OR OLD.state = 'DELETED' AND NEW.state <> 'DELETED'
    OR OLD.state = 'READY' AND NEW.state = 'PENDING' THEN
    RAISE EXCEPTION 'material file identity is immutable';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "material_file_identity_immutable" BEFORE UPDATE ON "MaterialFile" FOR EACH ROW EXECUTE FUNCTION material_file_identity_immutable();
CREATE TRIGGER "material_file_preserved" BEFORE DELETE ON "MaterialFile" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION storage_reservation_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.operation,NEW."requestId",NEW.amount,NEW."createdAt")
    IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.operation,OLD."requestId",OLD.amount,OLD."createdAt")
    OR OLD."materialId" IS NOT NULL AND NEW."materialId" IS DISTINCT FROM OLD."materialId"
    OR OLD.state <> 'HELD' AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'storage reservation identity is immutable';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "storage_reservation_immutable" BEFORE UPDATE ON "StorageReservation" FOR EACH ROW EXECUTE FUNCTION storage_reservation_immutable();
CREATE TRIGGER "storage_reservation_preserved" BEFORE DELETE ON "StorageReservation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
