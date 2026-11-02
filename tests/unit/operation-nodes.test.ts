import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { nodeDateOf } from '../../packages/operations/src/nodes';
import { nodeRuleSchema } from '../../packages/contracts/src/operations';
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
  it.each(['UTC', 'America/New_York'])('服务器时区为 %s 时仍以北京时间零点换日', (tz) => {
    const result = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `
      const {nodeDateOf} = require('./packages/operations/src/nodes.ts');
      console.log(JSON.stringify([
        nodeDateOf({month:1,day:1,rule:null},new Date('2026-12-31T15:59:59Z')),
        nodeDateOf({month:1,day:1,rule:null},new Date('2026-12-31T16:00:00Z')),
        nodeDateOf({month:1,day:1,rule:null},new Date('2027-01-01T16:00:00Z'))
      ]));
    `,
      ],
      { env: { ...process.env, TZ: tz }, encoding: 'utf8' },
    );
    expect(JSON.parse(result).map((r: OperationNodeDate) => r.daysFromToday)).toEqual([1, 0, 364]);
  });
  it('闰日跳过平年，不会把 2 月 29 日滚动成 3 月 1 日', () => {
    const leap = nodeDateOf({ month: 2, day: 29, rule: null }, new Date('2027-01-01T00:00:00Z'));
    expect(leap).toMatchObject({ month: 2, day: 29, daysFromToday: 424 });
    const century = nodeDateOf({ month: 2, day: 29, rule: null }, new Date('2097-01-01T00:00:00Z'));
    expect(century!.daysFromToday).toBe((Date.UTC(2104, 1, 29) - Date.UTC(2097, 0, 1)) / 86400000);
  });
  it('公历年初仍会找到上一农历年的腊月节点', () => {
    expect(
      nodeDateOf(
        { month: null, day: null, rule: { type: 'lunar', month: 12, day: 8 } },
        new Date('2026-01-01T00:00:00Z'),
      ),
    ).toMatchObject({ month: 1, day: 26, daysFromToday: 25 });
  });
  it('第五个星期节点跨过缺少该日期的年份', () => {
    const fifth = nodeDateOf(
      { month: null, day: null, rule: { type: 'weekday', month: 2, week: 5, weekday: 1 } },
      new Date('2026-01-01T00:00:00Z'),
    );
    expect(fifth).toMatchObject({
      month: 2,
      day: 29,
      daysFromToday: (Date.UTC(2044, 1, 29) - Date.UTC(2026, 0, 1)) / 86400000,
    });
  });
  it('跨年区间在北京时间结束日之后退出进行中', () => {
    const winter = {
      month: null,
      day: null,
      rule: { type: 'range', from: { month: 12, day: 1 }, to: { month: 2, day: 28 } } as const,
    };
    expect(nodeDateOf(winter, new Date('2027-02-28T15:59:59Z'))!.active).toBe(true);
    expect(nodeDateOf(winter, new Date('2027-02-28T16:00:00Z'))!.active).toBe(false);
  });
  it('规则拒绝无效月日、农历三十一和倒置节气窗口', () => {
    for (const rule of [
      {},
      { type: 'range', from: { month: 2, day: 30 }, to: { month: 3, day: 1 } },
      { type: 'lunar', month: 1, day: 31 },
      { type: 'term', month: 4, startDay: 6, endDay: 4, term: '清明' },
    ])
      expect(nodeRuleSchema.safeParse(rule).success).toBe(false);
    expect(() => nodeDateOf({ month: 2, day: 30, rule: null })).toThrow('公历日期无效');
  });
});
