import { REFERENCE_MAX_FILES } from './references';

export const DEFAULT_PLAN_BENEFITS = [
  '个人独立积分账户',
  '用量与积分明细',
  '30 天有效，到期不结转',
] as const;
export const MAX_PLAN_BENEFITS = 8;
export const MAX_PLAN_BENEFIT_LENGTH = 60;

export interface PlanFeatures {
  /** null inherits the platform limit, 0 disables batch retouching. */
  batchRetouchLimit: number | null;
  videoEnabled: boolean;
}

export const DEFAULT_PLAN_FEATURES: Readonly<PlanFeatures> = {
  batchRetouchLimit: null,
  videoEnabled: true,
};
export const BATCH_RETOUCH_DISABLED = '当前套餐未开放批量修图';
export const VIDEO_DISABLED = '当前套餐未开放视频生成';

export function batchRetouchLabel(limit: PlanFeatures['batchRetouchLimit']) {
  if (limit === 0) return '批量修图未开放';
  return limit === null
    ? `批量修图每批最多 ${REFERENCE_MAX_FILES} 张（平台默认）`
    : `批量修图每批最多 ${limit} 张`;
}

export function videoFeatureLabel(enabled: boolean) {
  return enabled ? '开放视频生成' : '视频生成未开放';
}

export function availablePlanFeatureLabels(features: Readonly<PlanFeatures>) {
  const labels: string[] = [];
  if (features.batchRetouchLimit !== 0) labels.push(batchRetouchLabel(features.batchRetouchLimit));
  if (features.videoEnabled) labels.push(videoFeatureLabel(true));
  return labels;
}

export type PlanSaleView = {
  priceMinor: string;
  startsAt: string;
  endsAt: string;
  showCompareAtPrice: boolean;
};

export function planSaleStatus(
  sale: { startsAt: Date | string; endsAt: Date | string },
  now: number,
): 'SCHEDULED' | 'ACTIVE' | 'ENDED' {
  if (now < new Date(sale.startsAt).getTime()) return 'SCHEDULED';
  return now < new Date(sale.endsAt).getTime() ? 'ACTIVE' : 'ENDED';
}

export interface PlanView {
  id: string;
  code: string;
  name: string;
  enabled: boolean;
  serverTime: number;
  revision: number;
  periodCredits: string;
  billingDays: number;
  priceMinor: string;
  currency: string;
  materialQuotaBytes: string | null;
  features: PlanFeatures;
  benefits: string[];
  sale: PlanSaleView | null;
}
export interface AdminPlanView extends PlanView {
  kind: 'PAID' | 'GIFT_ONLY';
  customBenefits: string[] | null;
}
export interface PlanSelection {
  planId: string;
  planRevision: number;
}
export interface RegistrationTrialSettingsView {
  planId: string | null;
  dailyLimit: number | null;
  revision: number;
  issuedToday: number;
}
export interface AdminRegistrationTrialView {
  userId: string;
  username: string;
  planName: string;
  periodCredits: string;
  grantedAt: string;
  expiresAt: string;
}
export interface OrderView {
  id: string;
  orderNo: string;
  userId: string;
  username: string;
  planName: string;
  planId: string;
  amountMinor: string;
  currency: string;
  periodCredits: string;
  status: 'PENDING' | 'PAID' | 'CANCELED' | 'EXPIRED' | 'REFUNDED';
  kind: 'START' | 'RENEW' | 'UPGRADE';
  scheduleConfirmed: boolean;
  terminatedAt: string | null;
  startsAt: string;
  endsAt: string;
  expiresAt: string;
  createdAt: string;
  paidAt: string | null;
  paymentProvider: string | null;
}
export interface LedgerView {
  id: string;
  kind: string;
  deltaRemaining: string;
  deltaHeld: string;
  reason: string;
  createdAt: string;
  checkInExpiresAt?: string | null;
  subscriptionGift?: true;
  promotionRedemption?: true;
  registrationTrial?: true;
}
export type SubscriptionPeriodSource = 'PURCHASE' | 'GIFT' | 'REGISTRATION_TRIAL' | 'PROMOTION';
export const SUBSCRIPTION_GIFT_STATUSES = ['SCHEDULED', 'ACTIVE', 'ENDED', 'REVOKED'] as const;
export type SubscriptionGiftStatus = (typeof SUBSCRIPTION_GIFT_STATUSES)[number];
export const subscriptionGiftStatusLabel: Record<SubscriptionGiftStatus, string> = {
  SCHEDULED: '待生效',
  ACTIVE: '生效中',
  ENDED: '已结束',
  REVOKED: '已撤销',
};
export interface SubscriptionGiftView {
  id: string;
  planName: string;
  periodCredits: string;
  status: SubscriptionGiftStatus;
  startsAt: string;
  endsAt: string;
  terminatedAt: string | null;
  createdAt: string;
}
export interface AdminSubscriptionGiftView extends SubscriptionGiftView {
  userId: string;
  username: string;
  createdBy: string;
  reason: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
}
export type SubscriptionGiftOptions =
  | { blockedReason: string }
  | {
      blockedReason: null;
      currentPeriodId: string | null;
      activation: 'IMMEDIATE' | 'REPLACE_TRIAL' | 'NEXT_PERIOD';
      startsAt: string;
      endsAt: string;
      plans: (PlanSelection & { planName: string; periodCredits: string })[];
    };
export interface BillingSummary {
  available: string;
  periodUsed: string;
  held: string;
  periodEndsAt: string | null;
  registrationTrial?: {
    planName: string;
    amount: string;
    expiresAt: string;
    status: 'ACTIVE' | 'ENDED' | 'EXPIRED';
    hasGenerated: boolean;
  };
  subscription: {
    id: string;
    planId: string;
    planName: string;
    paidThrough: string;
    periodCredits: string;
    priceMinor: string;
    orderAmountMinor: string | null;
    features: PlanFeatures;
    startsAt: string;
    endsAt: string;
    source: SubscriptionPeriodSource;
    nextPeriod: {
      startsAt: string;
      endsAt: string;
      periodCredits: string;
      planName: string;
      source: SubscriptionPeriodSource;
    } | null;
  } | null;
  grants: {
    id: string;
    amount: string;
    remaining: string;
    held: string;
    validFrom: string;
    expiresAt: string | null;
    planName: string | null;
    currentPeriod: boolean;
    dailyCheckIn?: true;
    registrationTrial?: true;
  }[];
}
export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
}
export const BILLING_PAGE_SIZES = [10, 20, 50] as const;
export interface BillingPageResult<T> extends PageResult<T> {
  pageSize: number;
}
export const SUBSCRIPTION_REQUIRED = 'SUBSCRIPTION_REQUIRED';
export const DAILY_CHECK_IN_SOURCE = 'DAILY_CHECK_IN';
export const SUBSCRIPTION_GIFT_SOURCE = 'SUBSCRIPTION_GIFT';
export const PROMOTION_REDEMPTION_SOURCE = 'PROMOTION_REDEMPTION';
export const REGISTRATION_TRIAL_SOURCE = 'REGISTRATION_TRIAL';

export const MAX_DAILY_CHECK_IN_HOURS = 87600;
export type DailyCheckInExpiration =
  | { mode: 'DURATION'; hours: number }
  | { mode: 'BUSINESS_DAY_END' | 'SUBSCRIPTION_END' | 'PERMANENT' };

export interface DailyCheckInRewardPolicy {
  mode: 'FIXED' | 'STREAK';
  streakAmounts: string[];
}

export interface DailyCheckInSettingsView {
  rewardPolicy: DailyCheckInRewardPolicy;
  expiration: DailyCheckInExpiration;
  enabled: boolean;
  rewardAmount: string;
  revision: number;
}
export interface DailyCheckInReceipt {
  grantId: string;
  businessDate: string;
  amount: string;
  claimedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}
export interface AdminDailyCheckInRecord extends DailyCheckInReceipt {
  userId: string;
  username: string;
  planName: string;
}
interface DailyCheckInStreakPreview {
  nextAmount: string;
  atLastTier: boolean;
}

export type DailyCheckInStatus =
  | { state: 'UNAVAILABLE' }
  | {
      state: 'AVAILABLE';
      businessDate: string;
      amount: string;
      streakTier?: number;
      streak?: DailyCheckInStreakPreview;
      expiration: DailyCheckInExpiration;
      expiresAt: string | null;
      refreshAfterMs: number;
    }
  | {
      state: 'CLAIMED';
      receipt: DailyCheckInReceipt;
      streak?: DailyCheckInStreakPreview;
      refreshAfterMs: number;
    };

export const orderStatusLabel: Record<OrderView['status'], string> = {
  PENDING: '待确认收款',
  PAID: '已开通',
  CANCELED: '已取消',
  EXPIRED: '已过期',
  REFUNDED: '已登记退款',
};
export const LEDGER_KINDS = ['GRANT', 'HOLD', 'SETTLE', 'RELEASE', 'EXPIRE', 'ADJUST'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];
export const ledgerKindLabel: Record<string, string> = {
  GRANT: '套餐发放',
  HOLD: '预算冻结',
  SETTLE: '消费',
  RELEASE: '解除冻结',
  EXPIRE: '到期作废',
  ADJUST: '账务调整',
};
export function ledgerEntryLabel(entry: LedgerView) {
  if (entry.promotionRedemption) return '推广积分兑换';
  if (entry.registrationTrial) return '注册赠送';
  if (entry.subscriptionGift) return '赠送订阅';
  return entry.checkInExpiresAt !== undefined
    ? '每日签到'
    : (ledgerKindLabel[entry.kind] ?? entry.kind);
}
// 金额仅作十进制字符串格式化，不经过 Number 或浮点运算。
export function yuan(minor: string) {
  const value = BigInt(minor);
  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
}
