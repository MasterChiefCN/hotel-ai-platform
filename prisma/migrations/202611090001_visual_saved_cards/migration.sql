-- 私有卡片只存加密的自由创作设置，不包含参考素材，不改变历史作品。
CREATE TABLE "VisualSavedCard" (
  id uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
  "templateVersionId" uuid NOT NULL REFERENCES "VisualTemplateVersion"(id) ON DELETE RESTRICT,
  name varchar(80) NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  "encryptedForm" text NOT NULL CHECK (length("encryptedForm") > 0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "VisualSavedCard_userId_createdAt_idx" ON "VisualSavedCard"("userId", "createdAt");
CREATE FUNCTION check_visual_saved_card() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id, NEW."userId", NEW."templateVersionId", NEW."createdAt") IS DISTINCT FROM (OLD.id, OLD."userId", OLD."templateVersionId", OLD."createdAt") THEN
    RAISE EXCEPTION 'saved card identity is immutable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "VisualTemplateVersion" v JOIN "VisualTemplate" t ON t.id=v."templateId" WHERE v.id=NEW."templateVersionId" AND t.scene='free') THEN
    RAISE EXCEPTION 'saved card requires a free creation template';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER visual_saved_card_checked BEFORE INSERT OR UPDATE ON "VisualSavedCard" FOR EACH ROW EXECUTE FUNCTION check_visual_saved_card();
