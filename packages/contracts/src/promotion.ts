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
] as const;

export interface PromotionPublicRules {
  directBps: number;
  indirectBps: number;
  holdHours: number;
}

export interface PromotionRules {
  revision: number;
  enabled: boolean;
  directBps: number;
  indirectBps: number;
  manualEnabled: boolean;
  holdHours: number;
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
  indirect: { registered: number; paid: number };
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
  ruleRevision: number;
  paidMinor: string | null;
  refundedMinor: string;
  settleAfter: string;
  settledAt: string | null;
  reviewReason: string | null;
  paused: boolean;
  rewards: { userId: string; username: string; level: number; rateBps: number; credited: string }[];
}

export interface PromotionProduct {
  id: string;
  name: string;
  pointCost: string;
  cashAmount: string;
  active: boolean;
  revision: number;
}

export const redemptionStatusLabels = {
  PENDING: '待审核',
  APPROVED: '待打款',
  PROCESSING: '打款处理中',
  PAID: '已打款',
  REJECTED: '已拒绝',
  CLOSED: '已关闭',
} as const;

export type RedemptionStatus = keyof typeof redemptionStatusLabels;

export interface PromotionRedemption {
  id: string;
  productName: string;
  pointCost: string;
  cashAmount: string;
  maskedAccount: string;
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
