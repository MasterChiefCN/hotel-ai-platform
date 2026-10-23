-- AlterTable
ALTER TABLE "SubscriptionPeriod" ADD COLUMN "planVersionId" UUID NOT NULL,
ADD COLUMN "voidedAt" TIMESTAMPTZ(3);
DROP INDEX "SubscriptionPeriod_subscriptionId_startsAt_key";
CREATE INDEX "SubscriptionPeriod_subscriptionId_startsAt_idx" ON "SubscriptionPeriod" ("subscriptionId", "startsAt");
CREATE UNIQUE INDEX "one_live_subscription_period" ON "SubscriptionPeriod" ("subscriptionId", "startsAt") WHERE "voidedAt" IS NULL;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "endsAt" TIMESTAMPTZ(3) NOT NULL,
ADD COLUMN     "expiresAt" TIMESTAMPTZ(3) NOT NULL,
ADD COLUMN     "idempotencyKey" VARCHAR(100) NOT NULL,
ADD COLUMN     "paidAt" TIMESTAMPTZ(3),
ADD COLUMN     "paymentProvider" VARCHAR(40),
ADD COLUMN     "periodId" UUID,
ADD COLUMN     "refundedAt" TIMESTAMPTZ(3),
ADD COLUMN     "startsAt" TIMESTAMPTZ(3) NOT NULL,
ADD COLUMN     "subscriptionId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "Order_periodId_key" ON "Order"("periodId");

-- CreateIndex
CREATE INDEX "Order_status_expiresAt_idx" ON "Order"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_userId_idempotencyKey_key" ON "Order"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Order_periodId_userId_key" ON "Order"("periodId", "userId");

-- AddForeignKey
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT "SubscriptionPeriod_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_subscriptionId_userId_fkey" FOREIGN KEY ("subscriptionId", "userId") REFERENCES "Subscription"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_periodId_userId_fkey" FOREIGN KEY ("periodId", "userId") REFERENCES "SubscriptionPeriod"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 本期仅 CNY 按自然月订阅；历史套餐版本、支付事件和账本继续只追加。
ALTER TABLE "PlanVersion" DROP CONSTRAINT "plan_positive_limits";
ALTER TABLE "PlanVersion" ADD CONSTRAINT "plan_positive_limits" CHECK (
  "monthlyCredits" > 0 AND "priceMinor" >= 0 AND "billingMonths" = 1 AND currency = 'CNY'
  AND concurrency > 0 AND version > 0
);
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT "period_calendar_month" CHECK (
  "endsAt" = (date_trunc('month', "startsAt" AT TIME ZONE 'Asia/Shanghai') + interval '1 month') AT TIME ZONE 'Asia/Shanghai'
);
ALTER TABLE "Order" ADD CONSTRAINT "order_monthly_fields" CHECK (
  "endsAt" > "startsAt" AND "expiresAt" > "createdAt" AND "expiresAt" <= "endsAt"
  AND "amountMinor" > 0 AND currency = 'CNY'
  AND status IN ('PENDING', 'PAID', 'CANCELED', 'EXPIRED', 'REFUNDED')
  AND ((status IN ('PAID', 'REFUNDED') AND "paidAt" IS NOT NULL AND "periodId" IS NOT NULL AND "subscriptionId" IS NOT NULL AND "paymentProvider" = 'MANUAL')
    OR (status IN ('PENDING', 'CANCELED', 'EXPIRED') AND "paidAt" IS NULL AND "periodId" IS NULL AND "paymentProvider" IS NULL))
  AND ((status = 'REFUNDED' AND "refundedAt" IS NOT NULL) OR (status <> 'REFUNDED' AND "refundedAt" IS NULL))
);
CREATE UNIQUE INDEX "one_pending_order_per_user_cycle" ON "Order" ("userId", "endsAt") WHERE status = 'PENDING';
CREATE TRIGGER "payment_event_append_only" BEFORE UPDATE OR DELETE ON "PaymentEvent" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION protect_order_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."userId", NEW."planVersionId", NEW."orderNo", NEW."amountMinor", NEW.currency, NEW."idempotencyKey", NEW."startsAt", NEW."endsAt", NEW."expiresAt", NEW."createdAt")
    IS DISTINCT FROM (OLD."userId", OLD."planVersionId", OLD."orderNo", OLD."amountMinor", OLD.currency, OLD."idempotencyKey", OLD."startsAt", OLD."endsAt", OLD."expiresAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'immutable order snapshot';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "order_snapshot_immutable" BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION protect_order_snapshot();
