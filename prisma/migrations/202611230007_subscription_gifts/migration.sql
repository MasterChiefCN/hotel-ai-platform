CREATE TABLE "SubscriptionGift" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "periodId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "revokedById" UUID,
  "idempotencyKey" VARCHAR(100) NOT NULL,
  "reason" VARCHAR(300) NOT NULL,
  "revokeReason" VARCHAR(300),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMPTZ(3),
  CONSTRAINT "SubscriptionGift_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionGift_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SubscriptionGift_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SubscriptionGift_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SubscriptionGift_periodId_userId_fkey" FOREIGN KEY ("periodId", "userId") REFERENCES "SubscriptionPeriod"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT subscription_gift_reason CHECK (length(btrim("reason")) >= 2),
  CONSTRAINT subscription_gift_revocation CHECK (
    ("revokedAt" IS NULL AND "revokedById" IS NULL AND "revokeReason" IS NULL) OR
    ("revokedAt" IS NOT NULL AND "revokedAt" >= "createdAt" AND "revokedById" IS NOT NULL AND
      "revokeReason" IS NOT NULL AND length(btrim("revokeReason")) >= 2)
  )
);

CREATE UNIQUE INDEX "SubscriptionGift_periodId_userId_key" ON "SubscriptionGift"("periodId", "userId");
CREATE UNIQUE INDEX "SubscriptionGift_userId_idempotencyKey_key" ON "SubscriptionGift"("userId", "idempotencyKey");
CREATE INDEX "SubscriptionGift_createdAt_id_idx" ON "SubscriptionGift"("createdAt", "id");
CREATE INDEX "SubscriptionGift_userId_createdAt_id_idx" ON "SubscriptionGift"("userId", "createdAt", "id");

CREATE FUNCTION protect_subscription_gift() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'subscription gift history cannot be deleted';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['revokedAt', 'revokedById', 'revokeReason']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['revokedAt', 'revokedById', 'revokeReason']) OR
     (OLD."revokedAt" IS NOT NULL AND NEW IS DISTINCT FROM OLD) THEN
    RAISE EXCEPTION 'immutable subscription gift';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER subscription_gift_immutable BEFORE UPDATE OR DELETE ON "SubscriptionGift"
  FOR EACH ROW EXECUTE FUNCTION protect_subscription_gift();
