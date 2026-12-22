ALTER TABLE "PlatformSettings"
  ADD COLUMN "phoneLoginEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "emailLoginEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "loginMethodsRevision" INTEGER NOT NULL DEFAULT 0;

-- Preserve existing phone registrations and access for accounts with a verified phone.
UPDATE "PlatformSettings"
SET "phoneLoginEnabled" = true
WHERE "id" = 'default'
  AND (
    EXISTS (SELECT 1 FROM "RegistrationPolicy" WHERE "id" = 'default' AND "phoneEnabled")
    OR EXISTS (SELECT 1 FROM "User" WHERE "phone" IS NOT NULL AND "phoneVerifiedAt" IS NOT NULL)
  );
