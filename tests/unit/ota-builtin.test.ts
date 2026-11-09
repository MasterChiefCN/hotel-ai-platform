import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  builtinRules,
  readBuiltinRuleSource,
  selectRuleExamples,
} from '../../packages/ota/src/builtin-rules';
import {
  compileOtaPrompt,
  incidentCategories,
  parseOtaOutput,
} from '../../packages/ota/src/prompts';
import {
  otaConfigSchema,
  otaFormSchema,
  type PublishedOtaRule,
} from '../../packages/contracts/src/ota';

const rules: PublishedOtaRule[] = builtinRules.map((r) => ({
  id: randomUUID(),
  versionId: randomUUID(),
  version: 1,
  platform: r.platform as PublishedOtaRule['platform'],
  kind: r.kind,
  config: r.config,
}));
describe('第一版内置规则与场景引用', () => {
  it('四平台45个差评案例、双平台各20个报备案例与原始资料可追溯', async () => {
    expect(rules).toHaveLength(6);
    expect(rules.filter((r) => r.kind === 'APPEAL').flatMap((r) => r.config.examples)).toHaveLength(
      45,
    );
    expect(rules.filter((r) => r.kind === 'INCIDENT').map((r) => r.config.examples.length)).toEqual(
      [20, 20],
    );
    for (const r of builtinRules) {
      const source = await readBuiltinRuleSource(r.key);
      expect(source?.sha256).toBe(r.source.sha256);
      expect(source?.content).toContain('# 酒店');
      expect(r.config.publishedDate).toBeNull();
      expect(r.config.guidance).toContain('未核验为平台当前官方政策');
    }
    expect(incidentCategories.ctrip).toHaveLength(8);
    expect(incidentCategories.meituan).toHaveLength(6);
  });
  it('只编译同平台同用途规则，案例有界选择并防止示例事实套用', () => {
    const form = otaFormSchema.parse({
      templateVersionId: randomUUID(),
      context: '客人反馈空调噪音大、前台处理慢',
    });
    const config = otaConfigSchema.parse({ name: '差评', description: '', prompt: '保持专业' });
    const prompt = compileOtaPrompt('review', config, form, rules);
    expect(prompt).toContain('携程差评申诉参考');
    expect(prompt).not.toContain('美团差评申诉参考');
    expect(prompt).not.toContain('携程客人不当行为报备');
    expect(prompt).toContain('不得套用其中的日期、金额、人数');
    expect(prompt).toContain('待准备证据写成建议');
    expect(prompt).toContain('仅凭无报修记录不能断言无故障');
    const examples = rules[0]!.config.examples;
    expect(selectRuleExamples(examples, '')).toEqual([]);
    expect(selectRuleExamples(examples, '空调噪音')).toEqual(
      selectRuleExamples(examples, '空调噪音'),
    );
    expect(selectRuleExamples(examples, form.context).length).toBeLessThanOrEqual(3);
    expect(selectRuleExamples(examples, '空调噪音').some((e) => e.id === 'C-E9')).toBe(true);
  });
  it('报备提示与解析使用同一套有效分类，平台分类隔离，兜底须描述具体行为', () => {
    const form = otaFormSchema.parse({
      templateVersionId: randomUUID(),
      platform: 'ctrip',
      context: '反复占用公共设施',
    });
    const config = otaConfigSchema.parse({ name: '报备', description: '', prompt: '整理事实' });
    const custom = {
      ...rules.find((r) => r.platform === 'ctrip' && r.kind === 'INCIDENT')!,
      config: { ...rules[0]!.config, categories: ['管理员新增分类'] },
    };
    expect(compileOtaPrompt('incident', config, form, [custom])).toContain(
      '"allowedCategories":["管理员新增分类"]',
    );
    const output = (category: string) =>
      JSON.stringify({ category, reportScript: '订单号XXXXXX，客人持续占用公共设施，特此备案。' });
    expect(parseOtaOutput(output('管理员新增分类'), 'incident', form, [custom])?.category).toBe(
      '管理员新增分类',
    );
    expect(parseOtaOutput(output('威胁/勒索'), 'incident', form, rules)).toBeNull();
    expect(parseOtaOutput(output('其他不当行为'), 'incident', form, rules)).toBeNull();
    expect(
      parseOtaOutput(output('其他不当行为（反复占用公共设施）'), 'incident', form, rules),
    ).not.toBeNull();
  });
});
