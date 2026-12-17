CREATE TABLE "HotelSupplier" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "contactName" VARCHAR(60) NOT NULL,
    "contactPhone" VARCHAR(40) NOT NULL,
    "categories" TEXT[] NOT NULL,
    "terms" TEXT[] NOT NULL,
    "partners" VARCHAR(1000) NOT NULL DEFAULT '',
    "notes" VARCHAR(2000) NOT NULL DEFAULT '',
    "published" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HotelSupplier_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HotelSupplier_revision_check" CHECK ("revision" > 0),
    CONSTRAINT "HotelSupplier_categories_check" CHECK (cardinality("categories") BETWEEN 1 AND 20),
    CONSTRAINT "HotelSupplier_terms_check" CHECK (cardinality("terms") <= 20)
);

CREATE TABLE "HotelSupplyProduct" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "spec" VARCHAR(160) NOT NULL,
    "supplyPrice" DECIMAL(12,2) NOT NULL,
    "supplyUnit" VARCHAR(24) NOT NULL,
    "retailPrice" DECIMAL(12,2) NOT NULL,
    "retailUnit" VARCHAR(24) NOT NULL,
    "minimum" DECIMAL(12,3) NOT NULL,
    "minimumUnit" VARCHAR(24) NOT NULL,

    CONSTRAINT "HotelSupplyProduct_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HotelSupplyProduct_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "HotelSupplier"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HotelSupplyProduct_supplierId_position_key" UNIQUE ("supplierId", "position") DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT "HotelSupplyProduct_values_check" CHECK (
        "position" BETWEEN 0 AND 4 AND "minimum" > 0 AND "supplyPrice" >= 0 AND "retailPrice" >= 0
    )
);

CREATE TABLE "HotelSupplyImage" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "webp" BYTEA NOT NULL,

    CONSTRAINT "HotelSupplyImage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HotelSupplyImage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "HotelSupplyProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HotelSupplyImage_productId_position_key" UNIQUE ("productId", "position") DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT "HotelSupplyImage_values_check" CHECK (
        "position" BETWEEN 0 AND 2 AND octet_length("webp") BETWEEN 1 AND 1048576
    )
);

CREATE INDEX "HotelSupplier_published_updatedAt_idx" ON "HotelSupplier"("published", "updatedAt");
