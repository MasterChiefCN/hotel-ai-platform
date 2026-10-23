-- CreateEnum
CREATE TYPE "HotelRole" AS ENUM ('ADMIN', 'MEMBER', 'VIEWER');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "username" VARCHAR(32),
ALTER COLUMN "email" DROP NOT NULL;

-- 向前兼容已有账号，不从邮箱猜测可能冲突或泄露隐私的用户名。
UPDATE "User" SET "username" = 'user_' || left(replace(id::text, '-', ''), 27);
ALTER TABLE "User" ALTER COLUMN "username" SET NOT NULL;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "authPolicyVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "emailMfaVerified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "userAgent" VARCHAR(300);

-- CreateTable
CREATE TABLE "HotelMembership" (
    "hotelId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "HotelRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HotelMembership_pkey" PRIMARY KEY ("hotelId","userId")
);

-- CreateTable
CREATE TABLE "WorkspaceInvitation" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "email" VARCHAR(254),
    "inviteeId" UUID,
    "role" "MemberRole" NOT NULL DEFAULT 'MEMBER',
    "hotelId" UUID,
    "hotelRole" "HotelRole",
    "invitedBy" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailVerification" (
    "id" CHAR(64) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "purpose" VARCHAR(20) NOT NULL,
    "userId" UUID,
    "credentialHash" CHAR(64),
    "policyVersion" INTEGER NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMPTZ(3),

    CONSTRAINT "EmailVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformSettings" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'default',
    "initializedAt" TIMESTAMPTZ(3),
    "authPolicyVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "PlatformSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmtpSettings" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'default',
    "host" VARCHAR(253) NOT NULL,
    "port" INTEGER NOT NULL,
    "security" VARCHAR(20) NOT NULL,
    "username" VARCHAR(254) NOT NULL,
    "encryptedPassword" TEXT,
    "encryptionKeyVersion" INTEGER NOT NULL DEFAULT 1,
    "fromEmail" VARCHAR(254) NOT NULL,
    "fromName" VARCHAR(100) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SmtpSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthRateLimit" (
    "key" CHAR(64) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "resetAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AuthRateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "HotelMembership_workspaceId_userId_idx" ON "HotelMembership"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "WorkspaceInvitation_workspaceId_expiresAt_idx" ON "WorkspaceInvitation"("workspaceId", "expiresAt");

-- CreateIndex
CREATE INDEX "EmailVerification_email_purpose_sentAt_idx" ON "EmailVerification"("email", "purpose", "sentAt");

-- CreateIndex
CREATE INDEX "EmailVerification_expiresAt_idx" ON "EmailVerification"("expiresAt");

-- CreateIndex
CREATE INDEX "AuthRateLimit_resetAt_idx" ON "AuthRateLimit"("resetAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- AddForeignKey
ALTER TABLE "HotelMembership" ADD CONSTRAINT "HotelMembership_hotelId_workspaceId_fkey" FOREIGN KEY ("hotelId", "workspaceId") REFERENCES "Hotel"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HotelMembership" ADD CONSTRAINT "HotelMembership_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "Membership"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HotelMembership" ADD CONSTRAINT "HotelMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "WorkspaceInvitation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "WorkspaceInvitation_hotelId_workspaceId_fkey" FOREIGN KEY ("hotelId", "workspaceId") REFERENCES "Hotel"("id", "workspaceId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "User" ADD CONSTRAINT "User_username_normalized" CHECK (username ~ '^[a-z][a-z0-9_]{2,31}$');
ALTER TABLE "User" ADD CONSTRAINT "User_platform_role" CHECK ("platformRole" IN ('USER', 'ADMIN'));
CREATE UNIQUE INDEX "Membership_one_owner" ON "Membership" ("workspaceId") WHERE role = 'OWNER';
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "Invitation_target" CHECK ("inviteeId" IS NOT NULL OR email IS NOT NULL);
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "Invitation_roles" CHECK (role <> 'OWNER' AND (("hotelId" IS NULL AND "hotelRole" IS NULL) OR ("hotelId" IS NOT NULL AND "hotelRole" IS NOT NULL AND role = 'MEMBER')));
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "Invitation_email_normalized" CHECK (email IS NULL OR email = lower(trim(email)));
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "Invitation_invitee_fkey" FOREIGN KEY ("inviteeId") REFERENCES "User"(id) ON DELETE RESTRICT;
ALTER TABLE "EmailVerification" ADD CONSTRAINT "Verification_fields" CHECK (attempts BETWEEN 0 AND 5 AND purpose IN ('REGISTER', 'LOGIN', 'BIND') AND "expiresAt" > "sentAt" AND email = lower(trim(email)) AND "policyVersion" > 0);
ALTER TABLE "SmtpSettings" ADD CONSTRAINT "Smtp_fields" CHECK (id = 'default' AND port BETWEEN 1 AND 65535 AND security IN ('TLS', 'STARTTLS', 'NONE') AND "encryptionKeyVersion" = 1);
ALTER TABLE "PlatformSettings" ADD CONSTRAINT "Platform_singleton" CHECK (id = 'default' AND "authPolicyVersion" > 0);
ALTER TABLE "Session" ADD CONSTRAINT "Session_policy" CHECK ("authPolicyVersion" > 0);
ALTER TABLE "AuthRateLimit" ADD CONSTRAINT "Rate_count" CHECK (count > 0);
INSERT INTO "PlatformSettings" (id, "initializedAt") VALUES ('default', CASE WHEN EXISTS (SELECT 1 FROM "User" WHERE "platformRole" = 'ADMIN') THEN now() ELSE NULL END);
