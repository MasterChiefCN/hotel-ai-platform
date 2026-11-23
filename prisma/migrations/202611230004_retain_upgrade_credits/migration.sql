-- A superseded period can retain its grant until the original end time.
-- Historically revoked grants remain revoked.
CREATE OR REPLACE FUNCTION check_subscription_grant() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE target_period UUID;
BEGIN
  IF TG_TABLE_NAME = 'CreditGrant' THEN
    target_period := NEW."periodId";
  ELSE
    target_period := NEW.id;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "CreditGrant" g
    JOIN "SubscriptionPeriod" p ON p.id = g."periodId"
    JOIN "PlanVersion" v ON v.id = p."planVersionId"
    WHERE p.id = target_period AND p."voidedAt" IS NULL
      AND (
        g."validFrom" <> p."startsAt"
        OR g."expiresAt" <> p."endsAt"
        OR g.amount <> v."periodCredits"
        OR (g."revokedAt" IS NOT NULL AND g."revokedAt" IS DISTINCT FROM p."terminatedAt")
      )
  ) THEN
    RAISE EXCEPTION 'subscription grant schedule mismatch';
  END IF;
  RETURN NULL;
END;
$$;
