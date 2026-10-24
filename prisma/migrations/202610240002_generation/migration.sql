ALTER TABLE "AiRequest"
  ADD COLUMN "purpose" VARCHAR(20) NOT NULL DEFAULT 'user',
  ADD COLUMN "encryptedInput" TEXT,
  ADD COLUMN "encryptedResult" TEXT,
  ADD COLUMN "errorCode" VARCHAR(80),
  ADD COLUMN "leaseExpiresAt" TIMESTAMPTZ(3),
  ADD COLUMN "completedAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "request_purpose" CHECK ("purpose" IN ('user', 'admin-test')),
  ADD CONSTRAINT "request_lease" CHECK ("leaseExpiresAt" IS NULL OR "status" = 'RUNNING');
ALTER TABLE "AiAttempt" ADD COLUMN "routeSnapshot" JSONB;
CREATE INDEX "AiRequest_status_leaseExpiresAt_idx" ON "AiRequest" ("status", "leaseExpiresAt");
CREATE TRIGGER "usage_immutable" BEFORE UPDATE OR DELETE ON "UsageRecord"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION protect_generation_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."userId", NEW."platformModelId", NEW."priceVersionId", NEW."idempotencyKey", NEW."payloadHash", NEW."purpose", NEW."encryptedInput")
    IS DISTINCT FROM ROW(OLD."userId", OLD."platformModelId", OLD."priceVersionId", OLD."idempotencyKey", OLD."payloadHash", OLD."purpose", OLD."encryptedInput") THEN
    RAISE EXCEPTION 'generation request snapshot is immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "generation_snapshot_immutable" BEFORE UPDATE ON "AiRequest"
  FOR EACH ROW EXECUTE FUNCTION protect_generation_snapshot();
