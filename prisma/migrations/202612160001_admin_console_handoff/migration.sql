ALTER TABLE "Session"
  ADD COLUMN "adminHandoffHash" CHAR(64),
  ADD COLUMN "adminHandoffExpiresAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "Session_adminHandoff_pair_check"
    CHECK (("adminHandoffHash" IS NULL) = ("adminHandoffExpiresAt" IS NULL));

CREATE UNIQUE INDEX "Session_adminHandoffHash_key" ON "Session"("adminHandoffHash");
