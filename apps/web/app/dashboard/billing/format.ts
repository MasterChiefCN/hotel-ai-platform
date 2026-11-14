import { yuan, type OrderView } from '../../../../../packages/contracts/src/billing';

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

export function shortYuan(minor: string): string {
  return `¥${yuan(minor).replace(/\.00$/, '')}`;
}

export function summarizeLedgerReason(reason: string): string {
  return LEDGER_REASON_SUMMARIES[reason] ?? reason;
}

export function ledgerKindTone(kind: string): string {
  return LEDGER_KIND_TONES[kind] ?? 'neutral';
}
