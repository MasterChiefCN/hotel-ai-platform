BEGIN;

ALTER TABLE "AgentMemory"
  ADD COLUMN "encryptedFacts" TEXT,
  ADD COLUMN "profileRevision" INTEGER NOT NULL DEFAULT 0;

-- Existing assistant users retain their shared facts and both revision counters.
-- Copy ciphertext without decrypting it or changing its authenticated purpose.
UPDATE "AgentMemory" m
SET "encryptedFacts" = p."encryptedFacts", "profileRevision" = p.revision
FROM "OperationsProfile" p
WHERE p."userId" = m."userId";

-- The old row cannot distinguish assistant facts from standalone operations facts.
-- Keep that data in the assistant only; standalone operations starts empty.
-- Users who have never saved assistant memory retain their operations profile.
DELETE FROM "OperationsProfile" p
USING "AgentMemory" m
WHERE p."userId" = m."userId" AND m."encryptedFacts" IS NOT NULL;

ALTER TABLE "AgentMemory" ADD CONSTRAINT agent_memory_profile_valid
  CHECK ("profileRevision" >= 0 AND
    (("encryptedFacts" IS NULL AND "profileRevision" = 0) OR
      ("encryptedFacts" IS NOT NULL AND length("encryptedFacts") > 0)));

COMMIT;
