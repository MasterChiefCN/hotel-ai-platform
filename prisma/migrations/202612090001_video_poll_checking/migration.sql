ALTER TABLE "GenerationJob"
  DROP CONSTRAINT "GenerationJob_video_phase",
  ADD CONSTRAINT "GenerationJob_video_phase" CHECK (
    ("videoPhase" IS NULL AND "nextVideoActionAt" IS NULL AND "videoCredential" IS NULL) OR
    ("videoPhase" IS NOT NULL AND "videoPhase" IN ('queued', 'submitted', 'checking', 'saving')
      AND "nextVideoActionAt" IS NOT NULL AND "videoCredential" IS NOT NULL)
  );
