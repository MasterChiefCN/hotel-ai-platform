-- 全新开发环境采用固定 720 小时；保留已发布迁移、账本和订单快照。
ALTER TABLE "PlanVersion" DROP CONSTRAINT plan_positive_limits;
ALTER TABLE "PlanVersion" RENAME COLUMN "monthlyCredits" TO "periodCredits";
ALTER TABLE "PlanVersion" DROP COLUMN "billingMonths";
ALTER TABLE "PlanVersion" ADD COLUMN "billingDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "PlanVersion" ADD CONSTRAINT plan_positive_limits CHECK (
  "periodCredits">0 AND "priceMinor">=0 AND "billingDays"=30 AND currency='CNY' AND concurrency>0 AND version>0
);
ALTER TABLE "Subscription" DROP CONSTRAINT subscription_valid_anchor;
ALTER TABLE "Subscription" DROP COLUMN "anchorDay", DROP COLUMN "anchorTimezone";
ALTER TABLE "Subscription" ADD CONSTRAINT subscription_positive_window CHECK ("paidThrough">"startedAt");
ALTER TABLE "SubscriptionPeriod" DROP CONSTRAINT period_calendar_month;
ALTER TABLE "SubscriptionPeriod" ADD COLUMN "terminatedAt" TIMESTAMPTZ(3);
DROP INDEX one_live_subscription_period;
CREATE UNIQUE INDEX one_live_subscription_period ON "SubscriptionPeriod" ("subscriptionId","startsAt") WHERE "voidedAt" IS NULL AND "terminatedAt" IS NULL;
ALTER TABLE "SubscriptionPeriod" ADD CONSTRAINT period_fixed_duration CHECK (
  "endsAt"="startsAt"+interval '720 hours' AND
  ("terminatedAt" IS NULL OR ("terminatedAt">="startsAt" AND "terminatedAt"<"endsAt"))
);
ALTER TABLE "CreditAccount" ADD COLUMN "creditEpoch" INTEGER NOT NULL DEFAULT 0 CHECK ("creditEpoch">=0);
ALTER TABLE "CreditGrant" ADD COLUMN "creditEpoch" INTEGER NOT NULL DEFAULT 0 CHECK ("creditEpoch">=0), ADD COLUMN "revokedAt" TIMESTAMPTZ(3);
ALTER TABLE "AiRequest" ADD COLUMN "creditEpoch" INTEGER NOT NULL DEFAULT 0 CHECK ("creditEpoch">=0);
ALTER TABLE "SearchRequest" ADD COLUMN "creditEpoch" INTEGER NOT NULL DEFAULT 0 CHECK ("creditEpoch">=0);
ALTER TABLE "Order" ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'START', ADD COLUMN "basePeriodId" UUID;
ALTER TABLE "Order" ADD CONSTRAINT order_purchase_kind CHECK (
  (kind='START' AND "basePeriodId" IS NULL) OR (kind IN ('RENEW','UPGRADE') AND "basePeriodId" IS NOT NULL)
);
ALTER TABLE "Order" ADD CONSTRAINT order_base_period_user FOREIGN KEY ("basePeriodId","userId") REFERENCES "SubscriptionPeriod" (id,"userId") ON DELETE RESTRICT;
DROP INDEX one_pending_order_per_user_cycle;
CREATE UNIQUE INDEX one_pending_order_per_user ON "Order" ("userId") WHERE status='PENDING';

CREATE OR REPLACE FUNCTION protect_order_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."userId",NEW."planVersionId",NEW."orderNo",NEW."amountMinor",NEW.currency,NEW."idempotencyKey",NEW."startsAt",NEW."endsAt",NEW."expiresAt",NEW."createdAt",NEW.kind,NEW."basePeriodId")
    IS DISTINCT FROM (OLD."userId",OLD."planVersionId",OLD."orderNo",OLD."amountMinor",OLD.currency,OLD."idempotencyKey",OLD."startsAt",OLD."endsAt",OLD."expiresAt",OLD."createdAt",OLD.kind,OLD."basePeriodId") OR
    (OLD.status IN ('PAID','REFUNDED') AND (NEW."paidAt",NEW."periodId",NEW."subscriptionId") IS DISTINCT FROM (OLD."paidAt",OLD."periodId",OLD."subscriptionId")) THEN
    RAISE EXCEPTION 'immutable order snapshot';
  END IF;
  RETURN NEW;
END;
$$;

-- 同用户周期串行校验；提前终止后的区间不占用新套餐的时间。
CREATE FUNCTION protect_subscription_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "CreditAccount" WHERE "userId"=NEW."userId" FOR UPDATE;
  IF TG_OP='UPDATE' AND (
    (NEW.id,NEW."userId",NEW."subscriptionId",NEW."planVersionId") IS DISTINCT FROM (OLD.id,OLD."userId",OLD."subscriptionId",OLD."planVersionId") OR
    (OLD."voidedAt" IS NOT NULL AND NEW IS DISTINCT FROM OLD) OR
    (OLD."terminatedAt" IS NOT NULL AND NEW IS DISTINCT FROM OLD)
  ) THEN RAISE EXCEPTION 'immutable subscription period'; END IF;
  IF NEW."voidedAt" IS NULL AND EXISTS (
    SELECT 1 FROM "SubscriptionPeriod" p WHERE p."userId"=NEW."userId" AND p.id<>NEW.id AND p."voidedAt" IS NULL
    AND tstzrange(p."startsAt",COALESCE(p."terminatedAt",p."endsAt"),'[)') &&
        tstzrange(NEW."startsAt",COALESCE(NEW."terminatedAt",NEW."endsAt"),'[)')
  ) THEN RAISE EXCEPTION 'overlapping subscription periods'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER subscription_schedule BEFORE INSERT OR UPDATE ON "SubscriptionPeriod" FOR EACH ROW EXECUTE FUNCTION protect_subscription_schedule();

CREATE FUNCTION protect_credit_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."creditEpoch"<>OLD."creditEpoch" THEN RAISE EXCEPTION 'immutable request credit epoch'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_request_credit_epoch BEFORE UPDATE ON "AiRequest" FOR EACH ROW EXECUTE FUNCTION protect_credit_epoch();
CREATE TRIGGER search_request_credit_epoch BEFORE UPDATE ON "SearchRequest" FOR EACH ROW EXECUTE FUNCTION protect_credit_epoch();

-- 排期与批次可在同一短事务内顺延，提交时必须一致。
CREATE FUNCTION check_subscription_grant() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_period UUID;
BEGIN
  IF TG_TABLE_NAME='CreditGrant' THEN target_period:=NEW."periodId"; ELSE target_period:=NEW.id; END IF;
  IF EXISTS (
    SELECT 1 FROM "CreditGrant" g JOIN "SubscriptionPeriod" p ON p.id=g."periodId"
    JOIN "PlanVersion" v ON v.id=p."planVersionId"
    WHERE p.id=target_period AND p."voidedAt" IS NULL AND (g."validFrom"<>p."startsAt" OR g."expiresAt"<>p."endsAt" OR g.amount<>v."periodCredits"
      OR g."revokedAt" IS DISTINCT FROM p."terminatedAt")
  ) THEN RAISE EXCEPTION 'subscription grant schedule mismatch'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER subscription_grant_period AFTER INSERT OR UPDATE ON "SubscriptionPeriod" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_subscription_grant();
CREATE CONSTRAINT TRIGGER subscription_grant_credit AFTER INSERT OR UPDATE ON "CreditGrant" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_subscription_grant();
