-- Standalone free-creation pricing is separate from shared templates and assistant model prices.
CREATE TABLE "VisualFreePriceVersion" (
  "id" UUID NOT NULL PRIMARY KEY,
  "version" INTEGER NOT NULL UNIQUE CHECK ("version" > 0),
  "amount" BIGINT NOT NULL CHECK ("amount" >= 0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER "VisualFreePriceVersion_immutable" BEFORE UPDATE OR DELETE ON "VisualFreePriceVersion"
FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
