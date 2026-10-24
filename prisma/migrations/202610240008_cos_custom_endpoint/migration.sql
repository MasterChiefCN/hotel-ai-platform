-- 支持已绑定的自定义 COS 源站，保留必填、HTTPS 根域名及公开 CDN 格式约束。
ALTER TABLE "StorageSettings" DROP CONSTRAINT "StorageSettings_domains";
ALTER TABLE "StorageSettings" ADD CONSTRAINT "StorageSettings_domains" CHECK (
  (endpoint = '' AND bucket = '' AND "encryptedCredentials" IS NULL AND NOT enabled
    OR bucket <> '' AND length(endpoint) <= 261
      AND endpoint ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
      AND endpoint !~ '\.(localhost|local|internal|lan|home|test|invalid)$')
  AND ("cdnDomain" IS NULL OR (
    endpoint <> ''
    AND length("cdnDomain") <= 261
    AND "cdnDomain" ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
    AND "cdnDomain" !~ '\.(localhost|local|internal|lan|home|test|invalid)$'
  ))
);
