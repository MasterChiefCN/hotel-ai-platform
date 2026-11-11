-- 保留餐饮两类、营销三类；具体操作作为类下卡片，旧发布版本和作品引用不改写。
ALTER TABLE "VisualTemplateVersion" ADD CONSTRAINT "visual_reference_mode"
  CHECK (NOT (config ? 'referenceMode') OR
    (jsonb_typeof(config->'referenceMode') = 'string' AND config->>'referenceMode' IN ('primary','compose')));
ALTER TABLE "VisualTemplate" ADD CONSTRAINT "visual_draft_reference_mode"
  CHECK (draft IS NULL OR NOT (draft ? 'referenceMode') OR
    (jsonb_typeof(draft->'referenceMode') = 'string' AND draft->>'referenceMode' IN ('primary','compose')));

WITH cards(n, key, scene, category, name, description, prompt, compose) AS (VALUES
  (301,'food-background','food','餐品','更换菜品背景','上传一张菜品照片，做成带完整布景的餐品商品链接主图，保留原菜品与盘子','根据单张菜品实拍制作可直接用于餐品商品链接的商业主图，不要求另传背景图。保留真实食材、份量、盛器、主体比例和拍摄角度，按用户要求设计完整台面、背景、少量餐具织物等合适配衬及专业布光，让画面有层次和留白。不要只换纯色底、空台面或远处墙面；不要新增其他菜品或把布景道具表达为套餐赠品。统一透视、色温与接触阴影，餐品自然融入场景。若另传参考背景，按用户指定用途理解。未提供的价格、促销信息和文字均不自行添加。',false),
  (302,'food-plate','food','餐品','更换盘子餐具','把菜品的盘子换成指定款式，菜品食材和份量不变','根据用户要求更换盛器的形状、颜色或材质，保留原菜品的食材、份量、形态和摆放关系。重新匹配盘沿遮挡、接触阴影与反射，餐盘边缘完整自然，背景与拍摄角度不动。',false),
  (303,'food-meal-compose','food','餐品','多图合成套餐','把上传的多张菜品图合成一张套餐照片，每道菜都保留','逐张识别上传图片中的真实菜品，把所有指定菜品放入同一套餐画面，统一摆放尺度、透视、光源、色温与桌面。每道菜只出现一次，保留食材、份量和器皿特征，不遗漏、不虚构额外菜品；形成自然的一次拍摄效果。',true),
  (304,'food-photo','food','餐品','专业摄影精修','把菜品照片修出专业美食摄影的质感，食材与份量不变','优化菜品照片的布光、白平衡、层次、清晰度和食物真实质感，修正手机拍摄的偏色与生硬高光。保留原图视角、盛器、食材和份量，避免塑料感、过度锐化、虚构热气和夸张饱和度。',false),
  (305,'food-remove','food','餐品','去除指定物品','按我补充的要求去掉整张图中指定的物品，其他内容不动','只去除用户明确指定的物品，作用范围可以是整张餐品或餐饮环境图片。按周围真实纹理、透视、光影补齐遮挡处，不擅自删除未指定的菜品、餐具、家具或文字，保持原画幅与拍摄视角。',false),
  (306,'dining-light','food','环境','餐厅补光校色','提亮餐厅暗部，修正偏黄偏绿，保留原来的灯光氛围','针对餐厅、包厢或自助餐区照片平衡明暗，恢复窗边高光和室内暗部，修正偏黄偏绿的白平衡。保持原灯光氛围、装修、桌椅摆位、固定设施、招牌及窗景，不扩大空间。',false),
  (307,'dining-table','food','环境','餐桌摆台整理','整理歪斜餐具、餐巾、桌布和座椅，让餐桌摆台更整齐','整理原图已有餐桌摆台，摆正歪斜的餐具、餐巾、桌布和座椅，修整明显褶皱与使用痕迹。保留原有摆台数量、款式和餐厅装修，不新增酒水、菜品或服务设施，视角和画幅保持不变。',false),
  (308,'dining-people','food','环境','去除无关人员','去掉指定顾客、服务员或路人，餐厅布置保持原样','根据用户描述去除指定人员，未指定范围时去除画面中的无关顾客、服务员和路人。被遮挡的桌椅、地面、墙面和摆台按原材质及透视自然补齐，保留餐厅装修和设施，不改变拍摄角度。',false),
  (309,'dining-reflection','food','环境','玻璃桌面去反光','减弱玻璃和桌面上刺眼的反光，保留正常材质质感','减弱餐厅玻璃隔断、玻璃窗和桌面上过曝刺眼的反光，恢复可辨认的材质与细节。保留合理的透明度、光泽和环境映射，避免抹成平面或改变玻璃后方的空间，其他陈设保持原样。',false),
  (310,'dining-atmosphere','food','环境','调整用餐氛围','按我的要求调整明亮早餐或暖光晚餐氛围，装修家具不变','按照用户指定的用餐氛围调整光线、色温和整体明暗关系，可表现明亮早餐或暖光晚餐。保留餐厅装修、桌椅、固定设施和原拍摄角度，不擅自增加鲜花、蜡烛、餐品或不存在的景观。',false),
  (311,'promo-room-offer','promo','活动海报','客房促销','用酒店客房素材和我提供的优惠内容制作客房促销海报','制作酒店客房促销海报，突出真实房型照片与用户提供的优惠信息，标题、价格、适用日期及预订方式按原文排版。保留照片中客房实际布局与设施，不编造折扣、房型权益或星级。',false),
  (312,'promo-meal-offer','promo','活动海报','餐饮套餐促销','用菜品素材和我提供的套餐内容制作餐饮促销海报','制作餐饮套餐促销海报，突出用户指定套餐和真实菜品素材，安排清晰的主图、套餐名称、价格和使用条件。只展示已提供的菜品及权益，不擅自增加酒水、人数、折扣或赠品。',false),
  (313,'promo-anniversary','promo','活动海报','开业店庆','根据我提供的开业或周年庆活动信息制作宣传海报','围绕用户提供的酒店开业或周年庆主题制作宣传海报，建立清晰的主题、活动内容和时间信息层级。酒店名称、周年数字、日期和优惠严格使用用户原文，不虚构开业时间、荣誉或促销条件。',false),
  (314,'promo-wedding','promo','活动海报','婚宴宣传','用真实场地素材和我提供的婚宴服务信息制作宣传海报','制作酒店婚宴宣传海报，突出真实宴会厅或用户提供的婚礼布置素材，按指定内容展示服务与套餐。场地容量、层高、价格、桌数和赠送权益仅使用用户提供的信息，不凭空扩大宴会空间。',false),
  (315,'promo-meeting','promo','活动海报','会议会务宣传','用会议室素材和我提供的会务服务内容制作宣传海报','制作酒店会议会务宣传海报，突出真实会场、设施及用户提供的会务服务，合理安排场景照片和信息层级。不编造容纳人数、会议设备、价格、免费时长或配套服务，标志和文字按原文保留。',false),
  (316,'festival-offer','promo','节日营销','节日优惠促销','根据指定节日和我提供的优惠信息制作节日促销海报','结合用户指定节日设计促销海报，用适量节日元素衬托酒店真实素材，突出用户提供的优惠信息。节日名称、活动日期、价格与规则按原文呈现，不自行推断年份、假期安排或折扣。',false),
  (317,'festival-meal','promo','节日营销','节日限定套餐','用指定节日、菜品素材和套餐信息制作限定套餐宣传图','为用户指定节日制作餐饮限定套餐宣传图，围绕已提供的菜品素材设计节日视觉与套餐信息。保留真实菜品特征，只使用用户提供的套餐名称、价格、供应时间及预订条件，不虚构限定权益。',false),
  (318,'festival-stay','promo','节日营销','节日主题入住宣传','用客房素材和我提供的入住权益制作节日主题宣传图','制作指定节日的主题入住宣传图，突出真实客房和用户提供的入住体验、适用日期与权益。节日装饰仅作为海报设计元素，不把不存在的房间布置、景观、礼品或服务表现为真实酒店设施。',false),
  (319,'brand-image','promo','品牌宣传','酒店整体形象','用酒店素材制作统一品牌风格的整体形象宣传图','根据用户提供的酒店名称、品牌风格和实景素材制作酒店整体形象宣传图，构建统一的色彩、留白和视觉层级。保留真实建筑及空间特征，Logo 按上传原样使用，不编造星级、奖项、地址或品牌口号。',false),
  (320,'brand-facilities','promo','品牌宣传','特色设施展示','用真实设施照片展示酒店的特色设施和配套','围绕用户指定的酒店特色设施制作品牌展示图，优先使用实际上传的设施照片，安排清晰的主次关系和简洁说明。保留设施原貌与实际规模，不添加不存在的泳池、健身房、景观或其他配套。',false),
  (321,'brand-service','promo','品牌宣传','服务亮点展示','根据我提供的实际服务内容制作酒店服务亮点宣传图','把用户提供的真实酒店服务整理为视觉清晰的品牌宣传图，可结合用户指定照片和简洁图形组织信息。服务名称、时段、收费或免费条件按原文保留，不编造接送、管家、早餐或其他服务承诺。',false),
  (322,'brand-collage','promo','品牌宣传','酒店多图组合宣传','把上传的酒店多张实景图组合成统一品牌风格的宣传图','将用户上传的多张酒店实景照片组合为一张品牌宣传图，各张指定照片均需参与，按主体与细节组织清晰版式。保持每张照片内部真实空间、设施和建筑关系，不把不同空间伪造成同一房间，统一色彩和品牌风格。',true)
), heads AS (
  INSERT INTO "VisualTemplate" (id,"key",scene,sort)
  SELECT ('10000000-0000-4000-8000-000000000' || n::text)::uuid,key,scene,n - 301
  FROM cards
  RETURNING id,"key"
)
INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config)
SELECT ('20000000-0000-4000-8000-000000000' || c.n::text)::uuid,h.id,1,
  jsonb_build_object('name',c.name,'description',c.description,'prompt',c.prompt,'category',c.category,
    'styles',CASE WHEN c.scene='food' THEN jsonb_build_array('自然通透','干净明亮') ELSE jsonb_build_array('简约商务','品牌质感') END,
    'defaultStyle',CASE WHEN c.scene='food' THEN '自然通透' ELSE '简约商务' END,
    'defaultModelId',NULL,'referenceMode',CASE WHEN c.compose THEN 'compose' ELSE 'primary' END)
FROM cards c JOIN heads h ON h."key"=c.key;

UPDATE "VisualTemplate" t SET "currentVersionId"=v.id
FROM "VisualTemplateVersion" v
WHERE v."templateId"=t.id
  AND t.id BETWEEN '10000000-0000-4000-8000-000000000301'::uuid AND '10000000-0000-4000-8000-000000000322'::uuid;

-- 仅停用未被管理员修改的六张通用种子卡；旧版本、草稿、卡面和自定义配置全部保留。
UPDATE "VisualTemplate" t SET enabled=false,revision=t.revision+1
FROM "VisualTemplateVersion" v,"VisualTemplateVersion" seed,
  (VALUES ('food-dish','菜品'),('food-meal','菜品'),('food-space','室内环境'),
          ('promo-activity','活动海报'),('promo-festival','节日营销'),('promo-brand','品牌宣传')) m(key,category)
WHERE t."key"=m.key AND v.id=t."currentVersionId" AND seed."templateId"=t.id AND seed.version=1
  AND t.revision=2 AND t.draft IS NULL AND v.version=2
  AND v.config=seed.config || jsonb_build_object('category',m.category)
  AND NOT EXISTS (SELECT 1 FROM "VisualTemplateVersion" newer WHERE newer."templateId"=t.id AND newer.version>2);
