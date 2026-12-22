ALTER TABLE "User" ADD COLUMN "phone" VARCHAR(14), ADD COLUMN "phoneVerifiedAt" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
ALTER TABLE "User" ADD CONSTRAINT "User_verified_phone_check"
  CHECK (("phone" IS NULL AND "phoneVerifiedAt" IS NULL) OR
         ("phone" IS NOT NULL AND "phone" ~ '^\+861[3-9][0-9]{9}$' AND "phoneVerifiedAt" IS NOT NULL));

CREATE TABLE "RegistrationPolicy" (
  "id" TEXT PRIMARY KEY DEFAULT 'default',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "phoneEnabled" BOOLEAN NOT NULL DEFAULT false,
  "emailEnabled" BOOLEAN NOT NULL DEFAULT true,
  "wechatEnabled" BOOLEAN NOT NULL DEFAULT true,
  "requireBoth" BOOLEAN NOT NULL DEFAULT false,
  "requireEmail" BOOLEAN NOT NULL DEFAULT false,
  "emailDomains" TEXT[] NOT NULL,
  "wechatVerification" VARCHAR(10) NOT NULL DEFAULT 'PHONE'
);

CREATE TABLE "SmsSettings" (
  "id" TEXT PRIMARY KEY DEFAULT 'default',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "recoveryEnabled" BOOLEAN NOT NULL DEFAULT false,
  "secretId" TEXT NOT NULL,
  "encryptedSecret" TEXT NOT NULL,
  "appId" TEXT NOT NULL,
  "signName" TEXT NOT NULL,
  "registrationTemplate" TEXT NOT NULL,
  "bindingTemplate" TEXT NOT NULL,
  "recoveryTemplate" TEXT NOT NULL
);

CREATE TABLE "PhoneChallenge" (
  "id" CHAR(64) PRIMARY KEY,
  "phone" VARCHAR(14) NOT NULL,
  "purpose" VARCHAR(20) NOT NULL,
  "binding" VARCHAR(128) NOT NULL,
  "codeHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "consumedAt" TIMESTAMPTZ(3)
);
CREATE INDEX "PhoneChallenge_expiresAt_idx" ON "PhoneChallenge"("expiresAt");

CREATE TABLE "AuthActivity" (
  "id" UUID PRIMARY KEY,
  "category" VARCHAR(12) NOT NULL,
  "purpose" VARCHAR(32) NOT NULL,
  "destination" VARCHAR(150) NOT NULL,
  "outcome" VARCHAR(20) NOT NULL,
  "reason" VARCHAR(100),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AuthActivity_category_createdAt_idx" ON "AuthActivity"("category", "createdAt");
