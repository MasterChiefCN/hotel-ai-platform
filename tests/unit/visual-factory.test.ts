import { describe, it, expect } from 'vitest';
import { visualReferenceMinimum } from '../../packages/contracts/src/visual-factory';
import {
  serializeVisualDisclaimer,
  visualDisclaimerParts,
} from '../../packages/contracts/src/visual-disclaimer';
import {
  compileVisualPrompt,
  visualConfigSchema,
  visualFormSchema,
  visualMaterialIds,
} from '../../packages/visual-factory/src/templates';
describe('卡片免责说明', () => {
  it('保留已有纯文本，并往返保存选中片段的加粗和原文换行', () => {
    const existing = '原文写法 **重要提醒**\n请检查 <画面> 细节。';
    expect(visualDisclaimerParts(existing)).toEqual([{ text: existing }]);
    expect(serializeVisualDisclaimer([{ text: existing }])).toBe(existing);
    const parts = [{ text: '重要提醒', bold: true as const }, { text: '\n\n请检查 *画面* 细节。' }];
    expect(visualDisclaimerParts(serializeVisualDisclaimer(parts))).toEqual(parts);
  });
});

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
  it('餐具参考只有指定角色，不把第二张图的食物或背景复制到菜品', () => {
    const configWithRoles = { ...config, referenceMode: 'tableware' as const };
    const target = '40000000-0000-4000-8000-000000000002';
    const withTarget = { ...form, tablewareMaterialId: target };
    expect(visualReferenceMinimum('food', configWithRoles)).toBe(1);
    expect(visualMaterialIds(withTarget)).toEqual([...form.materialIds, target]);
    const prompt = compileVisualPrompt('food', configWithRoles, withTarget, false);
    expect(prompt).toContain('第一张图片是菜品原图');
    expect(prompt).toContain('第二张图片仅为目标盘子／餐具参考');
    expect(prompt).toContain('不得把第二张图里的食物、背景');
    expect(prompt).not.toContain('第二张及后续图片为补充参考');
    expect(compileVisualPrompt('food', configWithRoles, form, false)).toContain('未提供餐具参考图');
  });
  it('实景持续保留布局、设施与招牌，普通补充要求不是系统配置', () => {
    const prompt = compileVisualPrompt('room', config, form, false);
    expect(prompt).toContain('不添加不存在的设施');
    expect(prompt).toContain('招牌文字');
    expect(prompt).not.toContain('保持窗景');
    expect(prompt).not.toContain('画面风格：');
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
  it('可选要求默认全否，只有选中的要求进入提示词', () => {
    const id = '40000000-0000-4000-8000-000000000003';
    const c = { ...config, options: [{ id, label: '移除车辆', prompt: '删除所有车辆并补全地面' }] };
    expect(compileVisualPrompt('room', c, form, false)).not.toContain('删除所有车辆');
    expect(compileVisualPrompt('room', c, { ...form, selectedOptionIds: [id] }, false)).toContain(
      '删除所有车辆并补全地面',
    );
    expect(visualConfigSchema.safeParse({ ...c, creditsPerImage: '1.001' }).success).toBe(false);
    expect(visualConfigSchema.safeParse({ ...c, creditsPerImage: '-1' }).success).toBe(false);
    expect(
      visualConfigSchema.safeParse({ ...c, allowBatch: true, referenceMode: 'compose' }).success,
    ).toBe(false);
    expect(
      visualConfigSchema.safeParse({ ...c, options: [c.options[0], c.options[0]] }).success,
    ).toBe(false);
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
  it('不再需要风格配置，拒绝费用注入与重复素材', () => {
    expect(
      visualConfigSchema.safeParse({
        name: '卡片',
        description: '功能介绍',
        prompt: '后台提示词',
        defaultModelId: null,
      }).success,
    ).toBe(true);
    expect(visualFormSchema.safeParse({ ...form, maxCredits: '1' }).success).toBe(false);
    expect(
      visualFormSchema.safeParse({
        ...form,
        materialIds: [form.materialIds[0], form.materialIds[0]],
      }).success,
    ).toBe(false);
  });
});
