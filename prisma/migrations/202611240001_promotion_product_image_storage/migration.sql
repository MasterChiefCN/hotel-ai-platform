BEGIN;

CREATE TYPE "PromotionProductImageState" AS ENUM ('PENDING', 'READY', 'DELETING');

CREATE TABLE "PromotionProductImage" (
    "id" UUID NOT NULL,
    "storageDriver" VARCHAR(10) NOT NULL,
    "bucket" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "state" "PromotionProductImageState" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromotionProductImage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT promotion_product_image_location CHECK (
      "objectKey" ~ ('^[A-Za-z0-9][A-Za-z0-9_-]{0,79}/promotion-products/' || id::text || '[.]webp$')
      AND sha256 ~ '^[0-9a-f]{64}$'
      AND (
        ("storageDriver" = 'local' AND bucket = 'local' AND region = 'local')
        OR ("storageDriver" = 'cos' AND bucket ~ '^[a-z0-9][a-z0-9-]{0,61}-[0-9]+$'
            AND region ~ '^[a-z]{2}(-[a-z0-9]+)+$')
      )
    )
);

CREATE UNIQUE INDEX "PromotionProductImage_objectKey_key" ON "PromotionProductImage"("objectKey");
CREATE INDEX "PromotionProductImage_state_createdAt_idx" ON "PromotionProductImage"("state", "createdAt");

ALTER TABLE "PromotionProduct"
  ADD COLUMN "imageFileId" UUID,
  ALTER COLUMN image DROP NOT NULL,
  DROP CONSTRAINT promotion_product_valid;

CREATE UNIQUE INDEX "PromotionProduct_imageFileId_key" ON "PromotionProduct"("imageFileId");
ALTER TABLE "PromotionProduct"
  ADD CONSTRAINT "PromotionProduct_imageFileId_fkey" FOREIGN KEY ("imageFileId")
    REFERENCES "PromotionProductImage"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT promotion_product_valid CHECK (
    length(btrim(name)) BETWEEN 1 AND 100 AND "pointCost" > 0 AND "cashMinor" > 0 AND revision > 0
  ),
  ADD CONSTRAINT promotion_product_image_source CHECK (
    (image IS NOT NULL AND "imageFileId" IS NULL AND octet_length(image) BETWEEN 1 AND 262144)
    OR (image IS NULL AND "imageFileId" IS NOT NULL)
  );

COMMIT;
