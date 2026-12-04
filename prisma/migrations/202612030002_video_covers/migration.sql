BEGIN;

ALTER TABLE "Material"
    ADD COLUMN "videoCoverNextAt" timestamptz(3),
    ADD COLUMN "videoCoverAttempts" integer NOT NULL DEFAULT 0,
    ADD CONSTRAINT "Material_video_cover_attempts" CHECK ("videoCoverAttempts" BETWEEN 0 AND 3);

CREATE INDEX "Material_state_videoCoverNextAt_idx" ON "Material" (state, "videoCoverNextAt");

COMMIT;
