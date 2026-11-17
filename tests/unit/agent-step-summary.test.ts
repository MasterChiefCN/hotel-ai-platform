import { describe, expect, it } from 'vitest';
import { summarizeStep, type StepSummarySource } from '../../packages/agent/src/step-summary';
import type { SearchSource } from '../../packages/contracts/src/agent';

function makeStep(
  overrides: Partial<StepSummarySource> & { input?: unknown; output?: unknown },
): StepSummarySource {
  const { input = {}, output = null, ...rest } = overrides;
  return {
    id: 'step-1',
    name: 'read_profile',
    status: 'SUCCEEDED',
    encryptedInput: JSON.stringify(input),
    encryptedOutput: output === null ? null : JSON.stringify(output),
    createdAt: new Date('2026-11-17T08:00:00.000Z'),
    updatedAt: new Date('2026-11-17T08:00:01.250Z'),
    ...rest,
  };
}

const open = <T>(_key: string, raw: string) => JSON.parse(raw) as T;

const sources: SearchSource[] = [
  {
    id: 'search-1:0',
    number: 1,
    title: '平顶山周末亲子游攻略汇总',
    url: 'https://example.com/1',
    publishedAt: null,
    retrievedAt: '2026-11-17T08:00:01.000Z',
  },
];

describe('智能助手步骤轨迹摘要', () => {
  it('提取搜索、网页、素材、技能与计划摘要并计算耗时', () => {
    expect(
      summarizeStep(
        makeStep({
          name: 'web_search',
          input: { query: '平顶山 小猪佩奇 亲子房', timeRange: 'week' },
          output: { status: 'SUCCEEDED', cached: true, sources: [{}, {}] },
        }),
        open,
        sources,
      ),
    ).toEqual({
      detail: '「平顶山 小猪佩奇 亲子房」 · 近1周 · 命中 2 条 · 缓存',
      durationMs: 1250,
    });

    expect(
      summarizeStep(
        makeStep({ name: 'read_webpage', input: { sourceId: 'search-1:0' } }),
        open,
        sources,
      ).detail,
    ).toBe('[1] 平顶山周末亲子游攻略汇总');

    expect(
      summarizeStep(
        makeStep({
          name: 'find_materials',
          input: { search: '亲子房' },
          output: { total: 3, items: [] },
        }),
        open,
        sources,
      ).detail,
    ).toBe('「亲子房」 · 匹配 3 项');

    expect(
      summarizeStep(
        makeStep({
          name: 'load_skill',
          output: { config: { name: '小红书爆款推广' } },
        }),
        open,
        sources,
      ).detail,
    ).toBe('已加载「小红书爆款推广」');

    expect(
      summarizeStep(
        makeStep({
          name: 'update_task_plan',
          output: {
            items: [{ status: 'DONE' }, { status: 'TODO' }],
            missingInputs: ['是否含早餐'],
          },
        }),
        open,
        sources,
      ).detail,
    ).toBe('进展 1/2 · 1 项待补充');
  });

  it('规划步骤不泄露正文或私有思考，异常数据与进行中步骤安全降级', () => {
    const planner = summarizeStep(
      makeStep({
        name: 'planner',
        output: {
          content: 'private-never-leak-response',
          toolCalls: [{ name: 'web_search' }, { name: 'find_materials' }],
        },
      }),
      open,
      sources,
    );
    expect(planner.detail).toBe('调度：联网搜索、查找素材');
    expect(planner.detail).not.toContain('private-');

    const waiting = summarizeStep(
      makeStep({
        name: 'web_search',
        status: 'PENDING',
        encryptedInput: '{invalid-json',
        encryptedOutput: null,
      }),
      open,
      sources,
    );
    expect(waiting).toEqual({});

    expect(
      summarizeStep(
        makeStep({
          name: 'analyze_ota',
          input: { scene: 'review', platform: 'ctrip' },
        }),
        open,
        sources,
      ).detail,
    ).toBe('差评管理 · 携程');
  });
});
