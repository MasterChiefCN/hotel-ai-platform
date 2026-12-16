CREATE TABLE "HomeCase" (
  "id" UUID PRIMARY KEY,
  "title" VARCHAR(60) NOT NULL,
  "description" VARCHAR(240) NOT NULL DEFAULT '',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "presetImage" VARCHAR(160),
  "image" BYTEA,
  CONSTRAINT "HomeCase_image_source_check"
    CHECK (("presetImage" IS NULL) <> ("image" IS NULL))
);

CREATE INDEX "HomeCase_sortOrder_id_idx" ON "HomeCase"("sortOrder", "id");

INSERT INTO "HomeCase" ("id", "title", "description", "sortOrder", "presetImage") VALUES
  ('9d8581ad-56a7-4bbf-ab65-d18bfaf30001', '客房精修', '平衡室内窗光，保留客房布局与细节。', 10, '/home/case-room.webp'),
  ('9d8581ad-56a7-4bbf-ab65-d18bfaf30002', '菜品合成', '把菜品实拍融入适合菜单与团购的商业布景。', 20, '/home/case-food.webp'),
  ('9d8581ad-56a7-4bbf-ab65-d18bfaf30003', 'OTA 长图', '把房型设施与入住卖点排成可直接浏览的详情长图。', 30, '/home/case-ota.webp'),
  ('9d8581ad-56a7-4bbf-ab65-d18bfaf30004', '营销海报', '为周末度假套餐制作酒店宣传海报。', 40, '/home/case-promo.webp'),
  ('9d8581ad-56a7-4bbf-ab65-d18bfaf30005', '种草文案', '把窗光、早餐与周末慢生活写成一篇酒店入住笔记。', 50, '/home/case-copy.webp');
