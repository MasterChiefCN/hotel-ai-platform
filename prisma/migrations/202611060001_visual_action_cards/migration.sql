-- 视图工厂改为动作卡片：八张修图卡按板块分组，替代原来按位置分的三张客房卡。
-- 停用只针对仍是内置第 1 版的模板；管理员发布过新版本或改过启停的卡片一律不动，历史创作继续用原版本。
-- 新卡片的 description 会原样预填进用户的创作描述框，所以写成用户自己会提的要求；保留范围由服务端统一附加，卡片提示词只写要改的部分。
INSERT INTO "VisualTemplate" (id,"key",scene,sort) VALUES
  ('10000000-0000-4000-8000-000000000101'::uuid,'room-daylight','room',0),
  ('10000000-0000-4000-8000-000000000102'::uuid,'room-bedding','room',1),
  ('10000000-0000-4000-8000-000000000103'::uuid,'room-tidy','room',2),
  ('10000000-0000-4000-8000-000000000104'::uuid,'lobby-floor','room',3),
  ('10000000-0000-4000-8000-000000000105'::uuid,'meeting-desk','room',4),
  ('10000000-0000-4000-8000-000000000106'::uuid,'meeting-night','room',5),
  ('10000000-0000-4000-8000-000000000107'::uuid,'facade-sky','room',6),
  ('10000000-0000-4000-8000-000000000108'::uuid,'facade-front','room',7);
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES
  ('20000000-0000-4000-8000-000000000101'::uuid,'10000000-0000-4000-8000-000000000101'::uuid,1,'{"name":"白天补光","description":"窗外过曝、室内发暗，把采光调均匀，家具布局不动","prompt":"针对客房实拍图做采光修正：压回窗外过曝的高光，提亮室内暗部，让窗景与室内的亮度差回到人眼在现场看到的关系，墙面、织物与木色的白平衡随之校正。","category":"客房","styles":["自然通透","干净明亮"],"defaultStyle":"自然通透","defaultModelId":null}'::jsonb),
  ('20000000-0000-4000-8000-000000000102'::uuid,'10000000-0000-4000-8000-000000000102'::uuid,1,'{"name":"床品铺平","description":"床品有褶皱和压痕，铺平整，房间其他细节不动","prompt":"只处理床面：把被套、床单与枕套的褶皱、凹陷和压痕整理平整，换成刚铺好的挺括状态，白色布草去灰去黄。床的尺寸、位置与床头陈设按原图保持。","category":"客房","styles":["干净明亮","自然通透"],"defaultStyle":"干净明亮","defaultModelId":null}'::jsonb),
  ('20000000-0000-4000-8000-000000000103'::uuid,'10000000-0000-4000-8000-000000000103'::uuid,1,'{"name":"去掉生活痕迹","description":"收走水杯、充电线和私人物品，其他陈设不动","prompt":"清掉画面里上一次使用留下的痕迹：水杯与饮料瓶、充电线和充电器、纸巾、拖鞋、个人用品、掀开的被角与摊开的行李。被遮挡的桌面和床面按原材质补齐，不新增物品。","category":"客房","styles":["干净明亮","自然通透"],"defaultStyle":"干净明亮","defaultModelId":null}'::jsonb),
  ('20000000-0000-4000-8000-000000000104'::uuid,'10000000-0000-4000-8000-000000000104'::uuid,1,'{"name":"压掉地面反光","description":"地面反光太重，压到正常亮度，石材颜色和纹理保留","prompt":"压掉大堂地面石材上过曝的反光带，恢复大理石本色与拼花纹理，减弱地面里天花灯带和门窗的倒影，地面整体亮度回到与墙面一致。","category":"大厅","styles":["自然通透","柔和暖光"],"defaultStyle":"自然通透","defaultModelId":null}'::jsonb),
  ('20000000-0000-4000-8000-000000000105'::uuid,'10000000-0000-4000-8000-000000000105'::uuid,1,'{"name":"桌面清空","description":"清掉桌上的水杯、文件和设备，恢复待客状态","prompt":"整理会议室桌面：收走水杯、矿泉水瓶、纸巾、纸笔、文件、手机与线缆，擦净白板上残留的字迹，让会议室回到可以直接接待下一场会议的状态。桌椅摆位与设备位置按原图。","category":"会议室","styles":["干净明亮","简约商务"],"defaultStyle":"干净明亮","defaultModelId":null}'::jsonb),
  ('20000000-0000-4000-8000-000000000106'::uuid,'10000000-0000-4000-8000-000000000106'::uuid,1,'{"name":"白天换夜景","description":"窗外白天换成城市夜景，室内灯光和布置不动","prompt":"本轮要改变的是窗外：把白天的窗外换成夜里的城市灯火，室内灯光的亮度与色温保持不动，桌面和椅面的反射随窗外略微转暗。不虚构可辨认的地标、楼宇名称或招牌文字。","category":"会议室","styles":["柔和暖光","夜景通透"],"defaultStyle":"柔和暖光","defaultModelId":null}'::jsonb),
  ('20000000-0000-4000-8000-000000000107'::uuid,'10000000-0000-4000-8000-000000000107'::uuid,1,'{"name":"天空修正","description":"天空灰蒙，换成通透蓝天，建筑颜色和阴影跟着统一","prompt":"把阴天灰白的天空换成通透蓝天与少量云层，建筑受光面、阴影方向和玻璃幕墙的反射跟随新天空统一，路面与绿化亮度回到正常，整体不偏向失真的高饱和。","category":"外立面","styles":["自然通透","干净明亮"],"defaultStyle":"自然通透","defaultModelId":null}'::jsonb),
  ('20000000-0000-4000-8000-000000000108'::uuid,'10000000-0000-4000-8000-000000000108'::uuid,1,'{"name":"门前清场","description":"去掉门口的车辆和行人，招牌文字不动","prompt":"清理门头画面：移走门口临时停靠的车辆、施工围挡、堆放的杂物与行人残影，被遮挡的入口、台阶和地面按原材质补齐。招牌内容、门头结构、路灯与绿化位置保持原图。","category":"外立面","styles":["自然通透","干净明亮"],"defaultStyle":"自然通透","defaultModelId":null}'::jsonb);
UPDATE "VisualTemplate" t
SET "currentVersionId" = v.id
FROM "VisualTemplateVersion" v
WHERE v."templateId" = t.id
  AND t."key" IN ('room-daylight','room-bedding','room-tidy','lobby-floor','meeting-desk','meeting-night','facade-sky','facade-front');
UPDATE "VisualTemplate" t
SET enabled = false, revision = t.revision + 1
WHERE t."key" IN ('room-guest','room-lobby','room-facade')
  AND t.revision = 1
  AND t.draft IS NULL
  AND t."currentVersionId" IN (SELECT id FROM "VisualTemplateVersion" WHERE version = 1)
  AND NOT EXISTS (SELECT 1 FROM "VisualTemplateVersion" v WHERE v."templateId" = t.id AND v.version > 1);
-- 餐饮与营销的内置卡片补上板块名，前台第 2 层的标签行才有内容；仍是内置第 1 版的才补，管理员发布过新版本的不动。
WITH tagged AS (
  INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config)
  SELECT ('20000000-0000-4000-8000-000000000' || lpad((row_number() OVER (ORDER BY t."sort") + 200)::text,3,'0'))::uuid,
         t."id",
         v."version" + 1,
         jsonb_set(v."config", '{category}', to_jsonb(m."category"))
  FROM (VALUES
    ('food-dish','菜品'),
    ('food-meal','菜品'),
    ('food-space','室内环境'),
    ('promo-activity','活动海报'),
    ('promo-festival','节日营销'),
    ('promo-brand','品牌宣传')) m("key","category")
  JOIN "VisualTemplate" t ON t."key" = m."key"
  JOIN "VisualTemplateVersion" v ON v."id" = t."currentVersionId"
  WHERE v."version" = 1
    AND t.revision = 1
    AND t.draft IS NULL
    AND NOT EXISTS (SELECT 1 FROM "VisualTemplateVersion" x WHERE x."templateId" = t."id" AND x."version" > 1)
  RETURNING "id","templateId"
)
UPDATE "VisualTemplate" t
SET "currentVersionId" = g."id", revision = t.revision + 1
FROM tagged g
WHERE t."id" = g."templateId";
