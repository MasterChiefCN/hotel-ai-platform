-- 卡片封面（修前/修后）挂在模板头行，不进版本序列：换图不改变任何一张生成结果，也不该占用一个版本号。
-- 对象键固定按 <应用前缀>/users/card-covers/<模板标识>-<位置>.webp 原位覆盖；清空这一列就是回落到仓库里的内置默认图。
ALTER TABLE "VisualTemplate" ADD COLUMN "coverBeforeKey" VARCHAR(200);
ALTER TABLE "VisualTemplate" ADD COLUMN "coverAfterKey" VARCHAR(200);
