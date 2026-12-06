import type { PlanFeatures } from './billing';

export const PROMOTION_ENTRY_KINDS = [
  'GRANT',
  'REFUND',
  'ADJUST',
  'REDEEM',
  'REDEEM_BACK',
] as const;

export type PromotionEntryKind = (typeof PROMOTION_ENTRY_KINDS)[number];

export const PROMOTION_REDEMPTION_STATUSES = [
  'PENDING',
  'APPROVED',
  'PROCESSING',
  'PAID',
  'REJECTED',
  'CLOSED',
  'FULFILLED',
] as const;

export interface PromotionPublicRules {
  directBps: number;
  holdHours: number;
}

export interface PromotionRules extends PromotionPublicRules {
  /** Used to reject stale edits. */
  revision: number;
  enabled: boolean;
  manualEnabled: boolean;
}

export interface PromotionEntry {
  id: string;
  delta: string;
  kind: PromotionEntryKind;
  level: number | null;
  orderRef: string | null;
  reason: string;
  createdAt: string;
}

export interface PromotionSummary {
  enabled: boolean;
  rules: PromotionPublicRules;
  shareUrl: string | null;
  balance: string;
  pending: string;
  direct: { registered: number; paid: number };
  entries: PromotionEntry[];
  total: number;
}

export interface PromotionPoster {
  url: string;
  png: string;
}

export interface AdminPromotionOrder {
  orderId: string;
  orderNo: string;
  buyer: string;
  channel: string;
  paidMinor: string | null;
  refundedMinor: string;
  settleAfter: string;
  settledAt: string | null;
  reviewReason: string | null;
  paused: boolean;
  rewards: { userId: string; username: string; level: number; rateBps: number; credited: string }[];
}

interface PromotionProductBase {
  id: string;
  name: string;
  pointCost: string;
  active: boolean;
  revision: number;
}

export type PromotionProduct = PromotionProductBase &
  (
    | { kind: 'CASH'; cashAmount: string }
    | {
        kind: 'SUBSCRIPTION';
        planId: string;
        planName: string;
        planEnabled: boolean;
        periodCredits: string;
      }
  );

export type AdminPromotionProduct = PromotionProduct & { groupIds: string[] };

export interface PromotionUserGroup {
  id: string;
  name: string;
  builtIn: boolean;
  memberCount: number;
}

export interface PromotionGroupMember {
  id: string;
  username: string;
}

export type SubscriptionRedemptionQuote =
  | { blockedReason: string }
  | {
      blockedReason: null;
      productRevision: number;
      planRevision: number;
      planName: string;
      periodCredits: string;
      materialQuotaBytes: string;
      features: PlanFeatures;
      currentPeriodId: string | null;
      timing: 'NOW' | 'NEXT';
      startsAt: string;
      endsAt: string;
    };

export const redemptionStatusLabels = {
  PENDING: '待审核',
  APPROVED: '待打款',
  PROCESSING: '打款处理中',
  PAID: '已打款',
  REJECTED: '已拒绝',
  CLOSED: '已关闭',
  FULFILLED: '已兑换',
} as const;

export type RedemptionStatus = keyof typeof redemptionStatusLabels;

export const subscriptionRedemptionPhaseLabels = {
  SCHEDULED: '待生效',
  ACTIVE: '已生效',
  ENDED: '已结束',
  REVOKED: '已撤销',
} as const;

export interface PromotionRedemption {
  id: string;
  productName: string;
  pointCost: string;
  cashAmount: string | null;
  maskedAccount: string | null;
  subscription: {
    planName: string;
    phase: keyof typeof subscriptionRedemptionPhaseLabels;
    startsAt: string;
    endsAt: string;
    terminatedAt: string | null;
  } | null;
  status: RedemptionStatus;
  reason: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface AdminPromotionRedemption extends PromotionRedemption {
  username: string;
  balance: string;
  revision: number;
  claimedAt: string | null;
  canProcess: boolean;
  canReveal: boolean;
  canCancelSubscription: boolean;
  transactionNo: string | null;
}

export type RedemptionAction = { revision: number } & (
  | { action: 'approve' | 'claim' }
  | { action: 'reject' | 'release' | 'close'; reason: string }
  | { action: 'confirm'; transactionNo: string; paidAmount: string }
);

export interface PromotionList<T> {
  items: T[];
  total: number;
}
