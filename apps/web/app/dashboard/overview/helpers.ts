import { agentStates } from '../../../../../packages/contracts/src/agent';
import type { BillingSummary } from '../../../../../packages/contracts/src/billing';
import { parseCredits, parseCreditTotal } from '../../../../../packages/contracts/src/credits';
import type {
  DashboardRecentItem,
  DashboardRecentModule,
} from '../../../../../packages/contracts/src/dashboard';
import {
  generationStatus,
  type GenerationView,
} from '../../../../../packages/contracts/src/generation';
import type { MaterialSummary } from '../../../../../packages/contracts/src/materials';
import { otaScenes } from '../../../../../packages/contracts/src/ota';
import { visualScenes } from '../../../../../packages/contracts/src/visual-factory';

export interface CreditUsageStats {
  quota: bigint;
  used: bigint;
  held: bigint;
  available: bigint;
  usedPercent: number;
  heldPercent: number;
  remainingPercent: number;
  daysUntilExpiry: number | null;
  isLowCredits: boolean;
  isExpiringSoon: boolean;
}

export interface MaterialUsageStats {
  usedPercent: number;
  isNearlyFull: boolean;
}

export function availableGrantCredits(grant: BillingSummary['grants'][number]) {
  return parseCredits(grant.remaining) - parseCredits(grant.held);
}

export function hasAdditionalCreditBalance(grants: BillingSummary['grants']) {
  return grants.some(
    (grant) =>
      !grant.currentPeriod &&
      (grant.planName || grant.dailyCheckIn) &&
      availableGrantCredits(grant) > 0n,
  );
}

export function creditBatchRows(grants: BillingSummary['grants']) {
  const rows = new Map<
    string,
    { key: string; label: string; available: bigint; expiresAt: string }
  >();
  for (const grant of grants) {
    const key = grant.dailyCheckIn ? `check-in:${grant.expiresAt}` : grant.id;
    const available = availableGrantCredits(grant);
    const row = rows.get(key);
    if (row) row.available += available;
    else {
      rows.set(key, {
        key,
        label: grant.dailyCheckIn
          ? '签到积分'
          : grant.registrationTrial
            ? '新用户体验积分'
            : (grant.planName ?? '套餐积分'),
        available,
        expiresAt: grant.expiresAt,
      });
    }
  }
  return [...rows.values()];
}

export function creditUsageStats(summary: BillingSummary): CreditUsageStats {
  const quota = parseCredits(summary.subscription?.periodCredits ?? '0');
  const used = parseCreditTotal(summary.periodUsed);
  const held = parseCreditTotal(summary.held);
  const available = parseCreditTotal(summary.available);
  const currentGrant = summary.grants.find((grant) => grant.currentPeriod);
  const periodHeld = currentGrant ? parseCredits(currentGrant.held) : held;
  const periodAvailable = currentGrant ? availableGrantCredits(currentGrant) : available;
  const usedPercent = quota > 0n ? Math.min(100, Number((used * 10000n) / quota) / 100) : 0;
  const heldPercent =
    quota > 0n
      ? Math.min(Math.max(0, 100 - usedPercent), Number((periodHeld * 10000n) / quota) / 100)
      : 0;
  const remainingPercent =
    quota > 0n ? Math.min(100, Math.max(0, Number((periodAvailable * 10000n) / quota) / 100)) : 0;
  const endsMs = summary.periodEndsAt ? new Date(summary.periodEndsAt).getTime() : NaN;
  const daysUntilExpiry = Number.isFinite(endsMs)
    ? Math.max(0, Math.ceil((endsMs - Date.now()) / 86400000))
    : null;
  return {
    quota,
    used,
    held,
    available,
    usedPercent,
    heldPercent,
    remainingPercent,
    daysUntilExpiry,
    isLowCredits: quota > 0n && remainingPercent <= 15,
    isExpiringSoon:
      daysUntilExpiry !== null && daysUntilExpiry <= 5 && !summary.subscription?.nextPeriod,
  };
}

export function materialUsageStats(materials: MaterialSummary): MaterialUsageStats {
  const used = BigInt(materials.usedBytes);
  const quota = BigInt(materials.quotaBytes);
  const usedPercent = quota > 0n ? Math.min(100, Number((used * 1000n) / quota) / 10) : 0;
  return {
    usedPercent,
    isNearlyFull: usedPercent >= 90,
  };
}

function shanghaiDayKey(value: Date): string {
  return value.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

export function formatRelativeTime(iso: string): string {
  const target = new Date(iso);
  const ms = target.getTime();
  if (!Number.isFinite(ms)) return '';
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin >= 0 && diffMin < 1) return '刚刚';
  if (diffMin >= 1 && diffMin < 60) return `${diffMin} 分钟前`;

  const hhmm = target.toLocaleTimeString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const now = new Date();
  const todayKey = shanghaiDayKey(now);
  const yesterdayKey = shanghaiDayKey(new Date(now.getTime() - 86400000));
  const targetKey = shanghaiDayKey(target);
  if (targetKey === todayKey) return `今天 ${hhmm}`;
  if (targetKey === yesterdayKey) return `昨天 ${hhmm}`;

  const datePart = target.toLocaleDateString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
  });
  return `${datePart} ${hhmm}`;
}

export function moduleLabel(module: DashboardRecentModule): string {
  if (module === 'agent') return '智能助手';
  if (module === 'visual') return '视图工厂';
  return 'OTA 运营';
}

export function sceneLabel(item: DashboardRecentItem): string {
  if (item.module === 'visual' && item.scene) {
    return visualScenes.find((s) => s.id === item.scene)?.name ?? '';
  }
  if (item.module === 'ota' && item.scene) {
    return otaScenes.find((s) => s.id === item.scene)?.name ?? '';
  }
  return '';
}

export type RecentBadgeTone = 'green' | 'blue' | 'amber' | 'red' | 'neutral';

export function recentStatusMeta(item: DashboardRecentItem): {
  label: string;
  tone: RecentBadgeTone;
} {
  if (item.module === 'agent') {
    const label = agentStates[item.status] ?? item.status;
    if (item.status === 'SUCCEEDED') return { label, tone: 'green' };
    if (['QUEUED', 'RUNNING', 'WAITING_TOOL', 'FOLLOWUP'].includes(item.status)) {
      return { label, tone: 'blue' };
    }
    if (['WAITING_INPUT', 'WAITING_APPROVAL', 'RECONCILIATION', 'PARTIAL'].includes(item.status)) {
      return { label, tone: 'amber' };
    }
    if (item.status === 'FAILED') return { label, tone: 'red' };
    return { label, tone: 'neutral' };
  }
  if (item.module === 'visual') {
    const label = generationStatus[item.status as GenerationView['status']] ?? item.status;
    if (item.status === 'SUCCEEDED') return { label, tone: 'green' };
    if (item.status === 'PENDING' || item.status === 'RUNNING') return { label, tone: 'blue' };
    if (item.status === 'UNKNOWN') return { label, tone: 'amber' };
    if (item.status === 'FAILED') return { label, tone: 'red' };
    return { label, tone: 'neutral' };
  }
  const versionSuffix = item.versionCount ? ` · v${item.versionCount}` : '';
  return { label: `已保存${versionSuffix}`, tone: 'neutral' };
}
