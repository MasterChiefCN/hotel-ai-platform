ALTER TABLE "ProviderModel" DROP CONSTRAINT "ProviderModel_video_profiles",
    ADD CONSTRAINT "ProviderModel_video_profiles" CHECK (
        CASE WHEN protocol IN ('ark_video', 'dashscope_video') THEN
            capabilities = '["video-generation"]'::jsonb AND "imageInput" = 'none'
            AND CASE WHEN jsonb_typeof("videoProfiles") = 'array' THEN jsonb_array_length("videoProfiles") BETWEEN 1 AND 54 ELSE false END
        ELSE "videoProfiles" = '[]'::jsonb AND NOT (capabilities @> '["video-generation"]'::jsonb) END
    );
