-- 删除规则仅移除管理入口和新分析资格；发布快照与历史分析引用继续保留。
BEGIN;
ALTER TABLE "OtaRule" ADD COLUMN "deletedAt" TIMESTAMPTZ(3);
ALTER TABLE "OtaRule" ADD CONSTRAINT ota_rule_deleted_disabled
  CHECK ("deletedAt" IS NULL OR NOT enabled);

-- 原配置身份保护不允许改动新增字段，为规则单独保留不可逆删除约束。
CREATE FUNCTION ota_rule_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (to_jsonb(NEW)-ARRAY['enabled','revision','draft','currentVersionId','deletedAt'])
      IS DISTINCT FROM
      (to_jsonb(OLD)-ARRAY['enabled','revision','draft','currentVersionId','deletedAt'])
      OR OLD."deletedAt" IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'OTA rule identity or deletion is immutable';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER ota_rule_identity ON "OtaRule";
CREATE TRIGGER ota_rule_identity BEFORE UPDATE ON "OtaRule"
  FOR EACH ROW EXECUTE FUNCTION ota_rule_identity();

CREATE FUNCTION ota_rule_version_active() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  PERFORM id FROM "OtaRule" WHERE id=NEW."ruleId" AND "deletedAt" IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Deleted OTA rule cannot be published'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER ota_rule_version_active BEFORE INSERT ON "OtaRuleVersion"
  FOR EACH ROW EXECUTE FUNCTION ota_rule_version_active();

-- 移除旧压缩包的四条待核验规则，六套内置v1及其他管理员规则不受影响。
UPDATE "OtaRule" SET "deletedAt"=CURRENT_TIMESTAMP,enabled=false,revision=revision+1
  WHERE key IN ('ctrip-appeal','douyin-appeal','feizhu-appeal','meituan-appeal')
    AND "deletedAt" IS NULL;

-- 草稿不再保存规则解读；已发布的不可变历史JSON在读取时忽略旧字段。
UPDATE "OtaRule" SET draft=draft-'guidance',revision=revision+1
  WHERE "deletedAt" IS NULL AND draft ? 'guidance';

COMMIT;
