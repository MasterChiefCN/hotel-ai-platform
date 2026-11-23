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
  kind: 'GRANT' | 'REFUND' | 'ADJUST';
  level: number | null;
  orderRef: string | null;
  reason: string;
  createdAt: string;
}

export interface PromotionSummary {
  enabled: boolean;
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
