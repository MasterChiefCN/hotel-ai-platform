-- 旧冻结及其流水保留；新生成只在取得实际用量后写一次结算凭据。
ALTER TABLE "CreditReservation" ADD COLUMN "billingMode" VARCHAR(20) NOT NULL DEFAULT 'RESERVED';
ALTER TABLE "CreditReservation" DROP CONSTRAINT "reservation_valid_amount";
ALTER TABLE "CreditReservation" ADD CONSTRAINT "reservation_valid_amount" CHECK (
  ("billingMode" = 'RESERVED' AND "amount" > 0 AND "settled" >= 0 AND "settled" <= "amount") OR
  ("billingMode" = 'POSTPAID' AND "status" = 'SETTLED' AND "amount" >= 0 AND "settled" = "amount" AND "resolvedAt" IS NOT NULL)
);
ALTER TABLE "CreditLedger" DROP CONSTRAINT "ledger_kind_deltas";
ALTER TABLE "CreditLedger" ADD CONSTRAINT "ledger_kind_deltas" CHECK (
  ("kind" = 'GRANT' AND "deltaRemaining" > 0 AND "deltaHeld" = 0) OR
  ("kind" = 'HOLD' AND "deltaRemaining" = 0 AND "deltaHeld" > 0) OR
  ("kind" = 'SETTLE' AND "deltaRemaining" < 0 AND "deltaHeld" IN (0, "deltaRemaining")) OR
  ("kind" = 'RELEASE' AND "deltaRemaining" = 0 AND "deltaHeld" < 0) OR
  ("kind" = 'EXPIRE' AND "deltaRemaining" < 0 AND "deltaHeld" = 0) OR
  ("kind" = 'ADJUST' AND "deltaRemaining" <> 0 AND "deltaHeld" = 0)
);
UPDATE "ProviderModel" SET "defaultImageSize" = 'auto';
ALTER TABLE "ProviderModel" ADD CONSTRAINT "ProviderModel_auto_default" CHECK ("defaultImageSize" = 'auto');
