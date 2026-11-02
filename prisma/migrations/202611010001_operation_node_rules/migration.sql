-- 营销节点收成一张表：农历、节气、每月第几个周、起止区间都存进 rule，公历仍用 month/day，
-- 具体日期由后端按当前年份实时换算；brief 是点节点时预填进「补充要求」的通用打法。
ALTER TABLE "OperationNode" ADD COLUMN "rule" JSONB;
ALTER TABLE "OperationNode" ADD COLUMN "brief" VARCHAR(600);

-- JSONB 的 CHECK 必须显式返回 false，不能让缺字段产生的 NULL 绕过约束。
CREATE FUNCTION operations_node_integer(value JSONB, low INTEGER, high INTEGER)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(value) = 'number' AND value::text ~ '^[0-9]+$'
    THEN value::text::numeric BETWEEN low AND high ELSE false END
$$;

CREATE FUNCTION operations_node_date_valid(value JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR value - ARRAY['month','day'] <> '{}'::jsonb
    OR NOT operations_node_integer(value->'month',1,12)
    OR NOT operations_node_integer(value->'day',1,31) THEN RETURN false; END IF;
  RETURN EXTRACT(MONTH FROM make_date(2000,(value->>'month')::int,(value->>'day')::int)) = (value->>'month')::int;
EXCEPTION WHEN datetime_field_overflow THEN RETURN false;
END
$$;

CREATE FUNCTION operations_node_rule_valid(value JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  CASE value->>'type'
    WHEN 'lunar' THEN RETURN value - ARRAY['type','month','day'] = '{}'::jsonb
      AND operations_node_integer(value->'month',1,12)
      AND operations_node_integer(value->'day',1,30);
    WHEN 'weekday' THEN RETURN value - ARRAY['type','month','week','weekday'] = '{}'::jsonb
      AND operations_node_integer(value->'month',1,12)
      AND operations_node_integer(value->'week',1,5)
      AND operations_node_integer(value->'weekday',0,6);
    WHEN 'range' THEN RETURN value - ARRAY['type','from','to'] = '{}'::jsonb
      AND operations_node_date_valid(value->'from') AND operations_node_date_valid(value->'to');
    WHEN 'term' THEN
      IF value - ARRAY['type','month','startDay','endDay','term'] <> '{}'::jsonb
        OR NOT operations_node_integer(value->'month',1,12)
        OR NOT operations_node_integer(value->'startDay',1,31)
        OR NOT operations_node_integer(value->'endDay',1,31)
        OR jsonb_typeof(value->'term') IS DISTINCT FROM 'string'
        OR length(trim(value->>'term')) NOT BETWEEN 1 AND 8 THEN RETURN false; END IF;
      RETURN (value->>'startDay')::int <= (value->>'endDay')::int
        AND operations_node_date_valid(jsonb_build_object('month',value->'month','day',value->'endDay'));
    ELSE RETURN false;
  END CASE;
END
$$;

ALTER TABLE "OperationNode" DROP CONSTRAINT operations_node_valid;
ALTER TABLE "OperationNode"
    ADD CONSTRAINT operations_node_valid CHECK (
        revision > 0
        AND sort BETWEEN 0 AND 1000
        AND length(trim(name)) BETWEEN 1 AND 40
        AND (brief IS NULL OR length(brief) BETWEEN 1 AND 600)
        AND (
            (month IS NULL AND day IS NULL)
            OR (
                month IS NOT NULL
                AND day IS NOT NULL
                AND month BETWEEN 1 AND 12
                AND day BETWEEN 1 AND 31
                AND EXTRACT(MONTH FROM make_date(2000, month, day)) = month
            )
        )
        AND (rule IS NULL OR operations_node_rule_valid(rule))
        AND NOT (month IS NOT NULL AND rule IS NOT NULL)
    );

-- 公共节日落到节点表，后台可以停用、可以改说明与打法；同名不再有两份来源。
INSERT INTO "OperationNode" (id, name, description, month, day, rule, brief, sort) VALUES
('50000000-0000-4000-8000-000000000101', '情人节', '情侣房与双人晚餐', 2, 14, NULL, '情侣浪漫主题房（鲜花、气球、欢迎水果布置），双人住宿含早餐并捆绑情侣晚餐或下午茶，提前一周开放预订锁客。', 4),
('50000000-0000-4000-8000-000000000102', '妇女节', '女性客群与花艺体验', 3, 8, NULL, '面向女性客群与闺蜜同行：花艺或下午茶体验、房型小升级，套餐含双早，宣传以酒店实际可提供为准。', 5),
('50000000-0000-4000-8000-000000000103', '清明节', '周边家庭踏青住宿', NULL, NULL, '{"type":"term","month":4,"startDay":4,"endDay":6,"term":"清明"}'::jsonb, '面向周边城市 2 小时车程内的家庭祭祖与踏青客群，主推到店便利房型与本地踏青攻略，住宿含双早，可搭周边景点门票。', 6),
('50000000-0000-4000-8000-000000000104', '五一', '假期亲子与周边游', 5, 1, NULL, '假期亲子与周边游客群，主推 2 晚以上连住优惠和「住宿+本地景点门票」打包，早鸟阶梯价提前拉平入住，店内增加亲子体验活动。', 7),
('50000000-0000-4000-8000-000000000105', '母亲节', '妈妈同行感恩主题', NULL, NULL, '{"type":"weekday","month":5,"week":2,"weekday":0}'::jsonb, '家庭感恩主题，推出妈妈同行优惠、鲜花插花或养生 SPA 体验，住宿含双人早餐，店内布置拍照角引导分享。', 8),
('50000000-0000-4000-8000-000000000106', '520', '情侣示爱与预售锁客', 5, 20, NULL, '情侣示爱主题，浪漫布置房加双人晚餐套餐，住宿含早餐并赠纪念小礼，节前集中推预售券锁客。', 9),
('50000000-0000-4000-8000-000000000107', '儿童节', '亲子房与儿童体验', 6, 1, NULL, '亲子一日游与过夜套餐，主题亲子房加儿童礼物，安排儿童 DIY、彩绘体验，家庭套餐含双早加一份儿童早餐。', 10),
('50000000-0000-4000-8000-000000000108', '父亲节', '父子互动家庭住宿', NULL, NULL, '{"type":"weekday","month":6,"week":3,"weekday":0}'::jsonb, '父子/家庭主题，推出球赛观影、桌游等亲子体验，家庭住宿含双早，赠送卡片和拍照打卡角布置。', 11),
('50000000-0000-4000-8000-000000000109', '端午节', '粽香主题与礼盒预售', NULL, NULL, '{"type":"lunar","month":5,"day":5}'::jsonb, '粽香主题家庭聚惠，大堂包粽子、做香囊体验，住宿加端午家宴套餐，面向老客提前预售粽子礼盒。', 12),
('50000000-0000-4000-8000-000000000110', '七夕', '中式情人节情侣房', NULL, NULL, '{"type":"lunar","month":7,"day":7}'::jsonb, '中式情人节情侣房，浪漫布置房加双人晚餐套餐，提供入住布置升级与纪念照拍摄，提前一周开放预订。', 13),
('50000000-0000-4000-8000-000000000111', '中秋节', '团圆家宴与月饼体验', NULL, NULL, '{"type":"lunar","month":8,"day":15}'::jsonb, '家庭团圆「住下来过中秋」：中秋家宴提前开订，大堂做月饼 DIY、赏月茶会，企业客户推中秋礼盒，住宿含双早。', 14),
('50000000-0000-4000-8000-000000000112', '教师节', '谢师宴与毕业季住宿', 9, 10, NULL, '谢师宴与毕业季家庭住宿：包间或宴会套餐提前开订，配住宿加早餐，主推给本地学校周边客群。', 15),
('50000000-0000-4000-8000-000000000113', '国庆节', '长假连住与景点打包', 10, 1, NULL, '长假出游客群，主推 3 晚以上连住优惠与「住宿+景点门票+接送」打包，早鸟价提前开售锁客，店内增加本地文化体验活动。', 16),
('50000000-0000-4000-8000-000000000114', '万圣节', '亲子装扮与打卡活动', 10, 31, NULL, '面向亲子做万圣装扮打卡：大堂布置与讨糖活动、儿童手作，配家庭住宿套餐，活动物料提前一周备齐。', 17),
('50000000-0000-4000-8000-000000000115', '春节', '返乡家庭住下来过年', NULL, NULL, '{"type":"lunar","month":1,"day":1}'::jsonb, '主打本地返乡与家庭「住下来过大年」：年夜饭、新春家庭套餐提前开订，3 晚以上连住优惠，房间配节日装饰和儿童新年礼物，大堂安排写春联、包饺子等体验活动。', 18),
('50000000-0000-4000-8000-000000000116', '元宵节', '团圆主题与大堂体验', NULL, NULL, '{"type":"lunar","month":1,"day":15}'::jsonb, '家庭团圆主题，大堂做花灯、猜灯谜、手工汤圆体验，住宿加晚餐双人套餐，布置打卡点引导客人发朋友圈送小礼品。', 19),
('50000000-0000-4000-8000-000000000117', '双12', '年末预售与寒假早鸟', 12, 12, NULL, '双12 主推年末预售券与寒假早鸟，写清可用入住时段与不可用日期，配合跨年的余量做二次推广。', 20),
('50000000-0000-4000-8000-000000000118', '圣诞', '圣诞主题房与亲子活动', 12, 25, NULL, '圣诞主题房与大堂活动：平安夜双人套餐、儿童礼物与打卡布置，提前一周开放预订，餐饮以酒店实际菜单为准。', 21);

-- 季节区间节点：只写起止月日，不写年份，酒店按需停用。
INSERT INTO "OperationNode" (id, name, description, month, day, rule, brief, sort) VALUES
('50000000-0000-4000-8000-000000000119', '高考', '考点陪考房与安静房型', NULL, NULL, '{"type":"range","from":{"month":6,"day":7},"to":{"month":6,"day":9}}'::jsonb, '陪考家长：优先安排楼层安静、离考点交通方便的房型，住宿含双早并可延后早餐时间，送考等协助以酒店实际可提供为准。', 22),
('50000000-0000-4000-8000-000000000120', '毕业季', '毕业旅行与学生团体', NULL, NULL, '{"type":"range","from":{"month":6,"day":1},"to":{"month":6,"day":30}}'::jsonb, '考后毕业旅行与学生聚会：多人间或两间连住优惠、毕业纪念小布置，提前一个月开放预订，房型与餐饮优惠以酒店实际可提供为准。', 23),
('50000000-0000-4000-8000-000000000121', '开学季', '家长送学与短住', NULL, NULL, '{"type":"range","from":{"month":9,"day":1},"to":{"month":9,"day":15}}'::jsonb, '开学前后家长送学、陪读短住：连住优惠加洗衣等长住便利，配早班早餐，面向学校周边与外地新生家庭，具体套餐以酒店实际可提供为准。', 24);

-- 已有的四条沿用原说明，只补上点进去预填的打法；冬季营销改成起止区间，区间外不再出现在首页。
UPDATE "OperationNode"
SET brief = '双 11 主推全年最低价预售券：写清可用入住时段与节假日不可用规则，搭配双早或延迟退房，节前两周预热，节后用余量返场一次。',
    revision = revision + 1
WHERE id = '50000000-0000-4000-8000-000000000001';

UPDATE "OperationNode"
SET brief = '家庭和情侣的新年小度假，1-2 晚住宿含双早套餐，大堂安排新年抽奖或打卡活动，提前推出早鸟价锁客。',
    revision = revision + 1
WHERE id = '50000000-0000-4000-8000-000000000004';

UPDATE "OperationNode"
SET brief = '跨年夜主题活动：倒计时派对或观影夜、延迟退房，双人/朋友 2 晚连住套餐含双早，配新年抽奖礼物。',
    revision = revision + 1
WHERE id = '50000000-0000-4000-8000-000000000003';

UPDATE "OperationNode"
SET rule = CASE WHEN month IS NULL AND day IS NULL
      THEN '{"type":"range","from":{"month":12,"day":1},"to":{"month":2,"day":28}}'::jsonb
      ELSE NULL END,
    brief = '12 月到 2 月的冬季整体安排：连住与寒假家庭套餐、店内季节性体验活动，配合元旦与春节两个节点排宣传节奏。',
    revision = revision + 1
WHERE id = '50000000-0000-4000-8000-000000000002';
