CREATE TABLE "WechatConfiguration" (
  id UUID PRIMARY KEY, "merchantId" VARCHAR(32) NOT NULL, "appId" VARCHAR(32) NOT NULL,
  "merchantSerial" VARCHAR(64) NOT NULL, "verificationId" VARCHAR(100) NOT NULL,
  "notifyUrl" VARCHAR(512) NOT NULL, "encryptedCredentials" TEXT NOT NULL,
  "keyVersion" INTEGER NOT NULL DEFAULT 1, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT wechat_config_fields CHECK ("merchantId" ~ '^[0-9]{8,32}$' AND "appId" ~ '^wx[a-zA-Z0-9]{16}$' AND "keyVersion" > 0)
);
CREATE TRIGGER wechat_config_append_only BEFORE UPDATE OR DELETE ON "WechatConfiguration" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TABLE "WechatSettings" (
  id TEXT PRIMARY KEY DEFAULT 'default', enabled BOOLEAN NOT NULL DEFAULT false, revision INTEGER NOT NULL DEFAULT 1,
  "configurationId" UUID REFERENCES "WechatConfiguration"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "testedAt" TIMESTAMPTZ(3),
  CONSTRAINT wechat_settings_fields CHECK (id = 'default' AND revision > 0 AND (NOT enabled OR ("configurationId" IS NOT NULL AND "testedAt" IS NOT NULL)))
);
INSERT INTO "WechatSettings" (id) VALUES ('default');
CREATE TABLE "WechatPayment" (
  id UUID PRIMARY KEY, "orderId" UUID NOT NULL REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "configurationId" UUID NOT NULL REFERENCES "WechatConfiguration"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "outTradeNo" VARCHAR(32) NOT NULL, description VARCHAR(127) NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'CREATING',
  fulfillment VARCHAR(20) NOT NULL DEFAULT 'PENDING', "encryptedCodeUrl" TEXT,
  "transactionId" VARCHAR(64), "successAt" TIMESTAMPTZ(3), "leaseExpiresAt" TIMESTAMPTZ(3),
  "nextCheckAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lastCheckedAt" TIMESTAMPTZ(3),
  "lastError" VARCHAR(100), "reviewReason" VARCHAR(300), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT wechat_payment_fields CHECK (
    "outTradeNo" ~ '^[a-zA-Z0-9]{32}$'
    AND status IN ('CREATING','NOTPAY','USERPAYING','SUCCESS','CLOSED','REVOKED','PAYERROR','UNKNOWN','REFUND')
    AND fulfillment IN ('PENDING','FULFILLED','REVIEW')
    AND ((status IN ('SUCCESS','REFUND') AND "transactionId" IS NOT NULL AND "successAt" IS NOT NULL) OR status NOT IN ('SUCCESS','REFUND'))
    AND (fulfillment <> 'FULFILLED' OR status IN ('SUCCESS','REFUND'))
  )
);
CREATE UNIQUE INDEX "WechatPayment_orderId_key" ON "WechatPayment" ("orderId");
CREATE UNIQUE INDEX "WechatPayment_outTradeNo_key" ON "WechatPayment" ("outTradeNo");
CREATE UNIQUE INDEX "WechatPayment_transactionId_key" ON "WechatPayment" ("transactionId");
CREATE INDEX "WechatPayment_nextCheckAt_status_idx" ON "WechatPayment" ("nextCheckAt",status);
CREATE FUNCTION protect_wechat_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id,NEW."orderId",NEW."configurationId",NEW."outTradeNo",NEW.description,NEW."createdAt") IS DISTINCT FROM
     (OLD.id,OLD."orderId",OLD."configurationId",OLD."outTradeNo",OLD.description,OLD."createdAt")
     OR (OLD."transactionId" IS NOT NULL AND (NEW."transactionId",NEW."successAt") IS DISTINCT FROM (OLD."transactionId",OLD."successAt"))
     OR (OLD.status IN ('SUCCESS','REFUND') AND NEW.status NOT IN ('SUCCESS','REFUND'))
     OR (OLD.status = 'REFUND' AND NEW.status <> 'REFUND')
     OR (OLD.fulfillment = 'FULFILLED' AND NEW.fulfillment <> 'FULFILLED') THEN
    RAISE EXCEPTION 'immutable wechat payment snapshot or receipt';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER wechat_payment_snapshot BEFORE UPDATE ON "WechatPayment" FOR EACH ROW EXECUTE FUNCTION protect_wechat_payment();
CREATE TRIGGER wechat_payment_no_delete BEFORE DELETE ON "WechatPayment" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TABLE "WechatReconciliation" (
  id UUID PRIMARY KEY, "configurationId" UUID NOT NULL REFERENCES "WechatConfiguration"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "billDate" DATE NOT NULL, "idempotencyKey" VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING', "fileHash" VARCHAR(64), totals JSONB, differences JSONB,
  "errorCode" VARCHAR(100), "createdBy" UUID NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3), "leaseExpiresAt" TIMESTAMPTZ(3),
  CONSTRAINT wechat_reconciliation_fields CHECK (
    status IN ('PENDING','RUNNING','COMPLETED','FAILED','NO_BILL')
    AND ((status IN ('COMPLETED','FAILED','NO_BILL')) = ("completedAt" IS NOT NULL))
    AND ((status = 'RUNNING') = ("leaseExpiresAt" IS NOT NULL))
  )
);
CREATE UNIQUE INDEX "WechatReconciliation_idempotencyKey_key" ON "WechatReconciliation" ("idempotencyKey");
CREATE INDEX "WechatReconciliation_status_createdAt_idx" ON "WechatReconciliation" (status,"createdAt");
CREATE FUNCTION protect_wechat_reconciliation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('COMPLETED','FAILED','NO_BILL') OR
    (NEW.id,NEW."configurationId",NEW."billDate",NEW."idempotencyKey",NEW."createdBy",NEW."createdAt") IS DISTINCT FROM
    (OLD.id,OLD."configurationId",OLD."billDate",OLD."idempotencyKey",OLD."createdBy",OLD."createdAt") THEN
    RAISE EXCEPTION 'immutable wechat reconciliation snapshot';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER wechat_reconciliation_snapshot BEFORE UPDATE ON "WechatReconciliation" FOR EACH ROW EXECUTE FUNCTION protect_wechat_reconciliation();
CREATE TRIGGER wechat_reconciliation_no_delete BEFORE DELETE ON "WechatReconciliation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
ALTER TABLE "Order" DROP CONSTRAINT order_monthly_fields;
ALTER TABLE "Order" ADD CONSTRAINT order_monthly_fields CHECK (
  "endsAt" > "startsAt" AND "expiresAt" > "createdAt" AND "expiresAt" <= "endsAt" AND "amountMinor" > 0 AND currency = 'CNY'
  AND status IN ('PENDING','PAID','CANCELED','EXPIRED','REFUNDED')
  AND ((status IN ('PAID','REFUNDED') AND "paidAt" IS NOT NULL AND "periodId" IS NOT NULL AND "subscriptionId" IS NOT NULL AND "paymentProvider" IN ('MANUAL','WECHAT'))
    OR (status IN ('PENDING','CANCELED','EXPIRED') AND "paidAt" IS NULL AND "periodId" IS NULL AND ("paymentProvider" IS NULL OR "paymentProvider" = 'WECHAT')))
  AND ((status = 'REFUNDED' AND "refundedAt" IS NOT NULL) OR (status <> 'REFUNDED' AND "refundedAt" IS NULL))
);
CREATE FUNCTION protect_order_payment_provider() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."paymentProvider" IS NOT NULL AND NEW."paymentProvider" IS DISTINCT FROM OLD."paymentProvider" THEN
    RAISE EXCEPTION 'immutable payment provider';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER order_payment_provider_immutable BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION protect_order_payment_provider();
