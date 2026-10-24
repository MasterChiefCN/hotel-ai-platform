ALTER TABLE "StorageSettings"
  ADD COLUMN endpoint VARCHAR(270) NOT NULL DEFAULT '',
  ADD COLUMN "cdnDomain" VARCHAR(270);

-- 保留已配置/启用环境的原源站访问行为，不要求中断现有 COS 服务。
UPDATE "StorageSettings"
SET endpoint = 'https://' || bucket || '.cos.' || region || '.myqcloud.com'
WHERE bucket <> '';

ALTER TABLE "StorageSettings" ADD CONSTRAINT "StorageSettings_domains" CHECK (
  (endpoint = '' AND bucket = '' AND "encryptedCredentials" IS NULL AND NOT enabled
    OR bucket <> '' AND (endpoint = 'https://' || bucket || '.cos.' || region || '.myqcloud.com'
      OR endpoint = 'https://' || bucket || '.cos.' || region || '.tencentcos.cn'))
  AND ("cdnDomain" IS NULL OR (
    endpoint <> ''
    AND length("cdnDomain") <= 261
    AND "cdnDomain" ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
    AND "cdnDomain" !~ '\.(localhost|local|internal|lan|home|test|invalid)$'
  ))
);
