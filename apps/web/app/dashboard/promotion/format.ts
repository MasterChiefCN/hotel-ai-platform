import {
  creditsString,
  parseCredits,
  parseCreditTotal,
} from '../../../../../packages/contracts/src/credits';
import {
  redemptionStatusLabels,
  type PromotionEntryKind,
  type PromotionProduct,
  type RedemptionStatus,
} from '../../../../../packages/contracts/src/promotion';
import { compactDate, compactLedgerTime } from '../billing/format';

export { compactDate, compactLedgerTime };

export type LedgerFilterKey = 'ALL' | 'GRANT' | 'REDEEM' | 'OTHER';
export type RedemptionFilterKey = 'ALL' | 'ACTIVE' | 'PAID' | 'RETURNED';

export const LEDGER_FILTER_OPTIONS: readonly {
  key: LedgerFilterKey;
  label: string;
  kinds: string;
}[] = [
  { key: 'ALL', label: '全部', kinds: '' },
  { key: 'GRANT', label: '奖励入账', kinds: 'GRANT' },
  { key: 'REDEEM', label: '兑换支出', kinds: 'REDEEM' },
  { key: 'OTHER', label: '冲正与退回', kinds: 'REFUND,ADJUST,REDEEM_BACK' },
];

export const REDEMPTION_FILTER_OPTIONS: readonly {
  key: RedemptionFilterKey;
  label: string;
  statuses: string;
}[] = [
  { key: 'ALL', label: '全部', statuses: '' },
  { key: 'ACTIVE', label: '处理中', statuses: 'PENDING,APPROVED,PROCESSING' },
  { key: 'PAID', label: '已完成', statuses: 'PAID' },
  { key: 'RETURNED', label: '已退回', statuses: 'REJECTED,CLOSED' },
];

export const ENTRY_KIND_META: Record<
  PromotionEntryKind,
  { label: string; tone: 'green' | 'neutral' | 'blue' | 'red' | 'amber' }
> = {
  GRANT: { label: '奖励到账', tone: 'green' },
  REDEEM: { label: '商城兑换', tone: 'neutral' },
  REDEEM_BACK: { label: '兑换退回', tone: 'blue' },
  REFUND: { label: '退款冲正', tone: 'red' },
  ADJUST: { label: '后台扣减', tone: 'amber' },
};

export const REDEMPTION_STATUS_META: Record<
  RedemptionStatus,
  {
    label: string;
    tone: 'blue' | 'amber' | 'green' | 'red' | 'neutral';
    step: number;
    pulse: boolean;
  }
> = {
  PENDING: { label: redemptionStatusLabels.PENDING, tone: 'blue', step: 1, pulse: false },
  APPROVED: { label: redemptionStatusLabels.APPROVED, tone: 'amber', step: 2, pulse: false },
  PROCESSING: { label: redemptionStatusLabels.PROCESSING, tone: 'amber', step: 3, pulse: true },
  PAID: { label: redemptionStatusLabels.PAID, tone: 'green', step: 4, pulse: false },
  REJECTED: { label: redemptionStatusLabels.REJECTED, tone: 'red', step: -1, pulse: false },
  CLOSED: { label: redemptionStatusLabels.CLOSED, tone: 'neutral', step: -1, pulse: false },
};

export const REDEMPTION_STEPS = ['提交申请', '审核通过', '打款处理', '打款完成'] as const;

export function formatBpsPercent(bps: number): string {
  const fixed = creditsString(BigInt(bps));
  return `${fixed.replace(/\.00$/, '').replace(/(\.[0-9])0$/, '$1')}%`;
}

export function formatHoldDuration(hours: number): string {
  if (hours <= 0) return '核验后即时到账';
  if (hours % 24 === 0) return `${hours / 24} 天（${hours} 小时）`;
  return `${hours} 小时`;
}

export function conversionPercent(registered: number, paid: number): number {
  if (registered <= 0 || paid <= 0) return 0;
  return Math.min(100, Math.round((paid / registered) * 100));
}

export interface GoalProgress {
  balanceUnits: bigint;
  isNegative: boolean;
  totalProducts: number;
  affordableCount: number;
  firstTarget: PromotionProduct | null;
  nextTarget: PromotionProduct | null;
  shortfall: string;
  unlockFromNegative: string;
  progressPercent: number;
}

export function computeGoalProgress(
  balance: string,
  products: readonly PromotionProduct[],
): GoalProgress {
  const balanceUnits = parseCreditTotal(balance);
  const isNegative = balanceUnits < 0n;
  const sorted = [...products].sort((a, b) => {
    const diff = parseCredits(a.pointCost) - parseCredits(b.pointCost);
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  });
  const affordableCount = isNegative
    ? 0
    : sorted.filter((product) => balanceUnits >= parseCredits(product.pointCost)).length;
  const firstTarget = sorted[0] ?? null;
  const positiveBalance = balanceUnits > 0n ? balanceUnits : 0n;
  const nextTarget =
    sorted.find((product) => parseCredits(product.pointCost) > positiveBalance) ??
    sorted[sorted.length - 1] ??
    null;
  if (!nextTarget || !firstTarget) {
    return {
      balanceUnits,
      isNegative,
      totalProducts: products.length,
      affordableCount,
      firstTarget: null,
      nextTarget: null,
      shortfall: '0.00',
      unlockFromNegative: '0.00',
      progressPercent: 0,
    };
  }
  const nextCost = parseCredits(nextTarget.pointCost);
  const firstCost = parseCredits(firstTarget.pointCost);
  const shortfallUnits = nextCost > positiveBalance ? nextCost - positiveBalance : 0n;
  const progressPercent =
    isNegative || nextCost <= 0n ? 0 : Math.min(100, Number((positiveBalance * 100n) / nextCost));
  return {
    balanceUnits,
    isNegative,
    totalProducts: products.length,
    affordableCount,
    firstTarget,
    nextTarget,
    shortfall: creditsString(shortfallUnits),
    unlockFromNegative: creditsString(firstCost - balanceUnits),
    progressPercent,
  };
}

export function productProgress(
  balance: string,
  pointCost: string,
): { canRedeem: boolean; isNegative: boolean; shortfall: string; percent: number } {
  const balanceUnits = parseCreditTotal(balance);
  const costUnits = parseCredits(pointCost);
  const isNegative = balanceUnits < 0n;
  const canRedeem = !isNegative && balanceUnits >= costUnits;
  const positiveBalance = balanceUnits > 0n ? balanceUnits : 0n;
  const shortfallUnits = costUnits > positiveBalance ? costUnits - positiveBalance : 0n;
  const percent =
    isNegative || costUnits <= 0n ? 0 : Math.min(100, Number((positiveBalance * 100n) / costUnits));
  return {
    canRedeem,
    isNegative,
    shortfall: creditsString(shortfallUnits),
    percent,
  };
}

export function buildInviteScript(url: string): string {
  return `同行朋友推荐一款专门做酒店运营的 AI 工作台「智宿AI」：支持一键修客房图、写 OTA 卖点与差评申诉，效率高很多。通过我的专属链接注册即可体验：${url}`;
}
