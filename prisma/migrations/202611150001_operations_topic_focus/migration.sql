-- 移除小红书模板遗留的酒店/周边固定比例；追加发布版本，历史配置和作品保持不变。
-- 仅删除这一条旧要求，保留管理员的其余内容、启停、排序和草稿中的其他设置。
DO $$
BEGIN
  WITH candidates AS (
    SELECT t.id AS "templateId", v.config,
      (SELECT max(version) + 1 FROM "OperationTemplateVersion" WHERE "templateId" = t.id) AS version
    FROM "OperationTemplate" t
    JOIN "OperationTemplateVersion" v ON v.id = t."currentVersionId"
    WHERE t.scene = 'xiaohongshu'
      AND strpos(v.config->>'prompt', '酒店本身约占七分、城市周边约占三分，') > 0
  ), inserted AS (
    INSERT INTO "OperationTemplateVersion" (id, "templateId", version, config)
    SELECT gen_random_uuid(), "templateId", version,
      jsonb_set(config, '{prompt}', to_jsonb(replace(config->>'prompt',
        '酒店本身约占七分、城市周边约占三分，', '')))
    FROM candidates
    RETURNING id, "templateId"
  )
  UPDATE "OperationTemplate" t
  SET "currentVersionId" = v.id, revision = t.revision + 1,
    draft = CASE WHEN strpos(t.draft->>'prompt', '酒店本身约占七分、城市周边约占三分，') > 0
      THEN jsonb_set(t.draft, '{prompt}', to_jsonb(replace(t.draft->>'prompt',
        '酒店本身约占七分、城市周边约占三分，', ''))) ELSE t.draft END
  FROM inserted v
  WHERE t.id = v."templateId";

  -- 也清理仅草稿还保留旧要求的情况，避免以后发布时重新引入。
  UPDATE "OperationTemplate"
  SET draft = jsonb_set(draft, '{prompt}', to_jsonb(replace(draft->>'prompt',
      '酒店本身约占七分、城市周边约占三分，', ''))),
    revision = revision + 1
  WHERE scene = 'xiaohongshu'
    AND strpos(draft->>'prompt', '酒店本身约占七分、城市周边约占三分，') > 0;
END;
$$;
