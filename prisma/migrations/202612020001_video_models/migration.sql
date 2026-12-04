ALTER TABLE "PlatformSettings" ADD COLUMN "videoModelId" uuid,
    ADD CONSTRAINT "PlatformSettings_videoModelId_fkey" FOREIGN KEY ("videoModelId") REFERENCES "PlatformModel"(id) ON DELETE RESTRICT;

ALTER TABLE "ProviderModel" ADD COLUMN "videoProfiles" jsonb NOT NULL DEFAULT '[]',
    ADD CONSTRAINT "ProviderModel_video_profiles" CHECK (
        CASE WHEN protocol IN ('ark_video', 'dashscope_video') THEN
            capabilities = '["video-generation"]'::jsonb AND "imageInput" = 'none'
            AND CASE WHEN jsonb_typeof("videoProfiles") = 'array' THEN jsonb_array_length("videoProfiles") BETWEEN 1 AND 36 ELSE false END
        ELSE "videoProfiles" = '[]'::jsonb AND NOT (capabilities @> '["video-generation"]'::jsonb) END
    );

ALTER TABLE "GenerationJob" ADD COLUMN "nextVideoActionAt" timestamptz(3), ADD COLUMN "videoPhase" varchar(12), ADD COLUMN "videoCredential" text,
    ADD CONSTRAINT "GenerationJob_video_phase" CHECK (
        ("videoPhase" IS NULL AND "nextVideoActionAt" IS NULL AND "videoCredential" IS NULL) OR
        ("videoPhase" IS NOT NULL AND "videoPhase" IN ('queued', 'submitted', 'saving') AND "nextVideoActionAt" IS NOT NULL AND "videoCredential" IS NOT NULL)
    );
CREATE INDEX "GenerationJob_nextVideoActionAt_idx" ON "GenerationJob" ("nextVideoActionAt");

ALTER TABLE "AiRequest" DROP CONSTRAINT request_purpose,
    ADD CONSTRAINT request_purpose CHECK (purpose IN ('user', 'admin-test', 'visual-video'));

CREATE OR REPLACE FUNCTION check_global_generation_models() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF NEW."textModelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PlatformModel" WHERE id = NEW."textModelId" AND kind = 'text') THEN
        RAISE EXCEPTION 'global text model kind mismatch';
    END IF;
    IF NEW."imageModelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PlatformModel" WHERE id = NEW."imageModelId" AND kind = 'image-generation') THEN
        RAISE EXCEPTION 'global image model kind mismatch';
    END IF;
    IF NEW."videoModelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PlatformModel" WHERE id = NEW."videoModelId" AND kind = 'video-generation') THEN
        RAISE EXCEPTION 'global video model kind mismatch';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW."textModelId", NEW."imageModelId", NEW."videoModelId") IS DISTINCT FROM (OLD."textModelId", OLD."imageModelId", OLD."videoModelId") AND NEW."generationRevision" <> OLD."generationRevision" + 1 THEN
        RAISE EXCEPTION 'global generation revision must advance';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION protect_global_model_kind() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF NEW.kind IS DISTINCT FROM OLD.kind AND EXISTS (SELECT 1 FROM "PlatformSettings" WHERE OLD.id IN ("textModelId", "imageModelId", "videoModelId")) THEN
        RAISE EXCEPTION 'global model kind is fixed';
    END IF;
    RETURN NEW;
END $$;

ALTER TABLE "MaterialFile" DROP CONSTRAINT "MaterialFile_check",
    ADD CONSTRAINT "MaterialFile_check" CHECK (
        role IN ('ORIGINAL', 'THUMBNAIL', 'REFERENCE') AND "storageDriver" IN ('local', 'cos')
        AND state IN ('PENDING', 'READY', 'DELETED') AND "sizeBytes" >= 1
        AND (("contentType" IN ('image/png', 'image/jpeg', 'image/webp') AND "sizeBytes" <= 16777216)
            OR ("contentType" = 'video/mp4' AND role = 'ORIGINAL' AND "sizeBytes" <= 67108864))
        AND (role <> 'THUMBNAIL' OR "sizeBytes" <= 262144)
        AND (role <> 'REFERENCE' OR "sizeBytes" <= 10485760)
        AND (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$') AND (state <> 'DELETED' OR NOT accounted)
    );
