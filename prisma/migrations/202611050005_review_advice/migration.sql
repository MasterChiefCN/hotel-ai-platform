-- 差评申诉改为直接建议，分类仅作参考。发布新版本，不改写历史模板。
-- 只替换仍使用原内置提示词的配置；自定义提示词及草稿保留。
WITH builtin AS (
  SELECT config->>'prompt' AS prompt
  FROM "OtaTemplateVersion"
  WHERE id = '923c0c42-01a3-5432-892a-c32f8b22654a'::uuid
), candidates AS (
  SELECT t.id AS "templateId", v.config,
    (SELECT max(version) + 1 FROM "OtaTemplateVersion" WHERE "templateId" = t.id) AS version
  FROM "OtaTemplate" t
  JOIN "OtaTemplateVersion" v ON v.id = t."currentVersionId"
  CROSS JOIN builtin b
  WHERE t.scene = 'review' AND v.config->>'prompt' = b.prompt
), inserted AS (
  INSERT INTO "OtaTemplateVersion" (id, "templateId", version, config)
  SELECT gen_random_uuid(), "templateId", version,
    jsonb_set(config, '{prompt}', to_jsonb('先生成客观、有同理心、可公开发布的publicReply，不泄露订单、房号、电话、姓名。差评截图是客人陈述，context是酒店陈述，两者均不自动成为已证实事实。根据评价和补充材料直接给出appealStatus（建议申诉或暂不建议申诉），并在basis说明理由。已发布的同平台申诉规则仅作参考，不混用平台；没有参考规则或建议分类未收录也应正常分析，不按分类名称是否匹配决定结论。建议申诉时给出category、appealContent和需要准备的evidence；区分一般建议方向与有明确规则支持的分类，不将推测写成官方规定，不保证申诉通过。资料不足时说明暂不建议申诉的原因和应补充的材料；不虚构证据、规则或已发生的处置。'::text))
  FROM candidates
  RETURNING id, "templateId", config
)
UPDATE "OtaTemplate" t
SET "currentVersionId" = v.id, revision = t.revision + 1,
  draft = CASE WHEN t.draft->>'prompt' = b.prompt
    THEN jsonb_set(t.draft, '{prompt}', v.config->'prompt') ELSE t.draft END
FROM inserted v CROSS JOIN builtin b
WHERE t.id = v."templateId";
