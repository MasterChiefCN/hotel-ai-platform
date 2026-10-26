ALTER TABLE "ProviderModel" DROP CONSTRAINT "ProviderModel_reference_input";
ALTER TABLE "ProviderModel" DROP COLUMN "imageTokenBudget",
  ALTER COLUMN "maxReferenceImages" SET DEFAULT 9,
  ADD COLUMN "imageSizes" TEXT[] NOT NULL DEFAULT ARRAY['1024x1024','1824x1024','1024x1824','1360x1024','1024x1360','1536x1024','1024x1536','1024x1280','1280x1024','2048x878'],
  ADD COLUMN "defaultImageSize" VARCHAR(20) NOT NULL DEFAULT 'auto';
-- 旧上限值扩展到 9；管理员此前设为 1–3 的更小限制继续保留。
UPDATE "ProviderModel" SET "maxReferenceImages" = 9 WHERE "maxReferenceImages" = 4;
ALTER TABLE "ProviderModel" ADD CONSTRAINT "ProviderModel_reference_input" CHECK (
  "imageInput" IN ('none','auto','base64','multipart') AND "maxReferenceImages" BETWEEN 1 AND 9
  AND ("imageInput" = 'none' OR protocol IN ('chat_completions','images_generations'))
  AND ("imageInput" <> 'multipart' OR protocol = 'images_generations')
);
CREATE FUNCTION valid_model_image_sizes(sizes TEXT[], default_size TEXT) RETURNS BOOLEAN
LANGUAGE SQL IMMUTABLE AS $$
  SELECT cardinality(sizes) BETWEEN 1 AND 10
    AND sizes <@ ARRAY['1024x1024','1824x1024','1024x1824','1360x1024','1024x1360','1536x1024','1024x1536','1024x1280','1280x1024','2048x878']::TEXT[]
    AND array_position(sizes, NULL) IS NULL
    AND cardinality(sizes) = (SELECT count(DISTINCT value) FROM unnest(sizes) AS value)
    AND (default_size = 'auto' OR default_size = ANY(sizes));
$$;
ALTER TABLE "ProviderModel" ADD CONSTRAINT "ProviderModel_image_sizes"
  CHECK (valid_model_image_sizes("imageSizes", "defaultImageSize"));
ALTER TABLE "RequestReference" DROP CONSTRAINT "RequestReference_position_check",
  ADD CONSTRAINT "RequestReference_position_check" CHECK (position BETWEEN 0 AND 8);
