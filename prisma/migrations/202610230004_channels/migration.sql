ALTER TABLE "Provider"
  ADD COLUMN "configurationVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "pendingModels" JSONB,
  ADD COLUMN "pendingSyncedAt" TIMESTAMPTZ(3),
  ADD COLUMN "archivedAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "Provider_version_positive" CHECK ("configurationVersion" > 0),
  ADD CONSTRAINT "Provider_timeout_range" CHECK ("timeoutMs" BETWEEN 1000 AND 180000),
  ADD CONSTRAINT "Provider_archived_disabled" CHECK ("archivedAt" IS NULL OR NOT enabled);
ALTER TABLE "ProviderModel"
  ADD COLUMN "available" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "source" VARCHAR(20) NOT NULL DEFAULT 'manual',
  ADD CONSTRAINT "ProviderModel_source_valid" CHECK (source IN ('manual', 'sync')),
  ADD CONSTRAINT "ProviderModel_unavailable_disabled" CHECK (available OR NOT enabled);
