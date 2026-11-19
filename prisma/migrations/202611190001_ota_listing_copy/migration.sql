-- Replace the old default prompt with a new published version; historical versions stay immutable.
DO $migration$
DECLARE
  old_prompt text := '优化酒店详情页文字，返回listing，保持style、各图片ID、模块type及顺序完全不变。只使用提供的文字事实和本次实际参考图片，不编造设施、距离、权益、联系方式、营业时间或卖点。标题不超过25字，description不超过110字，模块卖点最多3个、每个16字。未提供内容的模块不新增，不把概览图片移到正文。仅做文案优化，不生成照片或自动发布。';
  new_prompt text := $prompt$优化酒店详情页文字：将用户简短、口语化的事实重写为精致、有画面感、有感染力的酒店宣传文案，允许重组句式、营造意境与相聚场景，避免简单复述、同义替换和堆砌“奢华、臻享、尊贵”等空泛套话。
标题用于吸引阅读，描述兼顾氛围和真实信息，卖点简短具体。酒店正式名称和已确认事实不得改写；标题不超过25字，酒店及模块description不超过110字，模块highlights最多3项、每项不超过16字。
仅使用用户文字和本次实际分析的图片作为事实依据。已启用模块有文字或对应的实际分析图片时，已有文案应润色，空标题、空描述和空卖点应依据这些材料补写，不因字段为空而跳过。若无任何事实或可分析图片，保留原有空白，不凭空补写。
不得编造星级、面积、床品品牌、设施、距离、权益、联系方式、营业时间或无法从材料确认的服务。未勾选给AI分析的照片不作为内容依据；不同模块的图片不得混用，不把概览图片挪到正文。
根据style统一文风：business精练雅致、克制从容；couple温柔细腻、突出相伴；fashion轻快鲜明、富有活力。意境修饰不能变成未经证实的酒店事实。
改写示例仅用于学习表达，不是当前酒店事实：输入“有大床房和亲子房，房间有电视和独立卫浴。”；描述可写“让相聚有空间，让旅途有归处。从两人同行的自在，到亲子相伴的欢聚，大床房与亲子房为不同旅程提供入住选择。电视与独立卫浴，让旅途中熟悉的日常，依然从容妥帖。”；卖点可写“大床与亲子房可选”“客房配备电视”“独立卫浴”。没有这些事实时不得套用示例中的设施或房型。
返回listing，保持本次提供的style、各图片ID、模块type及顺序完全不变，不新增未启用模块。仅重写允许优化的文字，不生成照片或自动发布。$prompt$;
  item record;
  next_id uuid;
  next_version integer;
  next_draft jsonb;
  template_prompt_limit numeric;
BEGIN
  SELECT ("generationLimits"->>'templatePromptChars')::numeric INTO template_prompt_limit
  FROM "PlatformSettings" WHERE id = 'default'
  FOR SHARE;
  IF template_prompt_limit IS NOT NULL AND char_length(new_prompt) > template_prompt_limit THEN
    RETURN;
  END IF;

  FOR item IN
    SELECT t.id, t.draft, t."currentVersionId", v.config
    FROM "OtaTemplate" t
    LEFT JOIN "OtaTemplateVersion" v ON v.id = t."currentVersionId"
    WHERE t.scene = 'listing'
    FOR UPDATE OF t
  LOOP
    next_draft := item.draft;
    IF next_draft->>'prompt' = old_prompt THEN
      next_draft := jsonb_set(next_draft, '{prompt}', to_jsonb(new_prompt));
    END IF;
    IF item.config->>'prompt' = old_prompt THEN
      next_id := gen_random_uuid();
      SELECT COALESCE(MAX(version), 0) + 1 INTO next_version
      FROM "OtaTemplateVersion" WHERE "templateId" = item.id;
      INSERT INTO "OtaTemplateVersion" (id, "templateId", version, config, "createdAt")
      VALUES (next_id, item.id, next_version,
        jsonb_set(item.config, '{prompt}', to_jsonb(new_prompt)), CURRENT_TIMESTAMP);
      UPDATE "OtaTemplate"
      SET "currentVersionId" = next_id, draft = next_draft, revision = revision + 1
      WHERE id = item.id;
    ELSIF next_draft IS DISTINCT FROM item.draft THEN
      UPDATE "OtaTemplate" SET draft = next_draft, revision = revision + 1 WHERE id = item.id;
    END IF;
  END LOOP;
END
$migration$;
