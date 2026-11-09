BEGIN;

-- 只调整六份初始化资料的默认标题；管理员已修改的标题、启停和删除状态保留。
WITH originals(key, title) AS (VALUES
  ('builtin-ctrip-appeal-v1', '携程差评申诉参考 · 内置v1'),
  ('builtin-feizhu-appeal-v1', '飞猪差评申诉参考 · 内置v1'),
  ('builtin-douyin-appeal-v1', '抖音差评申诉参考 · 内置v1'),
  ('builtin-meituan-appeal-v1', '美团差评申诉参考 · 内置v1'),
  ('builtin-ctrip-incident-v1', '携程客人不当行为报备 · 内置v1'),
  ('builtin-meituan-incident-v1', '美团客人不当行为报备 · 内置v1')
), candidates AS (
  SELECT r.id, v.config,
    (SELECT max(version) + 1 FROM "OtaRuleVersion" WHERE "ruleId"=r.id) AS version
  FROM "OtaRule" r JOIN originals o ON r.key=o.key
  JOIN "OtaRuleVersion" v ON v.id=r."currentVersionId"
  WHERE r."deletedAt" IS NULL AND v.config->>'title'=o.title
), inserted AS (
  INSERT INTO "OtaRuleVersion" (id,"ruleId",version,config)
  SELECT gen_random_uuid(),id,version,
    jsonb_set(config,'{title}',to_jsonb(replace(config->>'title',' · 内置v1','')))
  FROM candidates RETURNING id,"ruleId",config
), copied_assets AS (
  INSERT INTO "OtaRuleVersionAsset" ("versionId","assetId")
  SELECT v.id,a.id FROM inserted v
  CROSS JOIN LATERAL jsonb_array_elements_text(v.config->'assetIds') ref(id)
  JOIN "OtaRuleAsset" a ON a.id=ref.id::uuid
  RETURNING "versionId"
)
UPDATE "OtaRule" r SET "currentVersionId"=v.id,revision=r.revision+1
FROM inserted v WHERE r.id=v."ruleId";

UPDATE "OtaRule" SET draft=jsonb_set(draft,'{title}',to_jsonb(replace(draft->>'title',' · 内置v1',''))),
  revision=revision+1
WHERE "deletedAt" IS NULL AND
  (key,draft->>'title') IN (VALUES
    ('builtin-ctrip-appeal-v1','携程差评申诉参考 · 内置v1'),
    ('builtin-feizhu-appeal-v1','飞猪差评申诉参考 · 内置v1'),
    ('builtin-douyin-appeal-v1','抖音差评申诉参考 · 内置v1'),
    ('builtin-meituan-appeal-v1','美团差评申诉参考 · 内置v1'),
    ('builtin-ctrip-incident-v1','携程客人不当行为报备 · 内置v1'),
    ('builtin-meituan-incident-v1','美团客人不当行为报备 · 内置v1')
  );

COMMIT;
