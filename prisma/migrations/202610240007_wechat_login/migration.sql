-- 微信登录与微信支付使用独立配置；不改写已有迁移。
CREATE TABLE "SocialLoginSettings" (
  id varchar(20) PRIMARY KEY DEFAULT 'wechat', "appId" varchar(32) NOT NULL DEFAULT '',
  "encryptedSecret" text, "encryptionKeyVersion" integer NOT NULL DEFAULT 1,
  enabled boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1,
  "testedAt" timestamptz(3), "updatedAt" timestamptz(3) NOT NULL,
  CONSTRAINT social_settings_valid CHECK (id = 'wechat' AND revision > 0 AND "encryptionKeyVersion" = 1
    AND ("appId" = '' OR "appId" ~ '^wx[a-zA-Z0-9]{16}$')
    AND (NOT enabled OR ("encryptedSecret" IS NOT NULL AND "testedAt" IS NOT NULL AND "appId" <> '')))
);
INSERT INTO "SocialLoginSettings" (id,"updatedAt") VALUES ('wechat',now());
CREATE TABLE "ExternalIdentity" (
  id uuid PRIMARY KEY, "userId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
  provider varchar(20) NOT NULL DEFAULT 'wechat', "appId" varchar(32) NOT NULL,
  "subjectHash" char(64) NOT NULL, "encryptedSubject" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT external_identity_valid CHECK (provider = 'wechat' AND "appId" ~ '^wx[a-zA-Z0-9]{16}$'
    AND "subjectHash" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "ExternalIdentity_id_userId_key" ON "ExternalIdentity"(id,"userId");
CREATE UNIQUE INDEX "ExternalIdentity_provider_appId_subjectHash_key" ON "ExternalIdentity"(provider,"appId","subjectHash");
CREATE UNIQUE INDEX "ExternalIdentity_userId_provider_key" ON "ExternalIdentity"("userId",provider);
-- 用户要求永久关联：包括管理员业务接口在内，均不能解绑、替换或转移。
CREATE TRIGGER "external_identity_immutable" BEFORE UPDATE OR DELETE ON "ExternalIdentity" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
ALTER TABLE "Session" ADD COLUMN "authMethod" varchar(20) NOT NULL DEFAULT 'PASSWORD', ADD COLUMN "externalIdentityId" uuid;
ALTER TABLE "Session" ADD CONSTRAINT "session_external_identity_fk" FOREIGN KEY ("externalIdentityId","userId") REFERENCES "ExternalIdentity"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "Session" ADD CONSTRAINT "session_auth_method_valid" CHECK (
  ("authMethod" = 'PASSWORD' AND "externalIdentityId" IS NULL) OR ("authMethod" = 'WECHAT' AND "externalIdentityId" IS NOT NULL));
CREATE TABLE "OAuthTransaction" (
  id uuid PRIMARY KEY, "stateHash" char(64) NOT NULL, "browserHash" char(64), "handoffHash" char(64),
  "sessionHash" char(64) NOT NULL, purpose varchar(20) NOT NULL, state varchar(20) NOT NULL DEFAULT 'CREATED',
  "appId" varchar(32) NOT NULL, "configRevision" integer NOT NULL, "policyVersion" integer NOT NULL,
  "subjectHash" char(64), "encryptedSubject" text, "externalIdentityId" uuid,
  "pendingUserId" uuid, "actorSessionId" uuid, "credentialHash" char(64), mode varchar(20),
  email varchar(254), "verificationId" char(64), error varchar(40),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(), "expiresAt" timestamptz(3) NOT NULL,
  CONSTRAINT oauth_valid CHECK (purpose IN ('LOGIN','BIND','TEST')
    AND state IN ('CREATED','EXCHANGING','IDENTIFIED','EMAIL','DONE','FAILED','CANCELLED')
    AND (mode IS NULL OR mode IN ('LOGIN','LINK','REGISTER'))
    AND "configRevision" > 0 AND "policyVersion" > 0 AND "expiresAt" > "createdAt"
    AND "stateHash" ~ '^[a-f0-9]{64}$' AND "sessionHash" ~ '^[a-f0-9]{64}$'
    AND ("browserHash" IS NULL OR "browserHash" ~ '^[a-f0-9]{64}$')
    AND ("handoffHash" IS NULL OR (purpose = 'TEST' AND state = 'CREATED'))
    AND (purpose <> 'TEST' OR ("pendingUserId" IS NOT NULL AND "actorSessionId" IS NOT NULL AND "credentialHash" IS NOT NULL))
    AND (email IS NULL OR email = lower(trim(email))))
);
CREATE UNIQUE INDEX "OAuthTransaction_stateHash_key" ON "OAuthTransaction"("stateHash");
CREATE UNIQUE INDEX "OAuthTransaction_browserHash_key" ON "OAuthTransaction"("browserHash");
CREATE UNIQUE INDEX "OAuthTransaction_handoffHash_key" ON "OAuthTransaction"("handoffHash");
CREATE INDEX "OAuthTransaction_expiresAt_idx" ON "OAuthTransaction"("expiresAt");
ALTER TABLE "EmailVerification" DROP CONSTRAINT "Verification_fields";
ALTER TABLE "EmailVerification" ADD CONSTRAINT "Verification_fields" CHECK (
  attempts BETWEEN 0 AND 5 AND purpose IN ('REGISTER','LOGIN','BIND','RESET_PASSWORD','WECHAT')
  AND "expiresAt" > "sentAt" AND email = lower(trim(email)) AND "policyVersion" > 0
  AND (purpose <> 'RESET_PASSWORD' OR ("userId" IS NOT NULL AND "credentialHash" IS NOT NULL))
  AND (purpose <> 'WECHAT' OR "credentialHash" IS NOT NULL));
