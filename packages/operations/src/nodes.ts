import { Lunar, Solar } from 'lunar-typescript';
import type { OperationNodeDate, OperationNodeRule } from '../../contracts/src/operations';

interface DateStamp {
  year: number;
  month: number;
  day: number;
}
interface DateSource {
  month: number | null;
  day: number | null;
  rule: OperationNodeRule | null;
}

const DAY = 86400000;
const stamp = (d: DateStamp) => new Date(d.year, d.month - 1, d.day).getTime();
const startOfToday = (today: Date) =>
  new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
const diffDays = (d: DateStamp, today: Date) => Math.round((stamp(d) - startOfToday(today)) / DAY);
const ordinal = (month: number, day: number) => month * 100 + day;

/** 公历日期：今年的已过就顺延到明年，节点因此年年重复，不需要谁去维护年份。 */
function solarNext(month: number, day: number, today: Date): DateStamp {
  const year = today.getFullYear();
  const thisYear = { year, month, day };
  return stamp(thisYear) >= startOfToday(today) ? thisYear : { year: year + 1, month, day };
}
function lunarNext(month: number, day: number, today: Date): DateStamp {
  for (let year = today.getFullYear(); year <= today.getFullYear() + 2; year++) {
    const solar = Lunar.fromYmd(year, month, day).getSolar();
    const d = { year: solar.getYear(), month: solar.getMonth(), day: solar.getDay() };
    if (stamp(d) >= startOfToday(today)) return d;
  }
  throw new Error('农历日期换算失败');
}
/** 节气每年落在窗口内的不同日子，逐日查当天的节气名。 */
function termNext(
  month: number,
  startDay: number,
  endDay: number,
  term: string,
  today: Date,
): DateStamp {
  for (let year = today.getFullYear(); year <= today.getFullYear() + 2; year++) {
    for (let day = startDay; day <= endDay; day++) {
      if (stamp({ year, month, day }) < startOfToday(today)) continue;
      if (Solar.fromYmd(year, month, day).getLunar().getJieQi() === term)
        return { year, month, day };
    }
  }
  throw new Error('节气日期换算失败');
}
/** 每月第几个周几，例如五月的第二个周日。 */
function weekdayNext(month: number, week: number, weekday: number, today: Date): DateStamp {
  for (let year = today.getFullYear(); year <= today.getFullYear() + 1; year++) {
    const first = new Date(year, month - 1, 1).getDay();
    const day = 1 + ((weekday - first + 7) % 7) + (week - 1) * 7;
    if (new Date(year, month - 1, day).getMonth() !== month - 1) continue;
    const d = { year, month, day };
    if (stamp(d) >= startOfToday(today)) return d;
  }
  throw new Error('星期规则换算失败');
}
/** 单日节点：结束日期留空，首页只报下一次落在的月日。 */
function point(d: DateStamp, today: Date): OperationNodeDate {
  return {
    month: d.month,
    day: d.day,
    daysFromToday: diffDays(d, today),
    active: false,
    endMonth: null,
    endDay: null,
  };
}
/** 区间节点跨年比较时只看月日序号，12 月起、2 月止也算落在区间内。 */
function rangeState(
  from: { month: number; day: number },
  to: { month: number; day: number },
  today: Date,
): OperationNodeDate {
  const now = ordinal(today.getMonth() + 1, today.getDate()),
    start = ordinal(from.month, from.day),
    end = ordinal(to.month, to.day),
    active = start <= end ? now >= start && now <= end : now >= start || now <= end;
  return {
    month: from.month,
    day: from.day,
    daysFromToday: active ? 0 : diffDays(solarNext(from.month, from.day, today), today),
    active,
    endMonth: to.month,
    endDay: to.day,
  };
}
function ruleDate(rule: OperationNodeRule, today: Date): OperationNodeDate {
  if (rule.type === 'range') return rangeState(rule.from, rule.to, today);
  if (rule.type === 'lunar') return point(lunarNext(rule.month, rule.day, today), today);
  if (rule.type === 'term')
    return point(termNext(rule.month, rule.startDay, rule.endDay, rule.term, today), today);
  return point(weekdayNext(rule.month, rule.week, rule.weekday, today), today);
}
/** 节点今天算不算数、离下次还有几天；月日与规则都没有时返回 null，表示不上首页。 */
export function nodeDateOf(node: DateSource, today = new Date()): OperationNodeDate | null {
  if (node.rule !== null) return ruleDate(node.rule, today);
  if (node.month !== null && node.day !== null)
    return point(solarNext(node.month, node.day, today), today);
  return null;
}
