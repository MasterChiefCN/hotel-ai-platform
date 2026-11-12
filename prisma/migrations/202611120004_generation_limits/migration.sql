-- 管理员配置生成参数；null 明确表示不设业务上限。旧任务保留原快照。
ALTER TABLE "PlatformSettings" ADD COLUMN "generationLimits" JSONB NOT NULL DEFAULT '{"textMaxOutputTokens":4096,"textContextTokens":null,"textPromptChars":20000,"textInputChars":2500,"textResultChars":200000,"imagePromptChars":8000,"imageDescriptionChars":2500,"imageInstructionChars":1200,"systemPromptChars":2500,"templatePromptChars":3000,"historyTurns":6,"historyChars":18000,"historyReplyChars":4000,"conversationMessages":80,"conversationMessageChars":24000,"toolResultChars":10000,"toolArgumentChars":16000,"contextSnippetChars":4000,"contextOverflow":"reject"}'::jsonb;

CREATE FUNCTION valid_generation_limits(v JSONB) RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE k TEXT; n JSONB;
BEGIN
  IF v IS NULL OR jsonb_typeof(v)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(v))<>19 OR NOT (v ?& ARRAY['textMaxOutputTokens','textContextTokens','textPromptChars','textInputChars','textResultChars','imagePromptChars','imageDescriptionChars','imageInstructionChars','systemPromptChars','templatePromptChars','historyTurns','historyChars','historyReplyChars','conversationMessages','conversationMessageChars','toolResultChars','toolArgumentChars','contextSnippetChars','contextOverflow']) THEN RETURN FALSE; END IF;
  FOR k,n IN SELECT * FROM jsonb_each(v) LOOP
    IF k='contextOverflow' THEN
      IF n NOT IN ('"reject"'::jsonb,'"trim-history"'::jsonb) THEN RETURN FALSE; END IF;
    ELSIF n<>'null'::jsonb THEN
      IF jsonb_typeof(n)<>'number' OR n::text !~ '^[1-9][0-9]*$' THEN RETURN FALSE; END IF;
      IF n::text::numeric>9007199254740991 THEN RETURN FALSE; END IF;
    END IF;
  END LOOP;
  IF v->'textMaxOutputTokens'<>'null'::jsonb AND v->'textContextTokens'<>'null'::jsonb AND
    (v->>'textMaxOutputTokens')::numeric >= (v->>'textContextTokens')::numeric THEN RETURN FALSE; END IF;
  RETURN TRUE;
END $$;
ALTER TABLE "PlatformSettings" ADD CONSTRAINT generation_limits_valid CHECK (valid_generation_limits("generationLimits"));
CREATE FUNCTION protect_generation_limits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."generationLimits" IS DISTINCT FROM OLD."generationLimits" AND NEW."generationRevision"<>OLD."generationRevision"+1 THEN
    RAISE EXCEPTION 'generation limits revision must advance';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER generation_limits_revision BEFORE UPDATE ON "PlatformSettings" FOR EACH ROW EXECUTE FUNCTION protect_generation_limits();
ALTER TABLE "AgentRun" ADD COLUMN "generationPolicy" JSONB;
ALTER TABLE "AgentRun" ADD CONSTRAINT agent_generation_policy_valid CHECK ("generationPolicy" IS NULL OR (
  jsonb_typeof("generationPolicy")='object' AND "generationPolicy" ?& ARRAY['revision','limits'] AND
  ("generationPolicy"-'revision'-'limits')='{}'::jsonb AND
  jsonb_typeof("generationPolicy"->'revision')='number' AND ("generationPolicy"->>'revision') ~ '^(0|[1-9][0-9]*)$' AND
  valid_generation_limits("generationPolicy"->'limits')
));
CREATE FUNCTION protect_agent_generation_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."generationPolicy" IS DISTINCT FROM OLD."generationPolicy" THEN RAISE EXCEPTION 'agent generation policy is immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_generation_policy_immutable BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION protect_agent_generation_policy();

ALTER TABLE "VisualTemplateVersion" DROP CONSTRAINT "visual_template_config";
ALTER TABLE "VisualTemplateVersion" ADD CONSTRAINT "visual_template_config" CHECK (version > 0 AND jsonb_typeof(config) = 'object' AND config ?& ARRAY['name','description','prompt','styles','defaultStyle','defaultModelId'] AND jsonb_typeof(config->'styles') = 'array' AND jsonb_array_length(config->'styles') BETWEEN 1 AND 8 AND jsonb_typeof(config->'name') = 'string' AND jsonb_typeof(config->'prompt') = 'string' AND length(config->>'name') BETWEEN 1 AND 80 AND length(trim(config->>'prompt')) > 0 AND (config->'styles') ? (config->>'defaultStyle'));

ALTER TABLE "OperationTemplateVersion" DROP CONSTRAINT "operations_config_valid";
ALTER TABLE "OperationTemplateVersion" ADD CONSTRAINT operations_config_valid CHECK (version>0 AND jsonb_typeof(config)='object' AND config ?& ARRAY['name','description','prompt','fields','sections','styles','defaultStyle','defaultModelId'] AND length(config->>'name') BETWEEN 1 AND 80 AND length(trim(config->>'prompt')) > 0 AND jsonb_typeof(config->'fields')='array' AND jsonb_array_length(config->'fields') BETWEEN 1 AND 8 AND jsonb_typeof(config->'sections')='array' AND jsonb_array_length(config->'sections') BETWEEN 1 AND 8 AND (config->'styles') ? (config->>'defaultStyle'));

DO $$ DECLARE fn TEXT; BEGIN
  FOREACH fn IN ARRAY ARRAY['valid_generation_limits','protect_generation_limits','protect_agent_generation_policy'] LOOP
    EXECUTE format('ALTER FUNCTION %I(%s) SET search_path = pg_catalog, %I',fn,CASE WHEN fn='valid_generation_limits' THEN 'jsonb' ELSE '' END,current_schema());
  END LOOP;
END $$;
