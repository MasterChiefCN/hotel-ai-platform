-- Prisma 无法表达的约束必须随迁移交付，不使用 db push 替代。
ALTER TABLE "User" ADD CONSTRAINT "user_email_normalized" CHECK ("email" = lower(trim("email")));
ALTER TABLE "Provider" ADD CONSTRAINT "provider_timeout_positive" CHECK ("timeoutMs" > 0);
ALTER TABLE "PlanVersion" ADD CONSTRAINT "plan_positive_limits" CHECK ("monthlyCredits" > 0 AND "priceMinor" >= 0 AND "billingMonths" IN (1, 12) AND "concurrency" > 0 AND "version" > 0);
ALTER TABLE "ModelPriceVersion" ADD CONSTRAINT "price_version_positive" CHECK ("version" > 0);
ALTER TABLE "Subscription" ADD CONSTRAINT "subscription_valid_anchor" CHECK ("anchorDay" BETWEEN 1 AND 31 AND "paidThrough" > "startedAt");
CREATE UNIQUE INDEX "one_current_subscription_per_user" ON "Subscription" ("userId") WHERE "status" IN ('ACTIVE', 'PAST_DUE');
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT "period_positive_window" CHECK ("endsAt" > "startsAt");
-- remaining 包含 held；可用量 = remaining - held，且仅有效期内可消费。
ALTER TABLE "CreditGrant" ADD CONSTRAINT "grant_valid_balances" CHECK ("amount" > 0 AND "remaining" >= 0 AND "remaining" <= "amount" AND "held" >= 0 AND "held" <= "remaining" AND "expiresAt" > "validFrom");
ALTER TABLE "CreditReservation" ADD CONSTRAINT "reservation_valid_amount" CHECK ("amount" > 0 AND "settled" >= 0 AND "settled" <= "amount");
ALTER TABLE "ReservationAllocation" ADD CONSTRAINT "allocation_positive_amount" CHECK ("amount" > 0);
ALTER TABLE "UsageRecord" ADD CONSTRAINT "usage_nonnegative" CHECK (
  ("inputTokens" IS NULL OR "inputTokens" >= 0) AND
  ("cachedInputTokens" IS NULL OR "cachedInputTokens" >= 0) AND
  ("outputTokens" IS NULL OR "outputTokens" >= 0) AND
  ("imageCount" IS NULL OR "imageCount" >= 0) AND
  ("costAmount" IS NULL OR "costAmount" >= 0) AND
  ("cachedInputTokens" IS NULL OR ("inputTokens" IS NOT NULL AND "cachedInputTokens" <= "inputTokens")) AND
  (("costAmount" IS NULL AND "costCurrency" IS NULL) OR ("costAmount" IS NOT NULL AND "costCurrency" IS NOT NULL))
);
ALTER TABLE "Asset" ADD CONSTRAINT "asset_size_nonnegative" CHECK ("sizeBytes" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "order_amount_nonnegative" CHECK ("amountMinor" >= 0);
ALTER TABLE "AiAttempt" ADD CONSTRAINT "attempt_valid_sequence" CHECK ("sequence" > 0 AND ("latencyMs" IS NULL OR "latencyMs" >= 0));

-- 每条流水记录 remaining / held 的变化；改账必须新增补偿分录。
ALTER TABLE "CreditLedger" ADD CONSTRAINT "ledger_kind_deltas" CHECK (
  ("kind" = 'GRANT' AND "deltaRemaining" > 0 AND "deltaHeld" = 0) OR
  ("kind" = 'HOLD' AND "deltaRemaining" = 0 AND "deltaHeld" > 0) OR
  ("kind" = 'SETTLE' AND "deltaRemaining" < 0 AND "deltaHeld" = "deltaRemaining") OR
  ("kind" = 'RELEASE' AND "deltaRemaining" = 0 AND "deltaHeld" < 0) OR
  ("kind" = 'EXPIRE' AND "deltaRemaining" < 0 AND "deltaHeld" = 0) OR
  ("kind" = 'ADJUST' AND "deltaRemaining" <> 0 AND "deltaHeld" = 0)
);
CREATE FUNCTION reject_immutable_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable record: %', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER "credit_ledger_append_only" BEFORE UPDATE OR DELETE ON "CreditLedger" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER "audit_log_append_only" BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER "plan_version_immutable" BEFORE UPDATE OR DELETE ON "PlanVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER "model_price_version_immutable" BEFORE UPDATE OR DELETE ON "ModelPriceVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

ALTER TABLE "User" ADD CONSTRAINT "User_username_normalized" CHECK (username ~ '^[a-z][a-z0-9_]{2,31}$');
ALTER TABLE "User" ADD CONSTRAINT "User_platform_role" CHECK ("platformRole" IN ('USER', 'ADMIN'));
ALTER TABLE "EmailVerification" ADD CONSTRAINT "Verification_fields" CHECK (attempts BETWEEN 0 AND 5 AND purpose IN ('REGISTER', 'LOGIN', 'BIND') AND "expiresAt" > "sentAt" AND email = lower(trim(email)) AND "policyVersion" > 0);
ALTER TABLE "SmtpSettings" ADD CONSTRAINT "Smtp_fields" CHECK (id = 'default' AND port BETWEEN 1 AND 65535 AND security IN ('TLS', 'STARTTLS', 'NONE') AND "encryptionKeyVersion" = 1);
ALTER TABLE "PlatformSettings" ADD CONSTRAINT "Platform_singleton" CHECK (id = 'default' AND "authPolicyVersion" > 0);
ALTER TABLE "Session" ADD CONSTRAINT "Session_policy" CHECK ("authPolicyVersion" > 0);
ALTER TABLE "AuthRateLimit" ADD CONSTRAINT "Rate_count" CHECK (count > 0);
INSERT INTO "PlatformSettings" (id) VALUES ('default');
ALTER TABLE "Provider" ADD CONSTRAINT "Provider_version_positive" CHECK ("configurationVersion" > 0);
ALTER TABLE "Provider" ADD CONSTRAINT "Provider_timeout_range" CHECK ("timeoutMs" BETWEEN 1000 AND 180000);
ALTER TABLE "Provider" ADD CONSTRAINT "Provider_archived_disabled" CHECK ("archivedAt" IS NULL OR NOT enabled);
ALTER TABLE "ProviderModel" ADD CONSTRAINT "ProviderModel_source_valid" CHECK (source IN ('manual', 'sync'));
ALTER TABLE "ProviderModel" ADD CONSTRAINT "ProviderModel_unavailable_disabled" CHECK (available OR NOT enabled);
