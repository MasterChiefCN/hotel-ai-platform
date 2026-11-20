import { yuan, type OrderView } from '../../../../../packages/contracts/src/billing';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import { formatRelativeTime } from '../overview/helpers';

const DAY_MS = 86400000;
const BILLING_DAYS = 30;

const LEDGER_REASON_SUMMARIES: Record<string, string> = {
  模型生成完成后按实际用量扣费: '模型实际用量扣费',
  '联网搜索 · 成功调用 1 次': '联网搜索（1 次）',
  '生成失败，退回本次调用已扣积分': '生成失败退回',
  '积分有效期结束，未使用积分作废': '到期未用作废',
  '套餐升级，旧套餐剩余积分作废': '升级作废旧积分',
  '30 天套餐积分': '30 天周期发放',
  模型请求预算冻结: '模型请求冻结',
  模型请求实际消费: '模型请求扣费',
  释放未使用预算: '释放未用冻结',
};

const LEDGER_KIND_TONES: Record<string, string> = {
  GRANT: 'grant',
  SETTLE: 'settle',
  HOLD: 'hold',
  RELEASE: 'release',
  EXPIRE: 'expire',
  ADJUST: 'adjust',
};

export type LedgerFilterKey = 'ALL' | 'SETTLE' | 'GRANT' | 'OTHER';

export const LEDGER_FILTER_OPTIONS: readonly {
  key: LedgerFilterKey;
  label: string;
  kinds: string;
}[] = [
  { key: 'ALL', label: '全部', kinds: '' },
  { key: 'SETTLE', label: '消费', kinds: 'SETTLE' },
  { key: 'GRANT', label: '发放', kinds: 'GRANT' },
  { key: 'OTHER', label: '调整与作废', kinds: 'ADJUST,EXPIRE,HOLD,RELEASE' },
];

export const orderKindLabel: Record<OrderView['kind'], string> = {
  START: '新购',
  RENEW: '续订',
  UPGRADE: '升级',
};

export function compactDate(value: string): string {
  return new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function compactLedgerTime(value: string): string {
  const targetMs = new Date(value).getTime();
  if (!Number.isFinite(targetMs)) return '—';
  const nowYear = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }).slice(0, 4);
  const targetYear = new Date(targetMs)
    .toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    .slice(0, 4);
  if (nowYear === targetYear) {
    return formatRelativeTime(value) || compactDate(value);
  }
  return compactDate(value);
}

export function shortYuan(minor: string): string {
  return `¥${yuan(minor).replace(/\.00$/, '')}`;
}

export function summarizeLedgerReason(reason: string): string {
  return LEDGER_REASON_SUMMARIES[reason] ?? reason;
}

export function ledgerKindTone(kind: string): string {
  return LEDGER_KIND_TONES[kind] ?? 'neutral';
}

export interface CycleProgress {
  totalDays: number;
  elapsedDays: number;
  remainingDays: number;
  elapsedPercent: number;
}

export function cycleProgress(startsAt: string, endsAt: string, nowMs = Date.now()): CycleProgress {
  const startMs = new Date(startsAt).getTime();
  const endMs = new Date(endsAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { totalDays: BILLING_DAYS, elapsedDays: 0, remainingDays: 0, elapsedPercent: 0 };
  }
  const totalMs = endMs - startMs;
  const remainingMs = Math.max(0, endMs - nowMs);
  const remainingDays = Math.min(BILLING_DAYS, Math.max(0, Math.ceil(remainingMs / DAY_MS)));
  const elapsedDays = Math.max(0, BILLING_DAYS - remainingDays);
  const elapsedMs = Math.max(0, Math.min(totalMs, nowMs - startMs));
  const elapsedPercent = Math.min(100, Math.max(0, Math.round((elapsedMs / totalMs) * 100)));
  return { totalDays: BILLING_DAYS, elapsedDays, remainingDays, elapsedPercent };
}

export function dailyAverageCredits(
  periodUsed: string,
  startsAt: string,
  nowMs = Date.now(),
): string {
  const usedUnits = parseCredits(periodUsed);
  if (usedUnits <= 0n) return '0.00';
  const startMs = new Date(startsAt).getTime();
  const elapsedDays = Number.isFinite(startMs)
    ? BigInt(Math.max(1, Math.min(BILLING_DAYS, Math.ceil(Math.max(0, nowMs - startMs) / DAY_MS))))
    : 1n;
  return creditsString(usedUnits / elapsedDays);
}

export function yuanPerHundredCredits(priceMinor: string, periodCredits: string): string | null {
  const creditUnits = parseCredits(periodCredits);
  if (creditUnits <= 0n) return null;
  const price = BigInt(priceMinor);
  if (price < 0n) return null;
  const fen = (price * 10000n + creditUnits / 2n) / creditUnits;
  return yuan(fen.toString());
}

export function creditDiff(nextCredits: string, currentCredits: string): string {
  return creditsString(parseCredits(nextCredits) - parseCredits(currentCredits));
}
