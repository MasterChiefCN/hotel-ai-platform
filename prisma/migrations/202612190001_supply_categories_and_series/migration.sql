ALTER TABLE "HotelSupplyProduct"
    ADD COLUMN "category" VARCHAR(32),
    ADD COLUMN "series" VARCHAR(120) NOT NULL DEFAULT '',
    DROP CONSTRAINT "HotelSupplyProduct_values_check",
    ADD CONSTRAINT "HotelSupplyProduct_values_check" CHECK (
        "position" >= 0 AND "minimum" > 0 AND "supplyPrice" >= 0 AND "retailPrice" >= 0
    ),
    ADD CONSTRAINT "HotelSupplyProduct_category_check" CHECK ("category" IN (
        'disposables', 'daily-essentials', 'food-drink', 'bedding', 'towels-mats',
        'decorative-linens', 'mattresses', 'uniforms', 'appliances', 'cleaning',
        'public-facilities', 'renovation', 'hardware-sanitary', 'kitchen-dining',
        'photo-video', 'new-media', 'graphic-design'
    ));

CREATE INDEX "HotelSupplyProduct_supplierId_category_position_idx"
    ON "HotelSupplyProduct"("supplierId", "category", "position");

CREATE TABLE "HotelSupplyCategoryListing" (
    "category" VARCHAR(32) PRIMARY KEY,
    "supplierId" UUID NOT NULL REFERENCES "HotelSupplier"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "HotelSupplyCategoryListing_supplierId_idx" ON "HotelSupplyCategoryListing"("supplierId");

CREATE TABLE "HotelSupplyCategoryCover" (
    "id" UUID PRIMARY KEY,
    "category" VARCHAR(32) NOT NULL,
    "supplierId" UUID NOT NULL REFERENCES "HotelSupplier"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "webp" BYTEA NOT NULL,
    CONSTRAINT "HotelSupplyCategoryCover_supplierId_category_key" UNIQUE ("supplierId", "category"),
    CONSTRAINT "HotelSupplyCategoryCover_size_check" CHECK (octet_length("webp") BETWEEN 1 AND 1048576)
);

-- 只有所有旧标签均指向同一新类目，才可无歧义地沿用公司级分类。
WITH aliases("name", "category") AS (
    VALUES
        ('一次性耗品', 'disposables'), ('客房一次性用品', 'disposables'), ('纸品', 'disposables'),
        ('日用品', 'daily-essentials'), ('客房洗护', 'daily-essentials'),
        ('食品饮料', 'food-drink'), ('饮品与茶包', 'food-drink'),
        ('床上用品', 'bedding'), ('巾垫类', 'towels-mats'), ('装饰布草', 'decorative-linens'),
        ('床垫', 'mattresses'), ('服装制服', 'uniforms'), ('电器设备', 'appliances'),
        ('保洁用品', 'cleaning'), ('清洁消毒用品', 'cleaning'), ('清洁袋与包装耗材', 'cleaning'),
        ('公区设施', 'public-facilities'), ('装修装饰', 'renovation'),
        ('五金卫浴', 'hardware-sanitary'), ('餐厨用品', 'kitchen-dining'),
        ('餐饮一次性用品', 'kitchen-dining'), ('影像拍摄', 'photo-video'),
        ('新媒体营销', 'new-media'), ('图文设计', 'graphic-design')
), resolved AS (
    SELECT supplier."id", supplier."published", min(aliases."category") AS "category"
    FROM "HotelSupplier" AS supplier
    CROSS JOIN LATERAL unnest(supplier."categories") AS tag("name")
    LEFT JOIN aliases ON aliases."name" = tag."name"
    GROUP BY supplier."id"
    HAVING count(DISTINCT aliases."category") = 1 AND bool_and(aliases."category" IS NOT NULL)
), eligible AS (
    SELECT resolved.*, count(*) FILTER (WHERE "published") OVER (PARTITION BY "category") AS owners
    FROM resolved
    WHERE EXISTS (SELECT 1 FROM "HotelSupplyProduct" WHERE "supplierId" = resolved."id")
)
UPDATE "HotelSupplyProduct" AS product SET "category" = eligible."category"
FROM eligible
WHERE product."supplierId" = eligible."id" AND (NOT eligible."published" OR eligible.owners = 1);

INSERT INTO "HotelSupplyCategoryListing" ("category", "supplierId")
SELECT DISTINCT product."category", product."supplierId"
FROM "HotelSupplyProduct" AS product
JOIN "HotelSupplier" AS supplier ON supplier."id" = product."supplierId"
WHERE product."category" IS NOT NULL AND supplier."published";
