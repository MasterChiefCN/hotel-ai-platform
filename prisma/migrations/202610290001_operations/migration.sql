-- AlterTable
ALTER TABLE "VisualCreation" ADD COLUMN     "sourceOperationRevisionId" UUID;

-- CreateTable
CREATE TABLE "OperationsProfile" (
    "userId" UUID NOT NULL,
    "encryptedFacts" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "OperationsProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "OperationNode" (
    "id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "month" INTEGER,
    "day" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "OperationNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperationTemplate" (
    "id" UUID NOT NULL,
    "scene" VARCHAR(20) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "draft" JSONB,
    "currentVersionId" UUID,

    CONSTRAINT "OperationTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperationTemplateVersion" (
    "id" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperationTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperationCreation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "scene" VARCHAR(20) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "OperationCreation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperationRevision" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "creationId" UUID NOT NULL,
    "parentId" UUID,
    "requestId" UUID,
    "templateVersionId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "source" VARCHAR(10) NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "encryptedSnapshot" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperationRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OperationTemplate_scene_key" ON "OperationTemplate"("scene");

-- CreateIndex
CREATE UNIQUE INDEX "OperationTemplate_currentVersionId_key" ON "OperationTemplate"("currentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "OperationTemplate_currentVersionId_id_key" ON "OperationTemplate"("currentVersionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "OperationTemplateVersion_templateId_version_key" ON "OperationTemplateVersion"("templateId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "OperationTemplateVersion_id_templateId_key" ON "OperationTemplateVersion"("id", "templateId");

-- CreateIndex
CREATE INDEX "OperationCreation_userId_deletedAt_updatedAt_idx" ON "OperationCreation"("userId", "deletedAt", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "OperationCreation_id_userId_key" ON "OperationCreation"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OperationRevision_requestId_key" ON "OperationRevision"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "OperationRevision_creationId_sequence_key" ON "OperationRevision"("creationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "OperationRevision_userId_idempotencyKey_key" ON "OperationRevision"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "OperationRevision_id_userId_key" ON "OperationRevision"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OperationRevision_id_creationId_userId_key" ON "OperationRevision"("id", "creationId", "userId");

-- AddForeignKey
ALTER TABLE "OperationsProfile" ADD CONSTRAINT "OperationsProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationTemplate" ADD CONSTRAINT "OperationTemplate_currentVersionId_id_fkey" FOREIGN KEY ("currentVersionId", "id") REFERENCES "OperationTemplateVersion"("id", "templateId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationTemplateVersion" ADD CONSTRAINT "OperationTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "OperationTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationCreation" ADD CONSTRAINT "OperationCreation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationRevision" ADD CONSTRAINT "OperationRevision_creationId_userId_fkey" FOREIGN KEY ("creationId", "userId") REFERENCES "OperationCreation"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationRevision" ADD CONSTRAINT "OperationRevision_parentId_creationId_userId_fkey" FOREIGN KEY ("parentId", "creationId", "userId") REFERENCES "OperationRevision"("id", "creationId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationRevision" ADD CONSTRAINT "OperationRevision_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "OperationTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 作品/请求/来源图的归属与不可变历史由数据库再次约束。
ALTER TABLE "OperationRevision" ADD CONSTRAINT operation_request_owner FOREIGN KEY ("requestId","userId") REFERENCES "AiRequest"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "VisualCreation" ADD CONSTRAINT visual_operation_source_owner FOREIGN KEY ("sourceOperationRevisionId","userId") REFERENCES "OperationRevision"(id,"userId") ON DELETE RESTRICT;
ALTER TABLE "OperationsProfile" ADD CONSTRAINT operations_profile_valid CHECK (revision>0 AND length("encryptedFacts")>0);
ALTER TABLE "OperationNode" ADD CONSTRAINT operations_node_valid CHECK (revision>0 AND sort BETWEEN 0 AND 1000 AND length(trim(name)) BETWEEN 1 AND 40 AND ((month IS NULL AND day IS NULL) OR (month IS NOT NULL AND day IS NOT NULL AND month BETWEEN 1 AND 12 AND day BETWEEN 1 AND 31 AND EXTRACT(MONTH FROM make_date(2000,month,day))=month)));
ALTER TABLE "OperationTemplate" ADD CONSTRAINT operations_template_valid CHECK (scene IN ('marketing','xiaohongshu','video','private','live','free') AND revision>0 AND sort BETWEEN 0 AND 1000);
ALTER TABLE "OperationTemplateVersion" ADD CONSTRAINT operations_config_valid CHECK (version>0 AND jsonb_typeof(config)='object' AND config ?& ARRAY['name','description','prompt','fields','sections','styles','defaultStyle','defaultModelId'] AND length(config->>'name') BETWEEN 1 AND 80 AND length(config->>'prompt') BETWEEN 1 AND 2000 AND jsonb_typeof(config->'fields')='array' AND jsonb_array_length(config->'fields') BETWEEN 1 AND 8 AND jsonb_typeof(config->'sections')='array' AND jsonb_array_length(config->'sections') BETWEEN 1 AND 8 AND (config->'styles') ? (config->>'defaultStyle'));
ALTER TABLE "OperationCreation" ADD CONSTRAINT operations_creation_valid CHECK (length(trim(title)) BETWEEN 1 AND 120 AND scene IN ('marketing','xiaohongshu','video','private','live','free'));
ALTER TABLE "OperationRevision" ADD CONSTRAINT operations_revision_valid CHECK (sequence>0 AND "parentId" IS DISTINCT FROM id AND length("encryptedSnapshot")>0 AND ((source='AI' AND "requestId" IS NOT NULL AND action IN ('generate','refine','storyboard')) OR (source='EDIT' AND "requestId" IS NULL AND "parentId" IS NOT NULL AND action='edit')));
CREATE TRIGGER operations_version_immutable BEFORE UPDATE OR DELETE ON "OperationTemplateVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER operations_revision_immutable BEFORE UPDATE OR DELETE ON "OperationRevision" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER operations_creation_preserved BEFORE DELETE ON "OperationCreation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER operations_template_preserved BEFORE DELETE ON "OperationTemplate" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION operations_creation_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW."userId",NEW.scene,NEW."createdAt") IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.scene,OLD."createdAt") OR (OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt") THEN RAISE EXCEPTION 'operations creation identity is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER operations_creation_identity BEFORE UPDATE ON "OperationCreation" FOR EACH ROW EXECUTE FUNCTION operations_creation_identity();
CREATE FUNCTION operations_template_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW.scene) IS DISTINCT FROM ROW(OLD.id,OLD.scene) THEN RAISE EXCEPTION 'operations template identity is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER operations_template_identity BEFORE UPDATE ON "OperationTemplate" FOR EACH ROW EXECUTE FUNCTION operations_template_identity();
CREATE FUNCTION operations_revision_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "OperationCreation" c JOIN "OperationTemplateVersion" v ON v.id=NEW."templateVersionId" JOIN "OperationTemplate" t ON t.id=v."templateId" WHERE c.id=NEW."creationId" AND c."userId"=NEW."userId" AND c."deletedAt" IS NULL AND c.scene=t.scene) THEN RAISE EXCEPTION 'operations revision scope mismatch'; END IF;
 IF NEW.source='AI' AND NOT EXISTS (SELECT 1 FROM "AiRequest" r JOIN "PlatformModel" m ON m.id=r."platformModelId" WHERE r.id=NEW."requestId" AND r."userId"=NEW."userId" AND r."idempotencyKey"=NEW."idempotencyKey"::text AND m.kind='text') THEN RAISE EXCEPTION 'operations request mismatch'; END IF;
 IF NEW."parentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "OperationRevision" p WHERE p.id=NEW."parentId" AND p."creationId"=NEW."creationId" AND p."userId"=NEW."userId" AND p.sequence<NEW.sequence) THEN RAISE EXCEPTION 'operations parent mismatch'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER operations_revision_scope BEFORE INSERT ON "OperationRevision" FOR EACH ROW EXECUTE FUNCTION operations_revision_scope();
CREATE FUNCTION visual_operation_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW."sourceOperationRevisionId" IS DISTINCT FROM OLD."sourceOperationRevisionId" THEN RAISE EXCEPTION 'operations source is immutable'; END IF;
 IF TG_OP='INSERT' AND NEW."sourceOperationRevisionId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "OperationRevision" r JOIN "OperationCreation" c ON c.id=r."creationId" LEFT JOIN "AiRequest" a ON a.id=r."requestId" WHERE r.id=NEW."sourceOperationRevisionId" AND r."userId"=NEW."userId" AND c."deletedAt" IS NULL AND (r.source='EDIT' OR a.status='SUCCEEDED')) THEN RAISE EXCEPTION 'operations source unavailable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER visual_operation_source BEFORE INSERT OR UPDATE ON "VisualCreation" FOR EACH ROW EXECUTE FUNCTION visual_operation_source();

INSERT INTO "OperationTemplate" (id,scene,sort) VALUES ('30000000-0000-4000-8000-000000000001','marketing',0);
INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config) VALUES ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',1,'{"name":"营销活动","description":"节日、周末与本地活动","prompt":"为酒店从业者生成可直接编辑使用的营销活动。主题方案 · 推广节奏 · 执行清单。只输出所选平台版本，不伪造用户亲身体验。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"goal","label":"活动目标","required":false},{"key":"period","label":"活动时间","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"product","label":"已有产品与权益","required":false},{"key":"budget","label":"活动执行预算（可选）","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["活动定位","目标客群","活动设计","宣传渠道","执行清单","待确认事项"],"styles":["自然可信","简洁直接","温暖亲切"],"defaultStyle":"自然可信","defaultModelId":null}'::jsonb);
UPDATE "OperationTemplate" SET "currentVersionId"='40000000-0000-4000-8000-000000000001' WHERE id='30000000-0000-4000-8000-000000000001';

INSERT INTO "OperationTemplate" (id,scene,sort) VALUES ('30000000-0000-4000-8000-000000000002','xiaohongshu',1);
INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config) VALUES ('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002',1,'{"name":"小红书文案","description":"围绕真实卖点做种草","prompt":"为酒店从业者生成可直接编辑使用的小红书文案。标题 · 正文 · 话题 · 配图建议。只输出所选平台版本，不伪造用户亲身体验。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["标题","正文","话题标签"],"styles":["自然可信","简洁直接","温暖亲切"],"defaultStyle":"自然可信","defaultModelId":null}'::jsonb);
UPDATE "OperationTemplate" SET "currentVersionId"='40000000-0000-4000-8000-000000000002' WHERE id='30000000-0000-4000-8000-000000000002';

INSERT INTO "OperationTemplate" (id,scene,sort) VALUES ('30000000-0000-4000-8000-000000000003','video',2);
INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config) VALUES ('40000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003',1,'{"name":"短视频脚本","description":"让内容更适合拍摄","prompt":"为酒店从业者生成可直接编辑使用的短视频脚本。开场钩子 · 口播 · 拍摄分镜。只输出所选平台版本，不伪造用户亲身体验。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["前3秒开场","口播正文","结尾引导"],"styles":["自然可信","简洁直接","温暖亲切"],"defaultStyle":"自然可信","defaultModelId":null}'::jsonb);
UPDATE "OperationTemplate" SET "currentVersionId"='40000000-0000-4000-8000-000000000003' WHERE id='30000000-0000-4000-8000-000000000003';

INSERT INTO "OperationTemplate" (id,scene,sort) VALUES ('30000000-0000-4000-8000-000000000004','private',3);
INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config) VALUES ('40000000-0000-4000-8000-000000000004','30000000-0000-4000-8000-000000000004',1,'{"name":"私域社群","description":"与会员和老客保持联系","prompt":"为酒店从业者生成可直接编辑使用的私域社群。朋友圈 · 社群 · 老客激活。只输出所选平台版本，不伪造用户亲身体验。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["发布文案","行动引导"],"styles":["自然可信","简洁直接","温暖亲切"],"defaultStyle":"自然可信","defaultModelId":null}'::jsonb);
UPDATE "OperationTemplate" SET "currentVersionId"='40000000-0000-4000-8000-000000000004' WHERE id='30000000-0000-4000-8000-000000000004';

INSERT INTO "OperationTemplate" (id,scene,sort) VALUES ('30000000-0000-4000-8000-000000000005','live',4);
INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config) VALUES ('40000000-0000-4000-8000-000000000005','30000000-0000-4000-8000-000000000005',1,'{"name":"直播话术","description":"把房型和套餐讲清楚","prompt":"为酒店从业者生成可直接编辑使用的直播话术。开场 · 卖点 · 互动 · 收尾。只输出所选平台版本，不伪造用户亲身体验。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["开场","卖点讲解","互动","下单引导","常见问答","收尾"],"styles":["自然可信","简洁直接","温暖亲切"],"defaultStyle":"自然可信","defaultModelId":null}'::jsonb);
UPDATE "OperationTemplate" SET "currentVersionId"='40000000-0000-4000-8000-000000000005' WHERE id='30000000-0000-4000-8000-000000000005';

INSERT INTO "OperationTemplate" (id,scene,sort) VALUES ('30000000-0000-4000-8000-000000000006','free',5);
INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config) VALUES ('40000000-0000-4000-8000-000000000006','30000000-0000-4000-8000-000000000006',1,'{"name":"自由文案","description":"从你的需求直接开始","prompt":"为酒店从业者生成可直接编辑使用的自由文案。品牌介绍 · 服务说明 · 日常内容。只输出所选平台版本，不伪造用户亲身体验。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["正文"],"styles":["自然可信","简洁直接","温暖亲切"],"defaultStyle":"自然可信","defaultModelId":null}'::jsonb);
UPDATE "OperationTemplate" SET "currentVersionId"='40000000-0000-4000-8000-000000000006' WHERE id='30000000-0000-4000-8000-000000000006';

INSERT INTO "OperationNode" (id,name,description,month,day,sort) VALUES ('50000000-0000-4000-8000-000000000001','双11','围绕真实套餐安排推广',11,11,0);

INSERT INTO "OperationNode" (id,name,description,month,day,sort) VALUES ('50000000-0000-4000-8000-000000000002','冬季营销','暖冬入住与季节性内容',NULL,NULL,1);

INSERT INTO "OperationNode" (id,name,description,month,day,sort) VALUES ('50000000-0000-4000-8000-000000000003','跨年','新年主题与推广计划',12,31,2);

INSERT INTO "OperationNode" (id,name,description,month,day,sort) VALUES ('50000000-0000-4000-8000-000000000004','元旦','新年酒店内容与活动',1,1,3);
