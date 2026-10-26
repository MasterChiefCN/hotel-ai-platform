-- CreateTable
CREATE TABLE "VisualTemplate" (
    "id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "scene" VARCHAR(10) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "draft" JSONB,
    "currentVersionId" UUID,

    CONSTRAINT "VisualTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisualTemplateVersion" (
    "id" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisualTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisualCreation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "scene" VARCHAR(10) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisualCreation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisualRevision" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "creationId" UUID NOT NULL,
    "parentId" UUID,
    "requestId" UUID NOT NULL,
    "templateVersionId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "encryptedForm" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisualRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VisualTemplate_key_key" ON "VisualTemplate"("key");

-- CreateIndex
CREATE UNIQUE INDEX "VisualTemplate_currentVersionId_key" ON "VisualTemplate"("currentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "VisualTemplate_currentVersionId_id_key" ON "VisualTemplate"("currentVersionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "VisualTemplateVersion_templateId_version_key" ON "VisualTemplateVersion"("templateId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "VisualTemplateVersion_id_templateId_key" ON "VisualTemplateVersion"("id", "templateId");

-- CreateIndex
CREATE INDEX "VisualCreation_userId_updatedAt_idx" ON "VisualCreation"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VisualCreation_id_userId_key" ON "VisualCreation"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "VisualRevision_requestId_key" ON "VisualRevision"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "VisualRevision_creationId_sequence_key" ON "VisualRevision"("creationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "VisualRevision_requestId_userId_key" ON "VisualRevision"("requestId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "VisualRevision_id_creationId_userId_key" ON "VisualRevision"("id", "creationId", "userId");

-- AddForeignKey
ALTER TABLE "VisualTemplate" ADD CONSTRAINT "VisualTemplate_currentVersionId_id_fkey" FOREIGN KEY ("currentVersionId", "id") REFERENCES "VisualTemplateVersion"("id", "templateId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualTemplateVersion" ADD CONSTRAINT "VisualTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "VisualTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualCreation" ADD CONSTRAINT "VisualCreation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualRevision" ADD CONSTRAINT "VisualRevision_creationId_userId_fkey" FOREIGN KEY ("creationId", "userId") REFERENCES "VisualCreation"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualRevision" ADD CONSTRAINT "VisualRevision_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualRevision" ADD CONSTRAINT "VisualRevision_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "VisualTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisualRevision" ADD CONSTRAINT "VisualRevision_parentId_creationId_userId_fkey" FOREIGN KEY ("parentId", "creationId", "userId") REFERENCES "VisualRevision"("id", "creationId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Product constraints complement the application validators.
ALTER TABLE "VisualTemplate" ADD CONSTRAINT "visual_template_scope" CHECK (scene IN ('room','food','promo','free') AND revision > 0 AND sort BETWEEN 0 AND 1000);
ALTER TABLE "VisualTemplateVersion" ADD CONSTRAINT "visual_template_config" CHECK (version > 0 AND jsonb_typeof(config) = 'object' AND config ?& ARRAY['name','description','prompt','styles','defaultStyle','defaultModelId'] AND jsonb_typeof(config->'styles') = 'array' AND jsonb_array_length(config->'styles') BETWEEN 1 AND 8 AND jsonb_typeof(config->'name') = 'string' AND jsonb_typeof(config->'prompt') = 'string' AND length(config->>'name') BETWEEN 1 AND 80 AND length(config->>'prompt') BETWEEN 1 AND 3000 AND (config->'styles') ? (config->>'defaultStyle'));
ALTER TABLE "VisualCreation" ADD CONSTRAINT "visual_creation_valid" CHECK (scene IN ('room','food','promo','free') AND length(trim(title)) BETWEEN 1 AND 120);
ALTER TABLE "VisualRevision" ADD CONSTRAINT "visual_revision_valid" CHECK (sequence > 0 AND "parentId" IS DISTINCT FROM id AND length("encryptedForm") > 0);
CREATE TRIGGER visual_version_immutable BEFORE UPDATE OR DELETE ON "VisualTemplateVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER visual_revision_immutable BEFORE UPDATE OR DELETE ON "VisualRevision" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER visual_creation_preserved BEFORE DELETE ON "VisualCreation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER visual_template_preserved BEFORE DELETE ON "VisualTemplate" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE FUNCTION visual_creation_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.scene,NEW."createdAt") IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.scene,OLD."createdAt") THEN RAISE EXCEPTION 'visual creation identity is immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER visual_creation_identity BEFORE UPDATE ON "VisualCreation" FOR EACH ROW EXECUTE FUNCTION visual_creation_identity();
CREATE FUNCTION visual_template_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW.key,NEW.scene) IS DISTINCT FROM ROW(OLD.id,OLD.key,OLD.scene) THEN RAISE EXCEPTION 'visual template identity is immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER visual_template_identity BEFORE UPDATE ON "VisualTemplate" FOR EACH ROW EXECUTE FUNCTION visual_template_identity();
CREATE FUNCTION visual_revision_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "VisualCreation" c
    JOIN "VisualTemplateVersion" v ON v.id=NEW."templateVersionId"
    JOIN "VisualTemplate" t ON t.id=v."templateId"
    JOIN "AiRequest" r ON r.id=NEW."requestId" AND r."userId"=NEW."userId"
    JOIN "PlatformModel" m ON m.id=r."platformModelId"
    WHERE c.id=NEW."creationId" AND c."userId"=NEW."userId" AND c.scene=t.scene AND m.kind='image-generation'
  ) THEN RAISE EXCEPTION 'visual revision scope mismatch'; END IF;
  IF NEW."parentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "VisualRevision" p WHERE p.id=NEW."parentId" AND p."creationId"=NEW."creationId" AND p."userId"=NEW."userId" AND p.sequence < NEW.sequence) THEN RAISE EXCEPTION 'invalid visual parent'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER visual_revision_scope BEFORE INSERT ON "VisualRevision" FOR EACH ROW EXECUTE FUNCTION visual_revision_scope();
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000001'::uuid,'room-guest','room',0);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000001'::uuid,'10000000-0000-4000-8000-000000000001'::uuid,1,'{"name":"客房","description":"改善客房采光与床品质感","prompt":"优化真实酒店客房展示图片，保持自然可信的摄影质感。","styles":["自然通透","柔和暖光","干净明亮"],"defaultStyle":"自然通透","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000001'::uuid WHERE key='room-guest';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000002'::uuid,'room-lobby','room',1);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000002'::uuid,'10000000-0000-4000-8000-000000000002'::uuid,1,'{"name":"大堂","description":"呈现整洁、舒适的公共空间","prompt":"优化酒店大堂照片，改善曝光、清晰度和空间层次。","styles":["自然通透","柔和暖光","干净明亮"],"defaultStyle":"自然通透","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000002'::uuid WHERE key='room-lobby';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000003'::uuid,'room-facade','room',2);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000003'::uuid,'10000000-0000-4000-8000-000000000003'::uuid,1,'{"name":"门头","description":"改善门头曝光与透视","prompt":"优化酒店门头照片，突出原有招牌与入口，不改写招牌文字。","styles":["自然通透","柔和暖光","干净明亮"],"defaultStyle":"自然通透","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000003'::uuid WHERE key='room-facade';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000004'::uuid,'food-dish','food',3);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000004'::uuid,'10000000-0000-4000-8000-000000000004'::uuid,1,'{"name":"菜品","description":"突出食材与专业摆盘","prompt":"优化真实餐饮菜品照片，改善食材细节、自然光影与色彩。","styles":["写实鲜明","精致摄影","自然清新"],"defaultStyle":"写实鲜明","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000004'::uuid WHERE key='food-dish';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000005'::uuid,'food-meal','food',4);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000005'::uuid,'10000000-0000-4000-8000-000000000005'::uuid,1,'{"name":"套餐","description":"展示真实菜品组合","prompt":"制作餐饮套餐展示图，忠实保留用户提供的真实菜品与组合。","styles":["写实鲜明","精致摄影","自然清新"],"defaultStyle":"写实鲜明","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000005'::uuid WHERE key='food-meal';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000006'::uuid,'food-space','food',5);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000006'::uuid,'10000000-0000-4000-8000-000000000006'::uuid,1,'{"name":"餐厅环境","description":"改善餐厅采光与展示质感","prompt":"优化真实餐厅环境照片，保留原有空间、桌椅和设施。","styles":["写实鲜明","精致摄影","自然清新"],"defaultStyle":"写实鲜明","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000006'::uuid WHERE key='food-space';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000007'::uuid,'promo-activity','promo',6);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000007'::uuid,'10000000-0000-4000-8000-000000000007'::uuid,1,'{"name":"活动","description":"围绕主题制作宣传图片","prompt":"根据活动主题设计酒店宣传图片，构图清晰、商业视觉克制，文字与主体层次明确。","styles":["简约高级","节日氛围","品牌视觉"],"defaultStyle":"简约高级","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000007'::uuid WHERE key='promo-activity';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000008'::uuid,'promo-festival','promo',7);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000008'::uuid,'10000000-0000-4000-8000-000000000008'::uuid,1,'{"name":"节日","description":"制作节日营销视觉","prompt":"根据用户指定节日与主题设计酒店餐饮营销图片，不自行编造活动信息。","styles":["简约高级","节日氛围","品牌视觉"],"defaultStyle":"简约高级","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000008'::uuid WHERE key='promo-festival';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000009'::uuid,'promo-brand','promo',8);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000009'::uuid,'10000000-0000-4000-8000-000000000009'::uuid,1,'{"name":"品牌","description":"呈现统一品牌视觉","prompt":"根据用户主题与素材制作品牌宣传图片，尊重参考图中的标志与已有文字。","styles":["简约高级","节日氛围","品牌视觉"],"defaultStyle":"简约高级","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000009'::uuid WHERE key='promo-brand';
INSERT INTO "VisualTemplate" (id,key,scene,sort) VALUES ('10000000-0000-4000-8000-000000000010'::uuid,'free-general','free',9);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ('20000000-0000-4000-8000-000000000010'::uuid,'10000000-0000-4000-8000-000000000010'::uuid,1,'{"name":"自由创作","description":"描述画面，开始自由创作","prompt":"根据用户描述生成高质量图片，尊重用户指定的主体、内容与参考图。","styles":["自然写实","商业摄影","创意艺术"],"defaultStyle":"自然写实","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000010'::uuid WHERE key='free-general';
