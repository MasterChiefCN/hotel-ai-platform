BEGIN;

ALTER TABLE "PlatformSettings"
  ADD COLUMN "guestModeEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "guestModeRevision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PlatformSettings"
  ADD CONSTRAINT "PlatformSettings_guestModeRevision_check" CHECK ("guestModeRevision" >= 0);

ALTER TABLE "AgentSettings"
  ADD COLUMN "guestShowcase" JSONB,
  ADD COLUMN "guestShowcaseRevision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "AgentSettings"
  ADD CONSTRAINT "AgentSettings_guestShowcaseRevision_check" CHECK ("guestShowcaseRevision" >= 0),
  ADD CONSTRAINT "AgentSettings_guestShowcase_object"
    CHECK ("guestShowcase" IS NULL OR jsonb_typeof("guestShowcase") = 'object');

COMMIT;
