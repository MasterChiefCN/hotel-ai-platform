CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "content" VARCHAR(5000) NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "startsAt" TIMESTAMPTZ(3),
    "endsAt" TIMESTAMPTZ(3),
    "publishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Announcement_title_nonempty" CHECK (length(btrim("title")) > 0),
    CONSTRAINT "Announcement_content_nonempty" CHECK (length(btrim("content")) > 0),
    CONSTRAINT "Announcement_window_valid" CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt"),
    CONSTRAINT "Announcement_published_at_valid" CHECK ("published" = ("publishedAt" IS NOT NULL))
);

CREATE INDEX "Announcement_published_pinned_publishedAt_idx" ON "Announcement"("published", "pinned", "publishedAt");
CREATE INDEX "Announcement_updatedAt_idx" ON "Announcement"("updatedAt");
