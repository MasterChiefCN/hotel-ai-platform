-- 移除小红书模板遗留的酒店/周边固定比例；追加发布版本，历史配置和作品保持不变。
-- 仅删除这一条旧要求，保留管理员的其余内容、启停、排序和草稿中的其他设置。
DO $$
DECLARE
  old_prompt text := '酒店本身约占七分、城市周边约占三分，';
BEGIN
  PERFORM id FROM "OperationTemplate" WHERE scene = 'xiaohongshu' FOR UPDATE;

  WITH candidates AS (
    SELECT t.id AS "templateId", c."isDraft", c.config,
      replace(c.config->>'prompt', old_prompt, '') AS prompt
    FROM "OperationTemplate" t
    JOIN "OperationTemplateVersion" v ON v.id = t."currentVersionId"
    CROSS JOIN LATERAL (VALUES (false, v.config), (true, t.draft)) c("isDraft", config)
    WHERE t.scene = 'xiaohongshu'
      AND strpos(c.config->>'prompt', old_prompt) > 0
  ), upgraded AS (
    SELECT "templateId", "isDraft", jsonb_set(config, '{prompt}',
      -- 与 configSchema 的 JavaScript trim 一致，包括不换行空格和 BOM。
      to_jsonb(CASE WHEN prompt ~ U&'[^\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]' THEN prompt
        ELSE '围绕本次主题完成内容。' END)) AS config
    FROM candidates
  ), inserted AS (
    INSERT INTO "OperationTemplateVersion" (id, "templateId", version, config)
    SELECT gen_random_uuid(), u."templateId",
      (SELECT max(version) + 1 FROM "OperationTemplateVersion" WHERE "templateId" = u."templateId"),
      u.config
    FROM upgraded u
    WHERE NOT u."isDraft"
    RETURNING id, "templateId"
  )
  UPDATE "OperationTemplate" t
  SET "currentVersionId" = coalesce(v.id, t."currentVersionId"),
    draft = coalesce(d.config, t.draft), revision = t.revision + 1
  FROM (SELECT DISTINCT "templateId" FROM upgraded) changed
  LEFT JOIN inserted v ON v."templateId" = changed."templateId"
  LEFT JOIN upgraded d ON d."templateId" = changed."templateId" AND d."isDraft"
  WHERE t.id = changed."templateId";
END;
$$;
