-- CreateTable
CREATE TABLE "OtaTemplate" (
    "id" UUID NOT NULL,
    "scene" VARCHAR(20) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "draft" JSONB,
    "currentVersionId" UUID,

    CONSTRAINT "OtaTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaTemplateVersion" (
    "id" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtaTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaCreation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "scene" VARCHAR(20) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "OtaCreation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaRevision" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "creationId" UUID NOT NULL,
    "parentId" UUID,
    "requestId" UUID,
    "templateVersionId" UUID NOT NULL,
    "platform" VARCHAR(20) NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "source" VARCHAR(10) NOT NULL,
    "encryptedSnapshot" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtaRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaRule" (
    "id" UUID NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "platform" VARCHAR(20) NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "draft" JSONB,
    "currentVersionId" UUID,

    CONSTRAINT "OtaRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaRuleVersion" (
    "id" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtaRuleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaRevisionRule" (
    "revisionId" UUID NOT NULL,
    "ruleVersionId" UUID NOT NULL,

    CONSTRAINT "OtaRevisionRule_pkey" PRIMARY KEY ("revisionId","ruleVersionId")
);

-- CreateTable
CREATE TABLE "OtaRender" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "materialId" UUID,
    "idempotencyKey" UUID NOT NULL,
    "format" VARCHAR(4) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "leaseUntil" TIMESTAMPTZ(3),
    "token" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "errorCode" VARCHAR(60),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtaRender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaRenderInput" (
    "renderId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "OtaRenderInput_pkey" PRIMARY KEY ("renderId","materialId")
);

-- CreateTable
CREATE TABLE "OtaRuleAsset" (
    "id" UUID NOT NULL,
    "storageDriver" VARCHAR(10) NOT NULL,
    "bucket" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "contentType" VARCHAR(30) NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "state" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtaRuleAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtaRuleVersionAsset" (
    "versionId" UUID NOT NULL,
    "assetId" UUID NOT NULL,

    CONSTRAINT "OtaRuleVersionAsset_pkey" PRIMARY KEY ("versionId","assetId")
);

-- CreateIndex
CREATE UNIQUE INDEX "OtaTemplate_scene_key" ON "OtaTemplate"("scene");

-- CreateIndex
CREATE UNIQUE INDEX "OtaTemplate_currentVersionId_key" ON "OtaTemplate"("currentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaTemplate_currentVersionId_id_key" ON "OtaTemplate"("currentVersionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "OtaTemplateVersion_templateId_version_key" ON "OtaTemplateVersion"("templateId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "OtaTemplateVersion_id_templateId_key" ON "OtaTemplateVersion"("id", "templateId");

-- CreateIndex
CREATE INDEX "OtaCreation_userId_deletedAt_updatedAt_idx" ON "OtaCreation"("userId", "deletedAt", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "OtaCreation_id_userId_key" ON "OtaCreation"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRevision_requestId_key" ON "OtaRevision"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRevision_creationId_sequence_key" ON "OtaRevision"("creationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRevision_requestId_userId_key" ON "OtaRevision"("requestId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRevision_userId_idempotencyKey_key" ON "OtaRevision"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRevision_id_userId_key" ON "OtaRevision"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRevision_id_creationId_userId_key" ON "OtaRevision"("id", "creationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRule_key_key" ON "OtaRule"("key");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRule_currentVersionId_key" ON "OtaRule"("currentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRule_currentVersionId_id_key" ON "OtaRule"("currentVersionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRuleVersion_ruleId_version_key" ON "OtaRuleVersion"("ruleId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRuleVersion_id_ruleId_key" ON "OtaRuleVersion"("id", "ruleId");

-- CreateIndex
CREATE INDEX "OtaRender_status_leaseUntil_idx" ON "OtaRender"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRender_userId_idempotencyKey_key" ON "OtaRender"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "OtaRender_revisionId_format_idx" ON "OtaRender"("revisionId", "format");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRender_id_userId_key" ON "OtaRender"("id", "userId");

-- CreateIndex
CREATE INDEX "OtaRenderInput_materialId_idx" ON "OtaRenderInput"("materialId");

-- CreateIndex
CREATE UNIQUE INDEX "OtaRuleAsset_objectKey_key" ON "OtaRuleAsset"("objectKey");

-- AddForeignKey
ALTER TABLE "OtaTemplate" ADD CONSTRAINT "OtaTemplate_currentVersionId_id_fkey" FOREIGN KEY ("currentVersionId", "id") REFERENCES "OtaTemplateVersion"("id", "templateId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaTemplateVersion" ADD CONSTRAINT "OtaTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "OtaTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaCreation" ADD CONSTRAINT "OtaCreation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRevision" ADD CONSTRAINT "OtaRevision_creationId_userId_fkey" FOREIGN KEY ("creationId", "userId") REFERENCES "OtaCreation"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRevision" ADD CONSTRAINT "OtaRevision_parentId_creationId_userId_fkey" FOREIGN KEY ("parentId", "creationId", "userId") REFERENCES "OtaRevision"("id", "creationId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRevision" ADD CONSTRAINT "OtaRevision_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRevision" ADD CONSTRAINT "OtaRevision_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "OtaTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRule" ADD CONSTRAINT "OtaRule_currentVersionId_id_fkey" FOREIGN KEY ("currentVersionId", "id") REFERENCES "OtaRuleVersion"("id", "ruleId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRuleVersion" ADD CONSTRAINT "OtaRuleVersion_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "OtaRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRevisionRule" ADD CONSTRAINT "OtaRevisionRule_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "OtaRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRevisionRule" ADD CONSTRAINT "OtaRevisionRule_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "OtaRuleVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRender" ADD CONSTRAINT "OtaRender_revisionId_userId_fkey" FOREIGN KEY ("revisionId", "userId") REFERENCES "OtaRevision"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRender" ADD CONSTRAINT "OtaRender_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRenderInput" ADD CONSTRAINT "OtaRenderInput_renderId_userId_fkey" FOREIGN KEY ("renderId", "userId") REFERENCES "OtaRender"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRenderInput" ADD CONSTRAINT "OtaRenderInput_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRuleVersionAsset" ADD CONSTRAINT "OtaRuleVersionAsset_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "OtaRuleVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtaRuleVersionAsset" ADD CONSTRAINT "OtaRuleVersionAsset_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "OtaRuleAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "OperationRevision" ADD COLUMN "sourceOtaRevisionId" UUID;
ALTER TABLE "OperationRevision" ADD CONSTRAINT operation_ota_source_owner FOREIGN KEY ("sourceOtaRevisionId","userId") REFERENCES "OtaRevision"(id,"userId") ON DELETE RESTRICT;
CREATE FUNCTION ota_rule_asset_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (to_jsonb(NEW)-'state') IS DISTINCT FROM (to_jsonb(OLD)-'state') OR OLD.state='READY' AND NEW.state<>'READY' THEN RAISE EXCEPTION 'OTA rule asset identity is immutable'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER ota_rule_asset_identity BEFORE UPDATE ON "OtaRuleAsset" FOR EACH ROW EXECUTE FUNCTION ota_rule_asset_identity();
-- OTA invariants supplement the generated composite foreign keys.
ALTER TABLE "OtaTemplate" ADD CHECK (scene IN ('review','incident','campaign','listing') AND revision>0);
ALTER TABLE "OtaTemplateVersion" ADD CHECK (version>0 AND jsonb_typeof(config)='object');
ALTER TABLE "OtaCreation" ADD CHECK (scene IN ('review','incident','campaign','listing') AND length(trim(title))>0);
ALTER TABLE "OtaRevision" ADD CHECK (sequence>0 AND source IN ('AI','EDIT','DRAFT') AND (source='AI')=("requestId" IS NOT NULL) AND platform IN ('ctrip','meituan','feizhu','douyin'));
ALTER TABLE "OtaRule" ADD CHECK (revision>0 AND kind IN ('NEWS','APPEAL','INCIDENT') AND platform IN ('ctrip','meituan','feizhu','douyin'));
CREATE UNIQUE INDEX ota_business_rule_current ON "OtaRule"(platform,kind) WHERE enabled AND kind IN ('APPEAL','INCIDENT');
ALTER TABLE "OtaRuleVersion" ADD CHECK (version>0 AND jsonb_typeof(config)='object');
ALTER TABLE "OtaRender" ADD CHECK (format IN ('jpg','png') AND status IN ('PENDING','RUNNING','SUCCEEDED','FAILED') AND attempts BETWEEN 0 AND 10 AND (status='SUCCEEDED')=("materialId" IS NOT NULL) AND (status='RUNNING')=("leaseUntil" IS NOT NULL AND token IS NOT NULL));
ALTER TABLE "OtaRuleAsset" ADD CHECK ("sizeBytes">0 AND "sizeBytes"<=10485760 AND "storageDriver" IN ('local','cos') AND "contentType" IN ('image/jpeg','image/png','image/webp') AND state IN ('PENDING','READY','FAILED'));

ALTER TABLE "Material" DROP CONSTRAINT "Material_check";
ALTER TABLE "Material" ADD CONSTRAINT "Material_check" CHECK (
  source IN ('UPLOAD','AIGC','OTA_RENDER') AND length(trim(name))>0
  AND state IN ('UPLOADING','READY','DELETING','DELETED','MISSING')
  AND (width IS NULL AND height IS NULL OR width IS NOT NULL AND height IS NOT NULL AND width BETWEEN 1 AND 8192 AND height BETWEEN 1 AND CASE WHEN source='OTA_RENDER' THEN 9000 ELSE 8192 END AND width::bigint*height<=16777216)
  AND (source<>'OTA_RENDER' OR width=1000)
  AND (state='DELETED')=("deletedAt" IS NOT NULL)
);

CREATE FUNCTION ota_creation_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.scene,NEW."createdAt") IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.scene,OLD."createdAt") OR OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" THEN RAISE EXCEPTION 'OTA creation identity is immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER ota_creation_identity BEFORE UPDATE ON "OtaCreation" FOR EACH ROW EXECUTE FUNCTION ota_creation_identity();
CREATE TRIGGER ota_creation_preserved BEFORE DELETE ON "OtaCreation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION ota_revision_integrity() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s text; t text; BEGIN
  SELECT scene INTO s FROM "OtaCreation" WHERE id=NEW."creationId";
  SELECT h.scene INTO t FROM "OtaTemplateVersion" v JOIN "OtaTemplate" h ON h.id=v."templateId" WHERE v.id=NEW."templateVersionId";
  IF s IS DISTINCT FROM t THEN RAISE EXCEPTION 'OTA scene mismatch'; END IF;
  IF NEW."parentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "OtaRevision" WHERE id=NEW."parentId" AND sequence<NEW.sequence) THEN RAISE EXCEPTION 'OTA parent must precede child'; END IF;
  IF NEW."requestId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "AiRequest" a JOIN "PlatformModel" m ON m.id=a."platformModelId" WHERE a.id=NEW."requestId" AND m.kind='text' AND a."userId"=NEW."userId") THEN RAISE EXCEPTION 'OTA requires owned text request'; END IF;
  IF NEW.source='DRAFT' AND s<>'listing' THEN RAISE EXCEPTION 'Only listing supports manual drafts'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER ota_revision_integrity BEFORE INSERT ON "OtaRevision" FOR EACH ROW EXECUTE FUNCTION ota_revision_integrity();
CREATE FUNCTION ota_rule_binding() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM "OtaRevision" r JOIN "OtaCreation" c ON c.id=r."creationId" JOIN "OtaRuleVersion" v ON v.id=NEW."ruleVersionId" JOIN "OtaRule" h ON h.id=v."ruleId" WHERE r.id=NEW."revisionId" AND r.platform=h.platform AND ((c.scene='review' AND h.kind='APPEAL') OR (c.scene='incident' AND h.kind='INCIDENT'))) THEN RAISE EXCEPTION 'OTA rule platform or kind mismatch'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER ota_rule_binding BEFORE INSERT ON "OtaRevisionRule" FOR EACH ROW EXECUTE FUNCTION ota_rule_binding();
CREATE FUNCTION ota_config_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (to_jsonb(NEW)-ARRAY['enabled','revision','draft','currentVersionId']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['enabled','revision','draft','currentVersionId']) THEN RAISE EXCEPTION 'OTA config identity is immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER ota_template_identity BEFORE UPDATE ON "OtaTemplate" FOR EACH ROW EXECUTE FUNCTION ota_config_identity();
CREATE TRIGGER ota_rule_identity BEFORE UPDATE ON "OtaRule" FOR EACH ROW EXECUTE FUNCTION ota_config_identity();
CREATE FUNCTION ota_render_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF ROW(NEW.id,NEW."userId",NEW."revisionId",NEW.format,NEW."idempotencyKey",NEW."createdAt") IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD."revisionId",OLD.format,OLD."idempotencyKey",OLD."createdAt") OR OLD.status='SUCCEEDED' AND NEW IS DISTINCT FROM OLD OR NEW.attempts<OLD.attempts THEN RAISE EXCEPTION 'OTA render identity is immutable'; END IF;
  IF NEW."materialId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Material" WHERE id=NEW."materialId" AND "userId"=NEW."userId" AND source='OTA_RENDER' AND state='READY') THEN RAISE EXCEPTION 'OTA render output is not ready'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER ota_render_identity BEFORE UPDATE ON "OtaRender" FOR EACH ROW EXECUTE FUNCTION ota_render_identity();
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['OtaTemplateVersion','OtaRevision','OtaRuleVersion','OtaRevisionRule','OtaRenderInput','OtaRuleVersionAsset'] LOOP
    EXECUTE format('CREATE TRIGGER ota_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation()',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['OtaTemplate','OtaRule','OtaRender','OtaRuleAsset'] LOOP
    EXECUTE format('CREATE TRIGGER ota_preserved BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation()',t);
  END LOOP;
END; $$;

INSERT INTO "OtaTemplate" (id,scene) VALUES ('03b12684-3824-5a9c-b6fb-1d37c11e5f61','review');
INSERT INTO "OtaTemplateVersion" (id,"templateId",version,config) VALUES ('923c0c42-01a3-5432-892a-c32f8b22654a','03b12684-3824-5a9c-b6fb-1d37c11e5f61',1,'{"name": "差评管理", "description": "公开回复、申诉建议与证据清单", "prompt": "先生成客观、有同理心、可公开发布的publicReply，不泄露订单、房号、电话、姓名。差评截图是客人陈述，context是酒店陈述，两者均不自动成为已证实事实。只能使用本次所选平台的已发布规则评估申诉，不能混用平台或依靠自身经验补规则。规则缺失、失效、未匹配或证据不足时，appealStatus为待核实或暂不建议申诉，category和appealContent留空，不虚构证据。满足审核规则时才给建议申诉、规则中的分类、申诉文案及需要准备的evidence；建议不等于平台审批。", "defaultModelId": null, "styles": ["business", "couple", "fashion"]}'::jsonb);
UPDATE "OtaTemplate" SET "currentVersionId"='923c0c42-01a3-5432-892a-c32f8b22654a' WHERE id='03b12684-3824-5a9c-b6fb-1d37c11e5f61';
INSERT INTO "OtaTemplate" (id,scene) VALUES ('b9f9e9c2-bb7f-5c6c-928f-5a0564a889c1','incident');
INSERT INTO "OtaTemplateVersion" (id,"templateId",version,config) VALUES ('45c4c683-1a53-5477-a278-4db378ee4a1c','b9f9e9c2-bb7f-5c6c-928f-5a0564a889c1',1,'{"name": "异常行为报备", "description": "按平台整理事件分类与备案话术", "prompt": "根据用户选择的平台和事件完整语义生成category和reportScript。只输出一套对应平台的分类，具体分类由本次上下文给出。可使用其他不当行为（具体原因），不能只写其他不当行为。不认定未证实的违法或恶意，不补造监控、录音、报警、证人或酒店已采取的措施。话术是提交平台的客观备案文本，未知订单、姓名、日期使用XXXXXX等明显占位符。", "defaultModelId": null, "styles": ["business", "couple", "fashion"]}'::jsonb);
UPDATE "OtaTemplate" SET "currentVersionId"='45c4c683-1a53-5477-a278-4db378ee4a1c' WHERE id='b9f9e9c2-bb7f-5c6c-928f-5a0564a889c1';
INSERT INTO "OtaTemplate" (id,scene) VALUES ('188cb989-e2c5-541a-9c5d-66329cc90627','campaign');
INSERT INTO "OtaTemplateVersion" (id,"templateId",version,config) VALUES ('7e346df7-6abd-58e9-8223-60f723ed8b88','188cb989-e2c5-541a-9c5d-66329cc90627',1,'{"name": "OTA 活动分析", "description": "明确活动门槛和单晚贡献", "prompt": "基于活动截图和文字解读报名门槛、优惠叠加及成本风险。使用服务端提供的测算结果，不自行改变计算口径，不把单晚贡献当净利润。缺少补贴承担方、费用、曝光或转化信息时在risks中明确，不能编造增收预测。在summary给出有条件的报名与定价建议。", "defaultModelId": null, "styles": ["business", "couple", "fashion"]}'::jsonb);
UPDATE "OtaTemplate" SET "currentVersionId"='7e346df7-6abd-58e9-8223-60f723ed8b88' WHERE id='188cb989-e2c5-541a-9c5d-66329cc90627';
INSERT INTO "OtaTemplate" (id,scene) VALUES ('436c9124-67ab-5e7f-b4e7-383d40d3b4fb','listing');
INSERT INTO "OtaTemplateVersion" (id,"templateId",version,config) VALUES ('79f2ddce-dce1-5d0a-8746-948b6272c829','436c9124-67ab-5e7f-b4e7-383d40d3b4fb',1,'{"name": "详情页长图", "description": "商务、情侣、时尚三套详情页", "prompt": "优化酒店详情页文字，返回listing，保持style、各图片ID、模块type及顺序完全不变。只使用提供的文字事实和本次实际参考图片，不编造设施、距离、权益、联系方式、营业时间或卖点。标题不超过25字，description不超过110字，模块卖点最多3个、每个16字。未提供内容的模块不新增，不把概览图片移到正文。仅做文案优化，不生成照片或自动发布。", "defaultModelId": null, "styles": ["business", "couple", "fashion"]}'::jsonb);
UPDATE "OtaTemplate" SET "currentVersionId"='79f2ddce-dce1-5d0a-8746-948b6272c829' WHERE id='436c9124-67ab-5e7f-b4e7-383d40d3b4fb';
INSERT INTO "OtaRule" (id,key,platform,kind,draft) VALUES ('39b5ed85-756a-566f-9bfe-bc527b58295c','ctrip-appeal','ctrip','APPEAL','{"title": "ctrip 申诉规则（待核验）", "sourceUrl": "", "publishedDate": null, "effectiveFrom": null, "effectiveUntil": null, "content": "platform:\n  id: ctrip\n  name: 携程\ncategories:\n  - id: C1\n    name: 内容违规\n    description: 评价包含违法违规、公序良俗问题（辱骂、威胁、歧视）、侵权或泄露个人隐私内容。\n    appealable: true\n    appeal_document_type: 内容违规异常点评反馈\n    evidence: [差评截图, 侵权或隐私泄露位置说明, 订单信息]\n    limits: {use_platform_limits: true}\n    scenarios: [内容违法违规, 内容有违公序良俗（辱骂/威胁/歧视）, 内容侵权, 内容泄露个人隐私]\n  - id: C2\n    name: 内容无意义\n    description: 评价没有可辨识的服务体验信息，无法构成有效评价。\n    appealable: true\n    appeal_document_type: 无意义内容异常点评反馈\n    evidence: [差评截图, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: C3\n    name: 低分差评\n    description: 星级明显偏低，但文字内容为绝对好评或与低分完全矛盾。\n    appealable: true\n    appeal_document_type: 低分好评异常点评反馈\n    evidence: [差评截图, 星级与文字矛盾说明, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: C4\n    name: 内容非本酒店\n    description: 评价描述的酒店、地点、服务或事件并非本酒店。\n    appealable: true\n    appeal_document_type: 非本酒店评价申诉\n    evidence: [差评截图, 酒店订单或入住记录, 酒店信息比对说明]\n    limits: {use_platform_limits: true}\n  - id: C5\n    name: 客人未到店\n    description: 评价用户未实际到店或未完成入住体验。\n    appealable: true\n    appeal_document_type: 未到店评价申诉\n    evidence: [订单信息, 入住登记或门锁记录, 差评截图]\n    limits: {use_platform_limits: true}\n  - id: C6\n    name: 恶意差评\n    description: 存在黄牛、员工、竞争对手，或用户提出无理要求并以评价施压等情形。\n    appealable: true\n    appeal_document_type: 恶意评价申诉\n    evidence: [差评截图, 聊天或沟通记录, 订单信息, 利益关联或不合理要求说明]\n    limits: {use_platform_limits: true}\n    scenarios: [黄牛, 员工, 竞争对手, 提出无理要求]\n  - id: C7\n    name: 其他\n    description: 不属于已列明分类的情况；通常不支持申诉，除非可提供明确且符合平台规则的依据。\n    appealable: false\n    appeal_document_type: 不生成申诉文案，说明不符合现有申诉分类或证据不足\n    evidence: []\n    limits: {use_platform_limits: true}\nlimits:\n  feedback_basis_max_chars: 1000\n  single_file_max_size: <500MB\n  appeal_window: 90天内\n  concurrent_abnormal_review_feedback_max: 2\n", "guidance": "", "assetIds": [], "categories": ["内容违规", "内容无意义", "低分差评", "内容非本酒店", "客人未到店", "恶意差评"]}'::jsonb);
INSERT INTO "OtaRule" (id,key,platform,kind,draft) VALUES ('4bea47a1-2bea-5551-b610-aa2662abf585','meituan-appeal','meituan','APPEAL','{"title": "meituan 申诉规则（待核验）", "sourceUrl": "", "publishedDate": null, "effectiveFrom": null, "effectiveUntil": null, "content": "platform:\n  id: meituan\n  name: 美团\ncategory_groups:\n  - id: A\n    name: 评价内容存在以下情形\n  - id: B\n    name: 用户身份及行为存在以下情况\n  - id: C\n    name: 其他\ncategories:\n  - {id: A1, group: A, name: 塞字, description: 评价内容为无意义字符堆砌或塞字，无法表达真实体验。, appealable: true, appeal_document_type: 塞字评价投诉, evidence: [差评截图, 无意义内容说明], limits: {use_platform_limits: true}}\n  - {id: A2, group: A, name: 广告, description: 评价发布广告、营销或引流内容。, appealable: true, appeal_document_type: 广告内容投诉, evidence: [差评截图, 广告内容标注], limits: {use_platform_limits: true}}\n  - {id: A3, group: A, name: 抄袭搬运, description: 评价与其他内容高度重复，存在抄袭或搬运依据。, appealable: true, appeal_document_type: 抄袭搬运投诉, evidence: [当前差评截图, 相似原文或评价截图, 内容比对说明], limits: {use_platform_limits: true}}\n  - {id: A4, group: A, name: 辱骂/人身攻击/歧视, description: 评价包含辱骂、人身攻击、歧视等违规内容。, appealable: true, appeal_document_type: 违规言论投诉, evidence: [差评截图, 违规位置标注], limits: {use_platform_limits: true}}\n  - {id: A5, group: A, name: 图片或文字泄露个人隐私, description: 评价文字或图片泄露个人隐私信息。, appealable: true, appeal_document_type: 隐私泄露投诉, evidence: [差评截图, 隐私内容标注或权利说明], limits: {use_platform_limits: true}}\n  - {id: A6, group: A, name: 评价文字或图片和商户无关, description: 评价文字或图片与本商户、产品或服务无关。, appealable: true, appeal_document_type: 无关内容投诉, evidence: [差评截图, 订单信息, 无关说明], limits: {use_platform_limits: true}}\n  - {id: A7, group: A, name: 评错商户, description: 用户误评到本商户，描述对象为其他商户。, appealable: true, appeal_document_type: 评错商户投诉, evidence: [差评截图, 商户信息比对, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B1, group: B, name: 同行, description: 有明确依据显示用户为同行或竞争商户相关方。, appealable: true, appeal_document_type: 同行评价投诉, evidence: [差评截图, 同行关联依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B2, group: B, name: 员工, description: 有明确依据显示用户为本商户员工或离职员工。, appealable: true, appeal_document_type: 员工评价投诉, evidence: [差评截图, 员工关系依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B3, group: B, name: 其他利益相关方, description: 有明确依据显示用户与商户存在其他利益冲突或关联关系。, appealable: true, appeal_document_type: 利益相关方评价投诉, evidence: [差评截图, 利益关联依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B4, group: B, name: 好评换优惠, description: 用户以评价为条件索要优惠、返现或其他利益。, appealable: true, appeal_document_type: 好评换优惠投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B5, group: B, name: 差评要挟退款/补偿, description: 用户以差评为条件要求退款、赔偿或补偿。, appealable: true, appeal_document_type: 差评要挟退款或补偿投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B6, group: B, name: 差评要挟优惠, description: 用户以差评为条件要求优惠、赠品或权益。, appealable: true, appeal_document_type: 差评要挟优惠投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B7, group: B, name: 不遵守平台活动或门店规则, description: 用户行为不遵守平台活动规则或门店已明示规则，且评价据此失实或不当。, appealable: true, appeal_document_type: 违反规则评价投诉, evidence: [活动或门店规则, 沟通记录, 订单信息, 差评截图], limits: {use_platform_limits: true}}\n  - {id: B8, group: B, name: 提出其他无理要求, description: 用户提出不合理要求并以评价施压，且有沟通事实支持。, appealable: true, appeal_document_type: 无理要求评价投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B9, group: B, name: 描述完全违背客观实际, description: 用户描述与可核实的客观事实完全相反，且有充分依据。, appealable: true, appeal_document_type: 失实描述评价投诉, evidence: [差评截图, 订单信息, 可核实的客观记录], limits: {use_platform_limits: true}}\n  - {id: B10, group: B, name: 用户描述和星级完全不符, description: 评价文字、图片与所给星级完全矛盾。, appealable: true, appeal_document_type: 星级与描述不符投诉, evidence: [差评截图, 星级与内容矛盾说明], limits: {use_platform_limits: true}}\n  - {id: B11, group: B, name: 未体验本店产品和服务, description: 用户没有体验本店产品或服务即发布评价。, appealable: true, appeal_document_type: 未体验服务评价投诉, evidence: [订单信息, 入住或消费记录, 差评截图], limits: {use_platform_limits: true}}\n  - {id: C1, group: C, name: 没有找到想要投诉的类型, description: 未匹配任何已列明投诉类型；通常不支持投诉，除非有明确平台认可依据。, appealable: false, appeal_document_type: 不生成申诉文案，说明未匹配可申诉类型或证据不足, evidence: [], limits: {use_platform_limits: true}}\nlimits:\n  complaint_content_max_chars: 350\n  images: {formats: [jpg, png, bmp], single_file_max_size: <=10MB, max_count: 5}\n  audio_video: {single_file_max_size: <=100MB, max_count: 5}\n  total_upload_max_size: <=30MB\n", "guidance": "", "assetIds": [], "categories": []}'::jsonb);
INSERT INTO "OtaRule" (id,key,platform,kind,draft) VALUES ('c8f93f01-5c82-54e5-be73-ab30424beb52','feizhu-appeal','feizhu','APPEAL','{"title": "feizhu 申诉规则（待核验）", "sourceUrl": "", "publishedDate": null, "effectiveFrom": null, "effectiveUntil": null, "content": "platform:\n  id: feizhu\n  name: 飞猪\ncategories:\n  - id: F1\n    name: 内容非本酒店\n    description: 评价中的酒店、服务或经历并非本酒店。\n    appealable: true\n    appeal_document_type: 非本酒店评价申诉\n    evidence: [差评截图, 订单信息, 酒店信息比对说明]\n    limits: {use_platform_limits: true}\n  - id: F2\n    name: 内容违规\n    description: 评价含违规、违法、辱骂、侵权、隐私泄露等不当内容。\n    appealable: true\n    appeal_document_type: 内容违规评价申诉\n    evidence: [差评截图, 违规内容标注说明, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: F3\n    name: 内容无意义\n    description: 评价无法反映实际消费或服务体验，没有有效内容。\n    appealable: true\n    appeal_document_type: 无意义评价申诉\n    evidence: [差评截图, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: F4\n    name: 恶意差评\n    description: 用户以不合理要求、威胁或其他恶意目的发布评价。\n    appealable: true\n    appeal_document_type: 恶意评价申诉\n    evidence: [差评截图, 沟通记录, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: F5\n    name: 相似评价\n    description: 存在与其他评价高度相似、疑似重复搬运或批量发布的评价。\n    appealable: true\n    appeal_document_type: 相似评价申诉\n    evidence: [当前差评截图, 相似评价截图或链接信息, 相似内容比对说明]\n    limits: {use_platform_limits: true}\n  - id: F6\n    name: 客人实际未到店\n    description: 用户未实际到店、未完成入住或未消费本店服务。\n    appealable: true\n    appeal_document_type: 未到店评价申诉\n    evidence: [订单信息, 入住登记或门锁记录, 差评截图]\n    limits: {use_platform_limits: true}\n  - id: F7\n    name: 低分好评\n    description: 星级低但文字内容为好评，或星级与评价文字明显不一致。\n    appealable: true\n    appeal_document_type: 低分好评申诉\n    evidence: [差评截图, 星级与文字矛盾说明, 订单信息]\n    limits: {use_platform_limits: true}\nlimits:\n  evidence_types: [图片, 视频]\n  evidence_specification: 具体规格以端口提示为准\n", "guidance": "", "assetIds": [], "categories": ["内容非本酒店", "内容违规", "内容无意义", "恶意差评", "相似评价", "客人实际未到店", "低分好评"]}'::jsonb);
INSERT INTO "OtaRule" (id,key,platform,kind,draft) VALUES ('600e252f-f519-5c9f-ac2d-bd0e85a30af2','douyin-appeal','douyin','APPEAL','{"title": "douyin 申诉规则（待核验）", "sourceUrl": "", "publishedDate": null, "effectiveFrom": null, "effectiveUntil": null, "content": "platform:\n  id: douyin\n  name: 抖音\ncategories:\n  - {id: D1, name: 脏话辱骂, description: 评价含脏话、辱骂或人身攻击内容。, appealable: true, appeal_document_type: 违规辱骂内容投诉, evidence: [差评截图, 违规位置说明, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D2, name: 未到店消费, description: 用户未到店或未消费本店产品与服务。, appealable: true, appeal_document_type: 未到店消费投诉, evidence: [订单信息, 入住或消费记录, 差评截图], limits: {use_platform_limits: true}}\n  - {id: D3, name: 侵权, description: 评价侵犯商户或他人的合法权益。, appealable: true, appeal_document_type: 侵权内容投诉, evidence: [差评截图, 权利归属或侵权说明, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D4, name: 广告引流, description: 评价含广告、联系方式或引导至其他商户的信息。, appealable: true, appeal_document_type: 广告引流投诉, evidence: [差评截图, 广告内容标注], limits: {use_platform_limits: true}}\n  - {id: D5, name: 无关内容, description: 评价内容与本店产品、服务或交易无关。, appealable: true, appeal_document_type: 无关内容投诉, evidence: [差评截图, 订单信息, 无关说明], limits: {use_platform_limits: true}}\n  - {id: D6, name: 错评错点, description: 用户误评至本店或描述的是其他门店/消费点。, appealable: true, appeal_document_type: 错评错点投诉, evidence: [差评截图, 门店信息比对, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D7, name: 同行刷评, description: 有明确依据显示评价来自同行或竞争主体。, appealable: true, appeal_document_type: 同行刷评投诉, evidence: [差评截图, 利益关联依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D8, name: 员工差评, description: 有明确依据显示评价来自本店员工或离职员工。, appealable: true, appeal_document_type: 员工差评投诉, evidence: [差评截图, 员工关系依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D9, name: 热点事件攻击, description: 借公共热点事件对门店实施无关攻击或引战。, appealable: true, appeal_document_type: 热点事件攻击投诉, evidence: [差评截图, 无关或攻击内容说明], limits: {use_platform_limits: true}}\n  - {id: D10, name: 批量差评, description: 存在同一主体或关联主体短期批量发布相似差评的证据。, appealable: true, appeal_document_type: 批量差评投诉, evidence: [当前差评截图, 多条相似差评截图, 时间或关联说明], limits: {use_platform_limits: true}}\n  - {id: D11, name: 恶意勒索, description: 用户以差评为条件索要退款、补偿或其他不当利益。, appealable: true, appeal_document_type: 恶意勒索投诉, evidence: [差评截图, 沟通记录, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D12, name: 其他, description: 不属于已列明投诉类型；通常不支持投诉，除非有平台认可的明确依据。, appealable: false, appeal_document_type: 不生成申诉文案，说明不符合现有投诉类型或证据不足, evidence: [], limits: {use_platform_limits: true}}\nlimits:\n  complaint_reason_min_chars: 30\n  images: {formats: [JPG, JPEG, PNG], single_file_max_size: <5MB, max_count: 5}\n  videos: {single_file_max_size: <=60MB, max_count: 5}\n", "guidance": "", "assetIds": [], "categories": []}'::jsonb);
