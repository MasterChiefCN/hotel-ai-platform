ALTER TABLE "VideoToolSettings"
    ADD COLUMN "roomWindowPrompt" TEXT,
    ADD COLUMN "roomNoWindowPrompt" TEXT,
    ADD CONSTRAINT "VideoToolSettings_room_lighting_prompts" CHECK (
        "id" = 'room' OR ("roomWindowPrompt" IS NULL AND "roomNoWindowPrompt" IS NULL)
    );

UPDATE "VideoToolSettings" SET "revision" = "revision" + 1 WHERE "id" = 'room';
