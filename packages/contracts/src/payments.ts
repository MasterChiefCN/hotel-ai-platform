export interface PaymentCapability {
  wechat: { implemented: boolean; enabled: boolean; mode: 'NATIVE' };
  manualConfirmation: boolean;
}
export interface NativePaymentView {
  orderId: string;
  orderNo: string;
  amountMinor: string;
  expiresAt: string;
  orderStatus: string;
  paymentStatus: string | null;
  fulfillment: string | null;
  transactionId: string | null;
  successAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  reviewReason: string | null;
  qrDataUrl: string | null;
}
export interface WechatSettingsView {
  enabled: boolean;
  revision: number;
  testedAt: string | null;
  hasCredentials: boolean;
  configuration: {
    id: string;
    merchantId: string;
    appId: string;
    merchantSerial: string;
    verificationId: string;
    notifyUrl: string;
    effectiveNotifyUrl: string;
    createdAt: string;
  } | null;
}
export interface ReconciliationTotals {
  billRows: number;
  localRows: number;
  matched: number;
  differenceCount: number;
  wechatAmountMinor: string;
  localAmountMinor: string;
  truncated: boolean;
}
export interface ReconciliationView {
  id: string;
  configurationId: string;
  billDate: string;
  status: string;
  totals: ReconciliationTotals | null;
  errorCode: string | null;
  fileHash: string | null;
  createdAt: string;
  completedAt: string | null;
}
export interface PaymentDifference {
  kind: string;
  outTradeNo: string;
  orderId: string | null;
  transactionId: string | null;
  localAmountMinor: string | null;
  wechatAmountMinor: string | null;
  note: string;
}
export const paymentStatusLabel: Record<string, string> = {
  CREATING: '正在创建支付',
  NOTPAY: '待扫码付款',
  USERPAYING: '支付确认中',
  SUCCESS: '支付成功',
  CLOSED: '已关闭',
  REVOKED: '已撤销',
  PAYERROR: '支付失败',
  UNKNOWN: '结果待查询',
  REFUND: '微信已退款',
};
export const reconciliationStatusLabel: Record<string, string> = {
  PENDING: '排队中',
  RUNNING: '正在对账',
  COMPLETED: '已完成',
  FAILED: '失败',
  NO_BILL: '当日无账单',
};
