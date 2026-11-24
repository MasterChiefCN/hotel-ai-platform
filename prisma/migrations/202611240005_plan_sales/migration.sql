ALTER TABLE "PlanVersion"
  ADD COLUMN "salePriceMinor" BIGINT,
  ADD COLUMN "saleStartsAt" TIMESTAMPTZ(3),
  ADD COLUMN "saleEndsAt" TIMESTAMPTZ(3),
  ADD COLUMN "showCompareAtPrice" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT plan_sale_window CHECK (
    ("salePriceMinor" IS NULL AND "saleStartsAt" IS NULL AND "saleEndsAt" IS NULL
      AND NOT "showCompareAtPrice")
    OR
    ("salePriceMinor" IS NOT NULL AND "saleStartsAt" IS NOT NULL AND "saleEndsAt" IS NOT NULL
      AND "salePriceMinor" > 0 AND "salePriceMinor" < "priceMinor"
      AND isfinite("saleStartsAt") AND isfinite("saleEndsAt") AND "saleStartsAt" < "saleEndsAt")
  );

CREATE FUNCTION validate_plan_sale_order() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  expected_price BIGINT;
BEGIN
  SELECT CASE
    WHEN NEW."createdAt" >= "saleStartsAt" AND NEW."createdAt" < "saleEndsAt"
      THEN "salePriceMinor"
    ELSE "priceMinor"
  END INTO expected_price
  FROM "PlanVersion"
  WHERE id = NEW."planVersionId" AND "salePriceMinor" IS NOT NULL;
  IF NEW."amountMinor" <> expected_price THEN
    RAISE EXCEPTION 'Order amount must use the price effective at creation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER order_plan_sale_amount BEFORE INSERT ON "Order"
  FOR EACH ROW EXECUTE FUNCTION validate_plan_sale_order();
