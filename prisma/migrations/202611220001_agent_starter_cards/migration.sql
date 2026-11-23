ALTER TABLE "AgentSettings"
  ADD COLUMN "starterCards" JSONB,
  ADD COLUMN "starterRevision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "AgentSettings" ADD CONSTRAINT "AgentSettings_starterCards_array"
  CHECK ("starterCards" IS NULL OR jsonb_typeof("starterCards") = 'array');
