'use client';
import Link from 'next/link';
import type { BillingSummary } from '../../../../../packages/contracts/src/billing';
import type { DashboardOverview } from '../../../../../packages/contracts/src/dashboard';
import { Icon } from '../../ui';
import { orderKindLabel, shortYuan } from '../billing/format';
import { creditUsageStats, materialUsageStats } from './helpers';

export default function StatusBanner({
  summary,
  overview,
}: {
  summary?: BillingSummary;
  overview?: DashboardOverview;
}) {
  if (overview && overview.pendingOrdersCount > 0 && overview.pendingOrder) {
    const pending = overview.pendingOrder;
    return (
      <div className="ov-alert ov-alert-warn" role="status">
        <div className="ov-alert-body">
          <strong>
            待付款订单提醒：有 {overview.pendingOrdersCount} 笔{orderKindLabel[pending.kind]}订单（
            {pending.planName} · {shortYuan(pending.amountMinor)}）待确认收款
          </strong>
          <p>请前往完成付款或查单核对，避免重复创建订单。</p>
        </div>
        <Link href="/dashboard/billing?tab=orders" className="ov-alert-cta">
          前往处理订单 <Icon name="arrow" size={14} />
        </Link>
      </div>
    );
  }

  const creditStats = summary ? creditUsageStats(summary) : null;
  const matStats = overview ? materialUsageStats(overview.materials) : null;
  const hasBillingWarn = Boolean(
    creditStats && (creditStats.isLowCredits || creditStats.isExpiringSoon),
  );
  const hasStorageWarn = Boolean(matStats?.isNearlyFull);

  if (hasBillingWarn || hasStorageWarn) {
    const reasons: string[] = [];
    if (creditStats?.isLowCredits) {
      reasons.push(`本期可用积分仅剩 ${creditStats.remainingPercent}%`);
    }
    if (creditStats?.isExpiringSoon && creditStats.daysUntilExpiry !== null) {
      reasons.push(
        creditStats.daysUntilExpiry === 0
          ? '当前周期积分今日到期'
          : `当前周期积分将于 ${creditStats.daysUntilExpiry} 天内到期`,
      );
    }
    if (hasStorageWarn && matStats) {
      reasons.push(`素材库空间已使用 ${matStats.usedPercent}%`);
    }
    const href = hasBillingWarn ? '/dashboard/billing' : '/dashboard/materials';
    const cta = hasBillingWarn ? '管理订阅' : '管理素材';
    return (
      <div className="ov-alert ov-alert-warn" role="status">
        <div className="ov-alert-body">
          <strong>额度与资源提醒：{reasons.join('，')}</strong>
          <p>
            {hasBillingWarn
              ? '为避免智能助手与图片创作任务中断，建议提前续订或核对余额。'
              : '建议清理不再使用的素材或联系管理员扩容存储空间。'}
          </p>
        </div>
        <Link href={href} className="ov-alert-cta">
          {cta} <Icon name="arrow" size={14} />
        </Link>
      </div>
    );
  }

  if (overview && overview.hotelProfile.readiness !== 'READY') {
    return (
      <div className="ov-alert ov-alert-info" role="status">
        <div className="ov-alert-body">
          <strong>
            开启智能经营第一步：完善「酒店资料与品牌偏好」（还差{' '}
            {overview.hotelProfile.missingFields.length} 项必填）
          </strong>
          <p>完成后，智能助手在撰写文案、策划方案与制作配图时将自动对齐你的酒店卖点与客群调性。</p>
        </div>
        <Link href="/dashboard/agent?profile=1" className="ov-alert-cta">
          去完善酒店资料 <Icon name="arrow" size={14} />
        </Link>
      </div>
    );
  }

  return null;
}
