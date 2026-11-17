import { REFERENCE_MAX_FILES } from '../../contracts/src/references';
import { z } from 'zod';
import { creditAmountSchema } from '../../contracts/src/credit-schemas';
import { imageSizeSchema } from '../../contracts/src/image-schemas';
import type { VisualConfig, VisualForm, VisualScene } from '../../contracts/src/visual-factory';

export { retiredVisualTemplateKeys } from '../../contracts/src/visual-factory';

export const sceneSchema = z.enum(['room', 'food', 'promo', 'free']);
export const visualConfigSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(200),
    prompt: z.string().trim().min(1),
    // Read old immutable versions without exposing or applying their style settings.
    styles: z.array(z.string()).optional(),
    defaultStyle: z.string().optional(),
    allowBatch: z.boolean().default(false),
    creditsPerImage: creditAmountSchema.optional(),
    options: z
      .array(
        z
          .object({
            id: z.uuid(),
            label: z.string().trim().min(1).max(60),
            prompt: z.string().trim().min(1).max(2000),
          })
          .strict(),
      )
      .max(20)
      .default([])
      .refine((a) => new Set(a.map((o) => o.id)).size === a.length),
    defaultModelId: z.uuid().nullable(),
    // 旧库里没有这个键，必填会让每次 catalog() 解析历史版本直接抛错，所以可选。
    category: z.string().trim().min(1).max(20).optional(),
    referenceMode: z.enum(['primary', 'compose', 'tableware']).optional(),
  })
  .strict()
  .refine(
    (v) => !v.allowBatch || v.referenceMode !== 'compose',
    '多图合成卡片不能开启逐张批量修图',
  );
export const visualFormSchema = z
  .object({
    templateVersionId: z.uuid(),
    freePriceVersionId: z.uuid().nullable().optional(),
    modelId: z.uuid().optional(),
    style: z.string().max(30).optional(),
    selectedOptionIds: z
      .array(z.uuid())
      .max(20)
      .refine((a) => new Set(a).size === a.length)
      .default([]),
    description: z.string().trim().default(''),
    headline: z.string().trim().default(''),
    copy: z.string().trim().default(''),
    size: z.union([z.literal('auto'), imageSizeSchema]).default('auto'),
    materialIds: z
      .array(z.uuid())
      .max(REFERENCE_MAX_FILES)
      .refine((a) => new Set(a).size === a.length)
      .default([]),
    instruction: z.string().trim().default(''),
    tablewareMaterialId: z.uuid().optional(),
  })
  .strict();
// 保存常用描述不发起生成，没有可用模型时也可先保存；正式提交仍使用 visualFormSchema。
export const visualSavedFormSchema = visualFormSchema.extend({
  modelId: z.union([z.uuid(), z.literal('')]).optional(),
});
export const visualSubmitSchema = z
  .object({
    form: visualFormSchema,
    parentId: z.uuid().optional(),
    idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
  })
  .strict();
export function requiresReference(scene: VisualScene) {
  return scene === 'room' || scene === 'food';
}
export function compileVisualPrompt(
  scene: VisualScene,
  config: VisualConfig,
  form: VisualForm,
  refinement: boolean,
) {
  const composing = config.referenceMode === 'compose' && !refinement;
  const tableware = config.referenceMode === 'tableware';
  const protection =
    scene === 'room'
      ? '以第一张参考图为主要场景依据。保留原有空间布局、建筑结构、家具、固定设施、招牌文字、品牌标志和真实窗景，不添加不存在的设施，不凭空扩大空间。'
      : scene === 'food'
        ? (composing
            ? '逐张识别所有参考图中的真实菜品，每张图中的菜品都作为合成依据，保留各自食材、份量与细节，不遗漏、重复或虚构菜品。'
            : '按用户说明区分餐品图与背景图；未指定用途时，以第一张参考图为待修主体。保留真实食材、份量与菜品细节；按卡片任务和用户明确要求更换背景、餐具或去除指定物品，其余内容保留。保持原图画幅、拍摄视角与透视，不扩图。') +
          '环境图片保留空间、装修和固定设施，不虚构菜品或服务。'
        : scene === 'promo'
          ? '按用户提供的主题组织宣传画面；指定文字按原文呈现，不自行编造活动价格、日期或优惠。'
          : '根据用户描述创作，已有参考图按输入顺序理解。指定文字按原文呈现，不自行编造活动价格、日期或优惠。';
  return [
    config.prompt,
    protection,
    tableware
      ? form.tablewareMaterialId
        ? '第一张图片是菜品原图，保留其食材、份量、形态和摆放关系。第二张图片仅为目标盘子／餐具参考，参考其形状、颜色、材质和纹理替换第一张图的盛器；不得把第二张图里的食物、背景、文字或摆设复制到结果中。匹配菜品原图的视角、透视、遮挡、接触阴影与反射，输出一张完整的菜品图片，不拼接对照图或多宫格。'
        : '第一张图片是菜品原图。未提供餐具参考图，请按卡片要求选择与原菜品适配的盘子或餐具，只更换盛器，保留菜品食材、份量、形态、摆放关系、背景和拍摄角度。'
      : '',
    composing ? '所有参考图共同参与合成，按当前卡片任务安排素材关系与版式，统一画面风格。' : '',
    refinement
      ? '本轮以第一张已生成图片为基准，优先执行调整要求。除要求明确涉及的部分外，保留主体、构图、光线、色彩与已有文字。'
      : '',
    ...(config.options ?? [])
      .filter((o) => form.selectedOptionIds?.includes(o.id))
      .map((o) => '已选要求：' + o.prompt),
    form.materialIds.length > 1 && !composing && !tableware
      ? '用户指定为餐品或背景素材的图片按指定用途参与；未指定用途时，第二张及后续图片为补充参考，不要拼接成多宫格。'
      : '',
    (scene === 'free' || scene === 'promo') && form.description
      ? '创作主题：' + form.description
      : '',
    form.headline ? '指定标题：' + form.headline : '',
    form.copy ? '指定正文：' + form.copy : '',
    form.instruction ? '本轮调整要求：' + form.instruction : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Model order is fixed by roles, rather than inferred from upload order. */
export function visualMaterialIds(form: VisualForm) {
  return [...form.materialIds, ...(form.tablewareMaterialId ? [form.tablewareMaterialId] : [])];
}

export function validTablewareReference(config: VisualConfig, form: VisualForm) {
  return (
    !form.tablewareMaterialId ||
    (config.referenceMode === 'tableware' && !form.materialIds.includes(form.tablewareMaterialId))
  );
}
