import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  configSchema,
  formSchema,
  parseOutput,
  compileOperationPrompt,
  defaultConfigs,
} from '../../packages/operations/src/templates';
import { operationText, type OperationForm } from '../../packages/contracts/src/operations';
import { operationFixture } from '../support/operations';
describe('运营内容协议与事实边界', () => {
  const form: OperationForm = {
    templateVersionId: randomUUID(),
    modelId: randomUUID(),
    style: '自然可信',
    facts: '双早，不含接送',
    length: '标准',
    platform: '抖音',
    duration: '30秒',
    values: { topic: '推广周末入住' },
    materialIds: [],
  };
  it('只有完整且符合场景的结果才排版；原文错误不制造空成功', () => {
    expect(parseOutput('{"title":"还未闭合"', 'generate')).toBeNull();
    expect(parseOutput(JSON.stringify(operationFixture()), 'storyboard')).toBeNull();
    expect(
      parseOutput('```json\n' + JSON.stringify(operationFixture(true)) + '\n```', 'storyboard')
        ?.shots,
    ).toHaveLength(1);
    expect(parseOutput(JSON.stringify({ title: '空结果', sections: [] }), 'generate')).toBeNull();
  });
  it('模板不能删除必填主题、重复字段、使用不存在的默认风格；表单拒绝额外字段', () => {
    const c = defaultConfigs.marketing;
    expect(configSchema.safeParse({ ...c, fields: [] }).success).toBe(false);
    expect(configSchema.safeParse({ ...c, fields: [c.fields[0], c.fields[0]] }).success).toBe(
      false,
    );
    expect(configSchema.safeParse({ ...c, defaultStyle: '不存在' }).success).toBe(false);
    expect(
      formSchema.safeParse({ ...form, values: { topic: '主题', unknown: '其他' } }).success,
    ).toBe(false);
    expect(
      formSchema.safeParse({ ...form, materialIds: Array.from({ length: 31 }, () => randomUUID()) })
        .success,
    ).toBe(false);
  });
  it('提示词保留真实资料边界、仅生成所选平台，分镜需要明确动作', () => {
    const prompt = compileOperationPrompt('video', defaultConfigs.video, form, 'generate');
    expect(prompt).toContain('涉及具体事实时，不自行编造');
    expect(prompt).toContain('渠道：抖音');
    expect(prompt).toContain('本次不生成分镜');
    expect(
      compileOperationPrompt('video', defaultConfigs.video, form, 'storyboard', '', '既有脚本'),
    ).toContain('shots 必须非空');
  });
  it.each([
    { facts: '', product: undefined },
    { facts: '   ', product: '  ' },
    { facts: '亲子房一晚699元，含双早，不含接送。', product: '亲子房含双早' },
  ])('组装需求时只传有值的模板字段，资料原文保留：%j', ({ facts, product }) => {
    const config = {
      ...defaultConfigs.xiaohongshu,
      fields: defaultConfigs.xiaohongshu.fields.map((f) =>
        f.key === 'topic' ? { ...f, label: '本次主题' } : f,
      ),
    };
    const prompt = compileOperationPrompt(
      'xiaohongshu',
      config,
      { ...form, facts, values: { topic: '周末亲子房', product, requirements: '' } },
      'generate',
    );
    const demand = prompt.split('\n\n').find((block) => block.startsWith('当前需求：'))!;
    expect(JSON.parse(demand.slice('当前需求：'.length))).toEqual({
      本次主题: '周末亲子房',
      ...(product?.trim() ? { 已有产品与权益: product } : {}),
    });
    const factsBlock = prompt.split('\n\n').find((block) => block.startsWith('背景资料（'));
    expect(factsBlock).toBe(
      facts.trim() ? '背景资料（按需参考）：' + JSON.stringify(facts) : undefined,
    );
    if (factsBlock) expect(prompt.indexOf(demand)).toBeLessThan(prompt.indexOf(factsBlock));
    expect(prompt).not.toContain('未提供');
  });
  it('文本导出保留段落、推广节奏和镜头内容，没有执行生成或 HTML 转换', () => {
    const o = operationFixture(true);
    o.sections[0]!.body = '<script>仅作为文本</script>';
    const text = operationText(o, true);
    expect(text).toContain('# 酒店营销方案');
    expect(text).toContain('## 推广节奏');
    expect(text).toContain('画面：展示真实客房');
    expect(text).toContain('<script>仅作为文本</script>');
  });
});
