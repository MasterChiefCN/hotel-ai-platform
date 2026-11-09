ALTER TABLE "Announcement"
  ADD COLUMN "channel" VARCHAR(20) NOT NULL DEFAULT 'SYSTEM',
  ADD COLUMN "platform" VARCHAR(20),
  ADD COLUMN "sourceName" VARCHAR(100),
  ADD COLUMN "sourceUrl" VARCHAR(2048),
  ADD CONSTRAINT "Announcement_channel_valid" CHECK ("channel" IN ('SYSTEM', 'OTA')),
  ADD CONSTRAINT "Announcement_channel_metadata_valid" CHECK (
    ("channel" = 'SYSTEM' AND "platform" IS NULL AND "sourceName" IS NULL AND "sourceUrl" IS NULL)
    OR ("channel" = 'OTA' AND "platform" IS NOT NULL AND "platform" IN ('all', 'ctrip', 'meituan', 'feizhu', 'douyin'))
  ),
  ADD CONSTRAINT "Announcement_source_name_valid" CHECK ("sourceName" IS NULL OR length(btrim("sourceName")) > 0),
  ADD CONSTRAINT "Announcement_source_url_valid" CHECK ("sourceUrl" IS NULL OR "sourceUrl" ~ '^https?://[^/[:space:]]+[^[:space:]]*$');

DROP INDEX "Announcement_published_pinned_publishedAt_idx";
DROP INDEX "Announcement_updatedAt_idx";
CREATE INDEX "Announcement_channel_published_pinned_publishedAt_idx" ON "Announcement"("channel", "published", "pinned", "publishedAt");
CREATE INDEX "Announcement_channel_updatedAt_idx" ON "Announcement"("channel", "updatedAt");
