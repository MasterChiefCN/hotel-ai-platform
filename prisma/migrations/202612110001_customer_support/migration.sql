CREATE TABLE "CustomerSupportSettings" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'default',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "qrPng" BYTEA,
    "guideRevision" INTEGER NOT NULL DEFAULT 0,
    "guideUrl" VARCHAR(2048) NOT NULL DEFAULT '',
    "guideEnabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CustomerSupportSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerSupportSettings_singleton" CHECK ("id" = 'default'),
    CONSTRAINT "CustomerSupportSettings_image" CHECK (
        ("revision" = 0 AND "qrPng" IS NULL AND "description" = '')
        OR ("revision" > 0 AND "qrPng" IS NOT NULL AND octet_length("qrPng") BETWEEN 1 AND 1048576)
    )
);

INSERT INTO "CustomerSupportSettings" DEFAULT VALUES;
