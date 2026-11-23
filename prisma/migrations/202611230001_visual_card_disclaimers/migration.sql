ALTER TABLE "VisualTemplate"
  ADD COLUMN "disclaimerEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "disclaimerText" VARCHAR(4000) NOT NULL DEFAULT '',
  ADD CONSTRAINT "visual_template_disclaimer_text_required"
    CHECK (NOT "disclaimerEnabled" OR "disclaimerText" ~ '[^[:space:]]');
