CREATE TABLE "VideoToolSettings" (
    "id" VARCHAR(16) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "credits5" BIGINT,
    "credits10" BIGINT,
    "credits15" BIGINT,
    "disclaimerEnabled" BOOLEAN NOT NULL DEFAULT false,
    "disclaimerText" VARCHAR(4000) NOT NULL DEFAULT '',
    CONSTRAINT "VideoToolSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VideoToolSettings_valid_tool" CHECK ("id" IN ('prompt', 'room', 'highlights')),
    CONSTRAINT "VideoToolSettings_valid_revision" CHECK ("revision" > 0),
    CONSTRAINT "VideoToolSettings_valid_prices" CHECK (
        ("credits5" IS NULL OR ("id" = 'prompt' AND "credits5" >= 0))
        AND ("credits10" IS NULL OR "credits10" >= 0)
        AND ("credits15" IS NULL OR "credits15" >= 0)
    ),
    CONSTRAINT "VideoToolSettings_disclaimer_text" CHECK (
        NOT "disclaimerEnabled" OR btrim("disclaimerText") <> ''
    )
);

INSERT INTO "VideoToolSettings" ("id") VALUES ('prompt'), ('room'), ('highlights');
