CREATE TABLE "StorageSettings" (
  id VARCHAR(20) PRIMARY KEY DEFAULT 'default',
  enabled BOOLEAN NOT NULL DEFAULT false,
  revision INTEGER NOT NULL DEFAULT 1,
  bucket VARCHAR(100) NOT NULL DEFAULT '',
  region VARCHAR(60) NOT NULL DEFAULT 'ap-guangzhou',
  prefix VARCHAR(80) NOT NULL DEFAULT 'hotel-ai',
  "signedUrlTtlSeconds" INTEGER NOT NULL DEFAULT 300,
  "encryptedCredentials" TEXT,
  "encryptionKeyVersion" INTEGER NOT NULL DEFAULT 1,
  "testedAt" TIMESTAMPTZ(3),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StorageSettings_singleton" CHECK (id = 'default'),
  CONSTRAINT "StorageSettings_values" CHECK (
    revision > 0 AND "encryptionKeyVersion" > 0
    AND "signedUrlTtlSeconds" BETWEEN 1 AND 3600
    AND prefix ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$'
    AND region ~ '^[a-z]{2}(-[a-z0-9]+)+$'
    AND (bucket = '' OR bucket ~ '^[a-z0-9][a-z0-9-]{0,61}-[0-9]+$')
    AND (NOT enabled OR (bucket <> '' AND "encryptedCredentials" IS NOT NULL AND "testedAt" IS NOT NULL))
  )
);
INSERT INTO "StorageSettings" (id) VALUES ('default');

-- 已存在的素材来自旧 COS 适配器；以后新写入默认本地，位置随素材保存。
ALTER TABLE "Asset" ADD COLUMN "storageDriver" VARCHAR(10) NOT NULL DEFAULT 'cos';
ALTER TABLE "Asset" ALTER COLUMN "storageDriver" SET DEFAULT 'local';
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_storage_driver" CHECK ("storageDriver" IN ('local', 'cos'));
