ALTER TABLE "EmailVerification"
  DROP CONSTRAINT "Verification_fields",
  ADD CONSTRAINT "Verification_fields" CHECK (
  attempts BETWEEN 0 AND 5
  AND purpose IN ('REGISTER', 'LOGIN', 'BIND', 'RESET_PASSWORD')
  AND "expiresAt" > "sentAt" AND email = lower(trim(email)) AND "policyVersion" > 0
  AND (purpose <> 'RESET_PASSWORD' OR ("userId" IS NOT NULL AND "credentialHash" IS NOT NULL))
);

ALTER TABLE "OutboxEvent"
  ADD COLUMN "leaseExpiresAt" TIMESTAMPTZ(3),
  ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "lastError" VARCHAR(60),
  ADD CONSTRAINT "Outbox_attempts" CHECK (attempts >= 0);
