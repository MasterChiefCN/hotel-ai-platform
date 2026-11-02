import { Lunar, Solar } from 'lunar-typescript';
import {
  nodeRuleSchema,
  validOperationDate,
  type OperationNodeDate,
  type OperationNodeRule,
} from '../../contracts/src/operations';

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
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const stamp = (d: DateStamp) => Date.UTC(d.year, d.month - 1, d.day);
function beijingDay(date: Date): DateStamp {
  const parts = formatter.formatToParts(date);
  const value = (name: string) => Number(parts.find((p) => p.type === name)!.value);
  return { year: value('year'), month: value('month'), day: value('day') };
}
const diffDays = (d: DateStamp, today: DateStamp) => (stamp(d) - stamp(today)) / DAY;
const ordinal = (month: number, day: number) => month * 100 + day;

/** 只选择实际存在的下一次公历日期，2 月 29 日跳过平年和世纪非闰年。 */
function solarNext(month: number, day: number, today: DateStamp): DateStamp {
  if (!validOperationDate(month, day)) throw new Error('公历日期无效');
  for (let year = today.year; year <= today.year + 8; year++) {
    const d = { year, month, day };
    if (validOperationDate(month, day, year) && stamp(d) >= stamp(today)) return d;
  }
  throw new Error('公历日期换算失败');
}
function lunarNext(month: number, day: number, today: DateStamp): DateStamp {
  // 公历年初仍可能处于上一农历年；小月没有三十时继续寻找下一次。
  for (let year = today.year - 1; year <= today.year + 20; year++) {
    try {
      const solar = Lunar.fromYmd(year, month, day).getSolar();
      const d = { year: solar.getYear(), month: solar.getMonth(), day: solar.getDay() };
      if (stamp(d) >= stamp(today)) return d;
    } catch {
      // 该农历年没有这个月日。
    }
  }
  throw new Error('农历日期换算失败');
}
/** 节气每年落在窗口内的不同日子，逐日查当天的节气名。 */
function termNext(
  month: number,
  startDay: number,
  endDay: number,
  term: string,
  today: DateStamp,
): DateStamp {
  for (let year = today.year; year <= today.year + 2; year++) {
    for (let day = startDay; day <= endDay; day++) {
      const d = { year, month, day };
      if (!validOperationDate(month, day, year) || stamp(d) < stamp(today)) continue;
      if (Solar.fromYmd(year, month, day).getLunar().getJieQi() === term) return d;
    }
  }
  throw new Error('节气日期换算失败');
}
/** 第五个周几不一定每年存在，在完整公历循环内寻找下一次。 */
function weekdayNext(month: number, week: number, weekday: number, today: DateStamp): DateStamp {
  for (let year = today.year; year <= today.year + 400; year++) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const day = 1 + ((weekday - first + 7) % 7) + (week - 1) * 7;
    const d = { year, month, day };
    if (validOperationDate(month, day, year) && stamp(d) >= stamp(today)) return d;
  }
  throw new Error('星期规则换算失败');
}
function point(d: DateStamp, today: DateStamp): OperationNodeDate {
  return {
    month: d.month,
    day: d.day,
    daysFromToday: diffDays(d, today),
    active: false,
    endMonth: null,
    endDay: null,
  };
}
/** 区间包含首尾日期；跨年区间按北京时间的月日比较。 */
function rangeState(
  from: { month: number; day: number },
  to: { month: number; day: number },
  today: DateStamp,
): OperationNodeDate {
  const now = ordinal(today.month, today.day),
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
function ruleDate(rule: OperationNodeRule, today: DateStamp): OperationNodeDate {
  if (rule.type === 'range') return rangeState(rule.from, rule.to, today);
  if (rule.type === 'lunar') return point(lunarNext(rule.month, rule.day, today), today);
  if (rule.type === 'term')
    return point(termNext(rule.month, rule.startDay, rule.endDay, rule.term, today), today);
  return point(weekdayNext(rule.month, rule.week, rule.weekday, today), today);
}
/** 以北京时间计算日期，与服务器时区无关；无日期节点可保留但不上首页。 */
export function nodeDateOf(node: DateSource, now = new Date()): OperationNodeDate | null {
  const today = beijingDay(now);
  if (node.rule !== null) return ruleDate(nodeRuleSchema.parse(node.rule), today);
  if (node.month !== null && node.day !== null)
    return point(solarNext(node.month, node.day, today), today);
  return null;
}
