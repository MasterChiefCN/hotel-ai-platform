import { describe, it, expect } from 'vitest';
import { visualReferenceMinimum } from '../../packages/contracts/src/visual-factory';
import {
  compileVisualPrompt,
  visualConfigSchema,
  visualFormSchema,
} from '../../packages/visual-factory/src/templates';
const config = {
  name: '客房',
  description: '自然实景',
  prompt: '优化酒店图片',
  styles: ['自然通透'],
  defaultStyle: '自然通透',
  defaultModelId: null,
};
const form = {
  templateVersionId: '20000000-0000-4000-8000-000000000001',
  modelId: '30000000-0000-4000-8000-000000000001',
  style: '自然通透',
  description: '保持窗景',
  headline: '周末度假',
  copy: '双人套餐',
  size: 'auto',
  materialIds: ['40000000-0000-4000-8000-000000000001'],
  instruction: '',
};
describe('酒店场景模板编译', () => {
  it('实景持续保留布局、设施与招牌，普通补充要求不是系统配置', () => {
    const prompt = compileVisualPrompt('room', config, form, false);
    expect(prompt).toContain('不添加不存在的设施');
    expect(prompt).toContain('招牌文字');
    expect(prompt).toContain('保持窗景');
    expect(prompt).not.toContain('本轮以第一张已生成图片');
  });
  it('宣传使用实际文字，不编造价格日期；菜品保留真实份量', () => {
    const prompt = compileVisualPrompt('promo', config, form, false);
    expect(prompt).toContain('指定标题：周末度假');
    expect(prompt).toContain('指定正文：双人套餐');
    expect(prompt).toContain('不自行编造活动价格');
    expect(compileVisualPrompt('free', config, form, false)).toContain('不自行编造活动价格');
    const food = compileVisualPrompt('food', config, form, false);
    expect(food).toContain('食材、份量');
    expect(food).toContain('按卡片任务和用户明确要求更换背景、餐具');
    expect(food).toContain('不扩图');
  });
  it('多图合成使用所有菜品参考，继续调整则只要求当前成图', () => {
    const compose = { ...config, referenceMode: 'compose' as const };
    const refs = {
      ...form,
      materialIds: [...form.materialIds, '40000000-0000-4000-8000-000000000002'],
    };
    const prompt = compileVisualPrompt('food', compose, refs, false);
    expect(prompt).toContain('每张图中的菜品都作为合成依据');
    expect(prompt).toContain('所有参考图共同参与合成');
    expect(prompt).not.toContain('第一张参考图为主要依据');
    expect(prompt).not.toContain('后续图片为补充参考');
    expect(visualReferenceMinimum('food', compose)).toBe(2);
    expect(visualReferenceMinimum('promo', compose)).toBe(2);
    expect(visualReferenceMinimum('food', compose, true)).toBe(1);
    const refinement = compileVisualPrompt('food', compose, refs, true);
    expect(refinement).toContain('本轮以第一张已生成图片为基准');
    expect(refinement).not.toContain('所有参考图共同参与合成');
  });
  it('旧卡片保持原来的参考图要求，无效合成模式不能发布', () => {
    expect(visualReferenceMinimum('food', config)).toBe(1);
    expect(visualReferenceMinimum('promo', config)).toBe(0);
    expect(visualConfigSchema.safeParse({ ...config, referenceMode: 'all' }).success).toBe(false);
  });
  it('新版本使用基准与本轮指令，不假定遮罩编辑', () => {
    const prompt = compileVisualPrompt(
      'room',
      config,
      { ...form, instruction: '光线更柔和' },
      true,
    );
    expect(prompt).toContain('本轮以第一张已生成图片为基准');
    expect(prompt).toContain('本轮调整要求：光线更柔和');
    expect(prompt).not.toContain('遮罩');
  });
  it('默认风格必须属于选项，拒绝重复风格、额外费用参数与重复素材', () => {
    expect(visualConfigSchema.safeParse({ ...config, defaultStyle: '不存在' }).success).toBe(false);
    expect(
      visualConfigSchema.safeParse({ ...config, styles: ['自然通透', '自然通透'] }).success,
    ).toBe(false);
    expect(visualFormSchema.safeParse({ ...form, maxCredits: '1' }).success).toBe(false);
    expect(
      visualFormSchema.safeParse({
        ...form,
        materialIds: [form.materialIds[0], form.materialIds[0]],
      }).success,
    ).toBe(false);
  });
});
