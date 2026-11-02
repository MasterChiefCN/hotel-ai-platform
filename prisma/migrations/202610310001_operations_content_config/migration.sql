-- 六个运营场景的内容配置改版：只调整段落结构、文案风格、卡片说明与生成提示词，
-- 表单字段保持不变，历史作品仍指向各自提交时的模板版本。
-- 只升级尚未发布自定义版本的初始模板；管理员已发布的配置和未发布草稿均保留。
WITH defaults(id,"templateId",version,config) AS (VALUES
('40000000-0000-4000-8000-000000000101','30000000-0000-4000-8000-000000000001',2,'{"name":"营销活动","description":"节日、周末与本地活动","prompt":"按酒店自身的规模、房型价格、设施与客群来定方案。玩法写清怎么做、面向谁、何时开始，不超过五条；权益没有的用「如酒店具备可考虑」。宣传排期分节前、节中、节后三段，每段说明做什么、发在哪个渠道。执行物料列清单并标注负责人与准备时限。不写提升曝光、增加客流、提前预热这类没有动作的话。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"goal","label":"活动目标","required":false},{"key":"period","label":"活动时间","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"product","label":"已有产品与权益","required":false},{"key":"budget","label":"活动执行预算（可选）","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["活动定位","目标客群","玩法与权益","宣传排期","执行物料"],"styles":["务实可执行","温暖亲切","热闹抓人","简洁直接"],"defaultStyle":"务实可执行","defaultModelId":null}'::jsonb),
('40000000-0000-4000-8000-000000000102','30000000-0000-4000-8000-000000000002',2,'{"name":"小红书文案","description":"围绕真实卖点做种草","prompt":"抓两三个真实卖点展开，不要整段罗列设施。酒店本身约占七分、城市周边约占三分，区位没写就不推断距离。标题不超过二十字并给三个备选，正文分三段，话题标签五到八个并含城市与场景词。不伪造入住体验。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["笔记标题","正文","话题标签","发布提示"],"styles":["真诚分享","闺蜜安利","克制高级","干货清单"],"defaultStyle":"真诚分享","defaultModelId":null}'::jsonb),
('40000000-0000-4000-8000-000000000103','30000000-0000-4000-8000-000000000003',2,'{"name":"短视频脚本","description":"让内容更适合拍摄","prompt":"开场三秒给一个具体画面或问题，不要用「大家好，今天带大家了解」。口播按每秒四到五个字配所选时长，短句能直接念，只写酒店现在拍得到的画面。结尾给一句自然的预订引导，不套模板腔。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["开场钩子","口播正文","结尾引导"],"styles":["口语自然","节奏明快","沉稳可信","轻松幽默"],"defaultStyle":"口语自然","defaultModelId":null}'::jsonb),
('40000000-0000-4000-8000-000000000104','30000000-0000-4000-8000-000000000004',2,'{"name":"私域社群","description":"与会员和老客保持联系","prompt":"按渠道定长度：朋友圈不超过一百二十字，社群可以分点，一对一先点明对象。先给有用信息再提可以订，不要写成群发广告；行动引导给一个具体动作，同一活动建议最多发两条。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["发布文案","行动引导","发送安排"],"styles":["自然亲切","简洁直接","温暖真诚","克制不催"],"defaultStyle":"自然亲切","defaultModelId":null}'::jsonb),
('40000000-0000-4000-8000-000000000105','30000000-0000-4000-8000-000000000005',2,'{"name":"直播话术","description":"把房型和套餐讲清楚","prompt":"话术要能直接照着念，短句为主。讲房型看面积、床型、可住人数、窗外视野与包含什么；讲套餐说清含什么、不含什么、何时能用、需提前多久订。问答给三到五个，只答资料答得了的。不编造库存紧张和即将涨价。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["开场","房型与套餐讲解","互动与答疑","下单引导","收尾"],"styles":["亲和能念","节奏紧凑","专业讲解","轻松互动"],"defaultStyle":"亲和能念","defaultModelId":null}'::jsonb),
('40000000-0000-4000-8000-000000000106','30000000-0000-4000-8000-000000000006',2,'{"name":"自由文案","description":"从你的需求直接开始","prompt":"先判断这段文字用在哪里，例如店内告示、公众号、朋友圈、平台描述、短信，据此决定长度、称呼与标点。涉及价格、时间、政策时写明以酒店确认为准。使用建议只讲发在哪里、什么时候发、给谁看。","fields":[{"key":"topic","label":"创作主题","required":true},{"key":"product","label":"已有产品与权益","required":false},{"key":"audience","label":"目标客群","required":false},{"key":"source","label":"选题摘要与来源","required":false},{"key":"requirements","label":"补充要求","required":false}],"sections":["正文","使用建议"],"styles":["自然亲切","正式书面","简洁利落","有画面感"],"defaultStyle":"自然亲切","defaultModelId":null}'::jsonb)

), inserted AS (
  INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config)
  SELECT d.id::uuid, d."templateId"::uuid, d.version, d.config
  FROM defaults d
  JOIN "OperationTemplate" t ON t.id = d."templateId"::uuid
  JOIN "OperationTemplateVersion" current ON current.id = t."currentVersionId"
  WHERE current.version = 1
    AND NOT EXISTS (
      SELECT 1 FROM "OperationTemplateVersion" v WHERE v."templateId" = t.id AND v.version > 1
    )
  RETURNING id,"templateId"
)
UPDATE "OperationTemplate" t
SET "currentVersionId" = v.id, revision = t.revision + 1
FROM inserted v
WHERE t.id = v."templateId";
