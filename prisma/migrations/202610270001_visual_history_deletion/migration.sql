-- 删除的是用户的创作入口。请求、版本、素材与账务历史仍保留。
ALTER TABLE "VisualCreation" ADD COLUMN "deletedAt" TIMESTAMPTZ(3);
ALTER TABLE "AiRequest" ADD COLUMN "visualHistoryDeletedAt" TIMESTAMPTZ(3);
CREATE INDEX "VisualCreation_userId_deletedAt_updatedAt_idx" ON "VisualCreation" ("userId", "deletedAt", "updatedAt");

-- 删除标记不可撤回或改写，防止后续导入/编辑让已删除记录重新出现。
CREATE FUNCTION visual_history_deletion_preserved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'VisualCreation' THEN
    IF OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" THEN
      RAISE EXCEPTION 'visual history deletion is immutable';
    END IF;
  ELSE
    IF OLD."visualHistoryDeletedAt" IS NOT NULL AND NEW."visualHistoryDeletedAt" IS DISTINCT FROM OLD."visualHistoryDeletedAt" THEN
      RAISE EXCEPTION 'visual history deletion is immutable';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER visual_creation_deletion_preserved BEFORE UPDATE ON "VisualCreation" FOR EACH ROW EXECUTE FUNCTION visual_history_deletion_preserved();
CREATE TRIGGER visual_request_deletion_preserved BEFORE UPDATE ON "AiRequest" FOR EACH ROW EXECUTE FUNCTION visual_history_deletion_preserved();
