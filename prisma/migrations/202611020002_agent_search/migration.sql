-- AlterTable
ALTER TABLE "AgentRun" ADD COLUMN     "searchVersionId" UUID;

-- CreateTable
CREATE TABLE "SearchSettings" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'default',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "currentVersionId" UUID NOT NULL,

    CONSTRAINT "SearchSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchConfigVersion" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "encryptedApiKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchRequest" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "configVersionId" UUID NOT NULL,
    "queryHash" CHAR(64) NOT NULL,
    "sourceStart" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(20) NOT NULL DEFAULT 'RUNNING',
    "unitCredits" BIGINT NOT NULL,
    "amount" BIGINT NOT NULL DEFAULT 0,
    "settled" BIGINT NOT NULL DEFAULT 0,
    "encryptedResult" TEXT,
    "errorCode" VARCHAR(80),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SearchRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchPage" (
    "id" UUID NOT NULL,
    "searchId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sourceIndex" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'RUNNING',
    "encryptedContent" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SearchPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SearchConfigVersion_version_key" ON "SearchConfigVersion"("version");

-- CreateIndex
CREATE INDEX "SearchRequest_runId_createdAt_idx" ON "SearchRequest"("runId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SearchRequest_id_userId_key" ON "SearchRequest"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "SearchPage_searchId_sourceIndex_key" ON "SearchPage"("searchId", "sourceIndex");

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_searchVersionId_fkey" FOREIGN KEY ("searchVersionId") REFERENCES "SearchConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchSettings" ADD CONSTRAINT "SearchSettings_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "SearchConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchRequest" ADD CONSTRAINT "SearchRequest_id_userId_fkey" FOREIGN KEY ("id", "userId") REFERENCES "AgentStep"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchRequest" ADD CONSTRAINT "SearchRequest_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "SearchConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchPage" ADD CONSTRAINT "SearchPage_searchId_userId_fkey" FOREIGN KEY ("searchId", "userId") REFERENCES "SearchRequest"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SearchSettings" ADD CONSTRAINT search_settings_singleton CHECK (id='default' AND revision>0);
ALTER TABLE "SearchConfigVersion" ADD CONSTRAINT search_config_valid CHECK (
  version>0 AND jsonb_typeof(config)='object' AND config ?& ARRAY['enabled','creditsPerSearch','maxSearches','maxPages']
  AND jsonb_typeof(config->'enabled')='boolean' AND jsonb_typeof(config->'creditsPerSearch')='string'
  AND jsonb_typeof(config->'maxSearches')='number' AND jsonb_typeof(config->'maxPages')='number'
  AND (config->>'creditsPerSearch') ~ '^[1-9][0-9]{0,8}$'
  AND (config->>'maxSearches')::int BETWEEN 1 AND 10
  AND (config->>'maxPages')::int BETWEEN 0 AND 5
  AND (NOT (config->>'enabled')::boolean OR "encryptedApiKey" IS NOT NULL)
);
ALTER TABLE "SearchRequest" ADD CONSTRAINT search_request_valid CHECK (
  status IN ('RUNNING','SUCCEEDED','EMPTY','FAILED') AND "unitCredits" BETWEEN 1 AND 999999999 AND "sourceStart">=0 AND "sourceStart"%5=0
  AND amount>=0 AND settled>=0 AND settled<=amount
  AND ((status='RUNNING' AND "completedAt" IS NULL AND amount=0 AND settled=0)
    OR (status='SUCCEEDED' AND "completedAt" IS NOT NULL AND "encryptedResult" IS NOT NULL AND amount="unitCredits")
    OR (status IN ('EMPTY','FAILED') AND "completedAt" IS NOT NULL AND amount=0 AND settled=0))
);
ALTER TABLE "SearchPage" ADD CONSTRAINT search_page_valid CHECK (
  "sourceIndex" BETWEEN 0 AND 4 AND status IN ('RUNNING','SUCCEEDED','FAILED')
  AND ((status='RUNNING' AND "completedAt" IS NULL)
    OR (status='SUCCEEDED' AND "completedAt" IS NOT NULL AND "encryptedContent" IS NOT NULL)
    OR (status='FAILED' AND "completedAt" IS NOT NULL))
);
ALTER TABLE "SearchRequest" ADD CONSTRAINT search_request_run_scope FOREIGN KEY ("runId","userId") REFERENCES "AgentRun"(id,"userId") ON DELETE RESTRICT;
CREATE TRIGGER search_version_immutable BEFORE UPDATE OR DELETE ON "SearchConfigVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER search_request_preserved BEFORE DELETE ON "SearchRequest" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER search_page_preserved BEFORE DELETE ON "SearchPage" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER search_settings_preserved BEFORE DELETE ON "SearchSettings" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION search_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "AgentRun"; s "AgentStep"; c "SearchConfigVersion";
BEGIN
  IF TG_OP='INSERT' AND TG_TABLE_NAME='SearchRequest' THEN
    SELECT * INTO STRICT r FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
    SELECT * INTO STRICT s FROM "AgentStep" WHERE id=NEW.id AND "userId"=NEW."userId";
    SELECT * INTO STRICT c FROM "SearchConfigVersion" WHERE id=NEW."configVersionId";
    IF s."runId"<>r.id OR s.name<>'web_search' OR r."searchVersionId" IS DISTINCT FROM c.id
      OR NOT (c.config->>'enabled')::boolean
      OR NEW."unitCredits"<>(c.config->>'creditsPerSearch')::bigint THEN RAISE EXCEPTION 'search scope or price mismatch'; END IF;
  ELSIF TG_OP='INSERT' AND TG_TABLE_NAME='SearchPage' THEN
    IF NOT EXISTS(SELECT 1 FROM "SearchRequest" WHERE id=NEW."searchId" AND "userId"=NEW."userId" AND status='SUCCEEDED') THEN RAISE EXCEPTION 'page outside successful search'; END IF;
  ELSIF TG_TABLE_NAME='AgentRun' THEN
    IF NEW."searchVersionId" IS DISTINCT FROM OLD."searchVersionId" THEN RAISE EXCEPTION 'immutable search snapshot'; END IF;
  ELSIF TG_TABLE_NAME='SearchSettings' THEN
    IF NEW.id<>OLD.id OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'search revision conflict'; END IF;
  ELSIF TG_TABLE_NAME='SearchRequest' THEN
    IF NEW.id<>OLD.id OR NEW."userId"<>OLD."userId" OR NEW."runId"<>OLD."runId"
      OR NEW."configVersionId"<>OLD."configVersionId" OR NEW."unitCredits"<>OLD."unitCredits"
      OR NEW."queryHash"<>OLD."queryHash" OR NEW."createdAt"<>OLD."createdAt"
      OR NEW."sourceStart"<>OLD."sourceStart"
      OR (OLD.status<>'RUNNING' AND NEW IS DISTINCT FROM OLD) THEN RAISE EXCEPTION 'immutable search receipt'; END IF;
  ELSIF TG_TABLE_NAME='SearchPage' THEN
    IF NEW.id<>OLD.id OR NEW."userId"<>OLD."userId" OR NEW."searchId"<>OLD."searchId"
      OR NEW."sourceIndex"<>OLD."sourceIndex" OR NEW."createdAt"<>OLD."createdAt"
      OR (OLD.status<>'RUNNING' AND NEW IS DISTINCT FROM OLD) THEN RAISE EXCEPTION 'immutable search page'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER search_request_scope BEFORE INSERT OR UPDATE ON "SearchRequest" FOR EACH ROW EXECUTE FUNCTION search_integrity();
CREATE TRIGGER search_page_scope BEFORE INSERT OR UPDATE ON "SearchPage" FOR EACH ROW EXECUTE FUNCTION search_integrity();
CREATE TRIGGER search_run_snapshot BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION search_integrity();
CREATE TRIGGER search_settings_revision BEFORE UPDATE ON "SearchSettings" FOR EACH ROW EXECUTE FUNCTION search_integrity();
