ALTER TABLE "VideoToolSettings"
    ADD COLUMN "legacyPromptTemplate" TEXT,
    ADD COLUMN "promptOptions" JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD CONSTRAINT "VideoToolSettings_prompt_options" CHECK (
        CASE WHEN jsonb_typeof("promptOptions") = 'array'
            THEN jsonb_array_length("promptOptions") <= 20
            ELSE FALSE
        END
    );

UPDATE "VideoToolSettings"
SET "legacyPromptTemplate" = "promptTemplate",
    "promptTemplate" = NULL,
    "promptOptions" = jsonb_build_array(
        jsonb_build_object(
            'id', '00000000-0000-4000-8000-000000000001',
            'label', '有窗－扫光版',
            'prompt', COALESCE("roomWindowPrompt", '保留原窗景，使用自然扫光。')
        ),
        jsonb_build_object(
            'id', '00000000-0000-4000-8000-000000000002',
            'label', '无窗－不扫光版',
            'prompt', COALESCE("roomNoWindowPrompt", '保持现有灯光，避免扫光，保留无窗格局。')
        )
    ),
    "revision" = "revision" + 1
WHERE "id" = 'room';

ALTER TABLE "VideoToolSettings"
    DROP CONSTRAINT "VideoToolSettings_room_lighting_prompts",
    DROP COLUMN "roomWindowPrompt",
    DROP COLUMN "roomNoWindowPrompt";
