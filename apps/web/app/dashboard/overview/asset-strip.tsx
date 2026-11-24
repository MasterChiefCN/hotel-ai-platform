'use client';
import Link from 'next/link';
import { yuan, type BillingSummary } from '../../../../../packages/contracts/src/billing';
import type { DashboardOverview } from '../../../../../packages/contracts/src/dashboard';
import { storageSize } from '../../../../../packages/contracts/src/materials';
import { date, ErrorNotice, Icon, number } from '../../ui';
import { compactDate } from '../billing/format';
import {
  availableGrantCredits,
  creditUsageStats,
  hasAdditionalCreditBalance,
  materialUsageStats,
} from './helpers';

export default function AssetStrip({
  summary,
  overview,
  overviewError,
  onRetryOverview,
}: {
  summary: BillingSummary;
  overview?: DashboardOverview;
  overviewError: string;
  onRetryOverview(): void;
}) {
  const subscription = summary.subscription;
  const subscriptionHref = subscription ? '/dashboard/billing' : '/pricing';
  const subscriptionAction = subscription ? '管理订阅' : '查看套餐';
  const creditStats = creditUsageStats(summary);
  const firstToExpire = summary.grants.find((grant) => availableGrantCredits(grant) > 0n);
  const hasExtraCredits = hasAdditionalCreditBalance(summary.grants);
  const creditExpiry = firstToExpire?.expiresAt ?? summary.periodEndsAt;
  const matStats = overview ? materialUsageStats(overview.materials) : null;

  return (
    <div className="ov-asset-strip">
      <div className="ov-asset-pair">
        {/* 1. 本期可用积分与用量融合卡 */}
        <article className="ov-card ov-credits-card">
          <div>
            <div className="ov-card-head ov-credits-head">
              <span className="ov-eyebrow">
                {!subscription && hasExtraCredits ? '留存积分' : '可用积分'}
              </span>
              <span
                className={`ov-pill ov-num ${creditStats.isLowCredits ? 'ov-pill-amber' : 'ov-pill-blue'}`}
              >
                已用 {creditStats.usedPercent}%
              </span>
            </div>
            <div className="ov-credits-main">
              <strong data-testid="available-credits" className="ov-credits-value ov-num">
                {number(summary.available)}
              </strong>
              <span className="ov-credits-total ov-num">
                {hasExtraCredits ? '积分' : `/ ${number(subscription?.periodCredits ?? '0')}`}
              </span>
            </div>
            <div
              className="ov-track"
              role="progressbar"
              aria-label="本期积分使用比例"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={creditStats.usedPercent}
            >
              <div
                className={creditStats.isLowCredits ? 'ov-bar-warn' : 'ov-bar-used'}
                style={{ width: `${creditStats.usedPercent}%` }}
              />
              {creditStats.heldPercent > 0 && (
                <div className="ov-bar-held" style={{ width: `${creditStats.heldPercent}%` }} />
              )}
            </div>
          </div>
          <div className="ov-credits-foot">
            <span className="ov-num">
              已用 {number(summary.periodUsed)} ·{' '}
              {creditStats.held > 0n ? (
                <strong className="ov-held-highlight">冻结 {number(summary.held)}</strong>
              ) : (
                <>冻结 {number(summary.held)}</>
              )}
            </span>
            <div className="ov-credits-foot-right">
              <span>
                {creditExpiry
                  ? `${hasExtraCredits ? '最早 ' : ''}${compactDate(creditExpiry)} 到期`
                  : '开通后积分有效 30 天'}
              </span>
              <Link href="/dashboard/billing" className="text-link">
                明细 <Icon name="arrow" size={14} />
              </Link>
            </div>
          </div>
        </article>

        {/* 2. 素材库空间 + 酒店档案状态卡（用户指定第二位） */}
        <article className="ov-card ov-assets-card">
          {overviewError && !overview ? (
            <div className="ov-card-error">
              <span className="ov-eyebrow">素材与酒店档案</span>
              <ErrorNotice message={overviewError} retry={onRetryOverview} />
            </div>
          ) : !overview ? (
            <div className="ov-assets-skeleton" aria-label="正在加载素材与酒店档案">
              <div className="ov-skel ov-skel-sm" />
              <div className="ov-skel ov-skel-md" />
              <div className="ov-skel ov-skel-bar" />
              <div className="ov-skel ov-skel-sm" />
            </div>
          ) : (
            <>
              <div>
                <div className="ov-assets-row-top">
                  <span className="ov-eyebrow">素材库空间</span>
                  <Link href="/dashboard/materials" className="text-link ov-assets-count">
                    {overview.materials.count} 张 <Icon name="arrow" size={14} />
                  </Link>
                </div>
                <div className="ov-assets-size ov-num">
                  <strong>{storageSize(overview.materials.usedBytes)}</strong>
                  <span>
                    / {storageSize(overview.materials.quotaBytes)}（{matStats?.usedPercent ?? 0}%）
                  </span>
                </div>
                <div
                  className="ov-track ov-track-thin"
                  role="progressbar"
                  aria-label="素材库空间使用比例"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={matStats?.usedPercent ?? 0}
                >
                  <div
                    className={matStats?.isNearlyFull ? 'ov-bar-warn' : 'ov-bar-mat'}
                    style={{ width: `${matStats?.usedPercent ?? 0}%` }}
                  />
                </div>
              </div>
              <div className="ov-hotel-row">
                <div className="ov-hotel-meta">
                  <span className="ov-eyebrow">酒店档案状态</span>
                  <strong title={overview.hotelProfile.name || '尚未填写酒店档案'}>
                    {overview.hotelProfile.name || '尚未填写酒店档案'}
                  </strong>
                </div>
                <Link
                  href="/dashboard/agent?profile=1"
                  className={`ov-pill ${
                    overview.hotelProfile.readiness === 'READY' ? 'ov-pill-green' : 'ov-pill-amber'
                  }`}
                >
                  {overview.hotelProfile.readiness === 'READY'
                    ? '已就绪'
                    : `待完善 ${overview.hotelProfile.missingFields.length} 项`}
                </Link>
              </div>
            </>
          )}
        </article>
      </div>

      {/* 3. 当前套餐卡（用户指定第三位；严守 1440px 右侧 / 390px 下方 E2E 契约） */}
      <article className="ov-card ov-plan-card" aria-labelledby="current-plan-label">
        <div className="ov-plan-details">
          <div className="ov-plan-label-row">
            <span id="current-plan-label">当前套餐</span>
            <span className={`ov-pill ${subscription ? 'ov-pill-green' : 'ov-pill-neutral'}`}>
              {subscription?.source === 'REGISTRATION_TRIAL'
                ? '体验中'
                : subscription
                  ? '使用中'
                  : '未开通'}
            </span>
          </div>
          <strong>{subscription?.planName ?? '尚未订阅'}</strong>
          <small>
            {subscription
              ? subscription.source === 'REGISTRATION_TRIAL'
                ? `注册赠送 · ${date(subscription.endsAt)} 到期`
                : subscription.source === 'GIFT'
                  ? '管理员赠送 / 30 天'
                  : subscription.source === 'PROMOTION'
                    ? '推广积分兑换 / 30 天'
                    : `¥${yuan(subscription.orderAmountMinor ?? subscription.priceMinor).replace(/\.00$/, '')} / 30 天`
              : summary.registrationTrial
                ? '新用户体验已结束'
                : '开通后获得 30 天积分额度'}
          </small>
          {subscription?.nextPeriod && (
            <div className="ov-next-period">
              {subscription.nextPeriod.source === 'GIFT'
                ? '下期已获赠'
                : subscription.nextPeriod.source === 'PROMOTION'
                  ? '下期已兑换'
                  : '下期已排期'}
              ：{subscription.nextPeriod.planName}（{compactDate(subscription.nextPeriod.startsAt)}{' '}
              起）
            </div>
          )}
        </div>
        <Link
          href={subscriptionHref}
          className={`ov-plan-action ${subscription ? 'text-link' : 'button'}`}
        >
          {subscriptionAction} <Icon name="arrow" size={15} />
        </Link>
      </article>
    </div>
  );
}
