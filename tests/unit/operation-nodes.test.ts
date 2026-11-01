import { describe, expect, it } from 'vitest';
import { nodeDateOf } from '../../packages/operations/src/nodes';
import type { OperationNodeDate, OperationNodeRule } from '../../packages/contracts/src/operations';

const md = (date: OperationNodeDate | null) => `${date!.month}/${date!.day}`;
describe('营销节点日期换算', () => {
  it('农历与节气按规则实时换算，不写死年份', () => {
    const rules: OperationNodeRule[] = [
      { type: 'lunar', month: 1, day: 1 },
      { type: 'lunar', month: 1, day: 15 },
      { type: 'term', month: 4, startDay: 4, endDay: 6, term: '清明' },
      { type: 'lunar', month: 5, day: 5 },
      { type: 'lunar', month: 7, day: 7 },
      { type: 'lunar', month: 8, day: 15 },
      { type: 'weekday', month: 5, week: 2, weekday: 0 },
      { type: 'weekday', month: 6, week: 3, weekday: 0 },
    ];
    expect(
      rules.map((rule) => md(nodeDateOf({ month: null, day: null, rule }, new Date(2025, 0, 1)))),
    ).toEqual(['1/29', '2/12', '4/4', '5/31', '8/29', '10/6', '5/11', '6/15']);
    expect(
      md(
        nodeDateOf(
          { month: null, day: null, rule: { type: 'lunar', month: 8, day: 15 } },
          new Date(2031, 0, 1),
        ),
      ),
    ).toBe('10/1');
  });
  it('公历节点今年已过就顺延到明年，天数始终非负', () => {
    const today = new Date(2026, 10, 1);
    const next = (month: number, day: number, at = today) =>
      nodeDateOf({ month, day, rule: null }, at);
    expect(md(next(2, 14))).toBe('2/14');
    expect(next(2, 14)!.daysFromToday).toBe(105);
    expect(next(12, 25)!.daysFromToday).toBe(54);
    expect(next(10, 31, new Date(2026, 9, 31))!.daysFromToday).toBe(0);
  });
  it('区间节点只有落在区间内才算进行中，跨年也算', () => {
    const rule: OperationNodeRule = {
      type: 'range',
      from: { month: 12, day: 1 },
      to: { month: 2, day: 28 },
    };
    const winter = (at: Date) => nodeDateOf({ month: null, day: null, rule }, at);
    expect(winter(new Date(2026, 10, 1))).toMatchObject({ active: false, daysFromToday: 30 });
    expect(winter(new Date(2026, 11, 20))).toMatchObject({ active: true, daysFromToday: 0 });
    expect(winter(new Date(2027, 0, 20))).toMatchObject({ active: true, daysFromToday: 0 });
    expect(winter(new Date(2027, 3, 1))!.daysFromToday).toBe(244);
  });
  it('既没有月日也没有规则的节点不上首页', () => {
    expect(nodeDateOf({ month: null, day: null, rule: null }, new Date(2026, 10, 1))).toBeNull();
  });
});
