-- 直播围绕本次推广对象讲用途和好处，清理内置房型/套餐限制。
-- 只替换已知旧文案和旧栏目，保留其余自定义配置；发布内容追加版本，历史不变。
DO $$
DECLARE
  old_prompt text := '话术要能直接照着念，短句为主。讲房型看面积、床型、可住人数、窗外视野与包含什么；讲套餐说清含什么、不含什么、何时能用、需提前多久订。问答给三到五个，只答资料答得了的。不编造库存紧张和即将涨价。';
  new_prompt text := '围绕用户本次要介绍、宣传或售卖的东西展开，讲清它是什么、适合谁、在什么场景怎么用、能带来哪些具体好处，用已知细节把卖点讲具体，参数要联系观众的实际需要。像主播当面向观众介绍一样自然衔接，从观众关心的场景切入，不照读资料、不套开场口号，不强凑固定数量的问答。互动承接正在讲的内容，结尾按宣传或售卖目的自然引导。价格、权益、效果、使用条件和购买入口只讲已有信息，不编造体验、库存紧张或即将涨价。';
  compact_prompt text := '围绕本次推广对象讲用途、适用人群、使用场景与具体好处，参数联系观众需要；用自然衔接的主播台词讲解和互动，价格、权益、效果、条件及购买入口只讲已有信息，不编造体验、库存或涨价。';
  template_prompt_limit bigint;
BEGIN
  SELECT ("generationLimits"->>'templatePromptChars')::bigint INTO template_prompt_limit
  FROM "PlatformSettings" WHERE id = 'default';
  PERFORM id FROM "OperationTemplate" WHERE scene = 'live' FOR UPDATE;

  WITH source AS (
    SELECT t.id AS "templateId", c."isDraft", c.config,
      replace(c.config->>'prompt', old_prompt, new_prompt) AS expanded_prompt
    FROM "OperationTemplate" t
    JOIN "OperationTemplateVersion" v ON v.id = t."currentVersionId"
    CROSS JOIN LATERAL (VALUES (false, v.config), (true, t.draft)) c("isDraft", config)
    WHERE t.scene = 'live' AND c.config IS NOT NULL
  ), upgraded AS (
    SELECT "templateId", "isDraft", config AS original,
      config || jsonb_build_object(
        -- 与应用的 JavaScript string.length 一致，补充平面字符占两个 UTF-16 单元。
        'prompt', CASE WHEN template_prompt_limit IS NULL OR length(expanded_prompt)
          + length(regexp_replace(expanded_prompt, U&'[^\+010000-\+10FFFF]', '', 'g')) <= template_prompt_limit
          THEN expanded_prompt ELSE replace(config->>'prompt', old_prompt, compact_prompt) END,
        'description', CASE WHEN config->>'description' = '把房型和套餐讲清楚'
          THEN '讲清推广对象的用途与好处' ELSE config->>'description' END,
        'sections', CASE WHEN config->'sections' = '["开场","房型与套餐讲解","互动与答疑","下单引导","收尾"]'::jsonb
          THEN '["开场","介绍与卖点讲解","行动引导","收尾"]'::jsonb
          ELSE (SELECT jsonb_agg(CASE heading
            WHEN '房型与套餐讲解' THEN '介绍与卖点讲解'
            WHEN '下单引导' THEN '行动引导'
            ELSE heading END ORDER BY ordinal)
          FROM jsonb_array_elements_text(config->'sections') WITH ORDINALITY AS headings(heading, ordinal)) END
      ) AS config
    FROM source
  ), inserted AS (
    INSERT INTO "OperationTemplateVersion" (id, "templateId", version, config)
    SELECT gen_random_uuid(), u."templateId",
      (SELECT max(version) + 1 FROM "OperationTemplateVersion" WHERE "templateId" = u."templateId"),
      u.config
    FROM upgraded u
    WHERE NOT u."isDraft" AND u.config IS DISTINCT FROM u.original
    RETURNING id, "templateId"
  )
  UPDATE "OperationTemplate" t
  SET "currentVersionId" = coalesce(v.id, t."currentVersionId"),
    draft = coalesce(d.config, t.draft), revision = t.revision + 1
  FROM (SELECT DISTINCT "templateId" FROM upgraded WHERE config IS DISTINCT FROM original) changed
  LEFT JOIN inserted v ON v."templateId" = changed."templateId"
  LEFT JOIN upgraded d ON d."templateId" = changed."templateId" AND d."isDraft"
  WHERE t.id = changed."templateId";
END;
$$;
