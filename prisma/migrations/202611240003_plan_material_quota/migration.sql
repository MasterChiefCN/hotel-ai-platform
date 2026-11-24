ALTER TABLE "PlanVersion" ADD COLUMN "materialQuotaBytes" BIGINT;
ALTER TABLE "PlanVersion" ADD CONSTRAINT plan_material_quota_gib
  CHECK ("materialQuotaBytes" BETWEEN 1073741824 AND 1099511627776
    AND "materialQuotaBytes" % 1073741824 = 0);
