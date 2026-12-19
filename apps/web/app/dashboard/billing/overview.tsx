'use client';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { creditsString } from '../../../../../packages/contracts/src/credits';
import {
  availablePlanFeatureLabels,
  type BillingSummary,
  type OrderView,
} from '../../../../../packages/contracts/src/billing';
import { Icon, number } from '../../ui';
import {
  availableGrantCredits,
  creditBatchRows,
  creditUsageStats,
  hasAdditionalCreditBalance,
} from './usage';
import { compactDate, cycleProgress, dailyAverageCredits, shortYuan } from './format';

export default function BillingOverview({
  summary,
  pending,
  onRenew,
  onOpenPlans,
  footer,
}: {
  summary: BillingSummary;
  pending?: OrderView;
  onRenew(planId: string): void;
  onOpenPlans(): void;
  footer?: ReactNode;
}) {
  const subscription = summary.subscription;
  const trialActive = subscription?.source === 'REGISTRATION_TRIAL';
  const stats = creditUsageStats(summary);
  const hasExtraCredits = hasAdditionalCreditBalance(summary.grants);
  const batches = hasExtraCredits
    ? creditBatchRows(
        summary.grants.filter((grant) => grant.currentPeriod || availableGrantCredits(grant) > 0n),
      )
    : [];
  const featureLabels = subscription?.features
    ? availablePlanFeatureLabels(subscription.features)
    : [];
  const cycle = subscription ? cycleProgress(subscription.startsAt, subscription.endsAt) : null;
  const dailyAvg = subscription
    ? dailyAverageCredits(summary.periodUsed, subscription.startsAt)
    : '0.00';
  const heldPositive = stats.held > 0n;
  const warnTone =
    stats.isLowCredits ||
    (cycle !== null && cycle.remainingDays <= 5 && stats.remainingPercent >= 30);

  return (
    <div className="panel billing-overview bl-hub">
      <div className="bl-hub-sub">
        <div className="bl-hub-sub-info">
          <div className="bl-hub-sub-title">
            {subscription ? (
              <span className="bl-status-tag is-active">
                <i className="bl-dot" aria-hidden="true" />
                {trialActive ? '体验中' : '使用中'}
              </span>
            ) : (
              <span className="bl-status-tag">
                <i className="bl-dot" aria-hidden="true" />
                未开通
              </span>
            )}
            <h2 className="billing-plan-name">
              {subscription ? subscription.planName : '尚未订阅'}
            </h2>
          </div>

          {subscription ? (
            <div className="bl-hub-sub-specs bl-num">
              <span className="bl-hub-price">
                <strong>
                  {trialActive
                    ? '注册赠送'
                    : subscription.source === 'GIFT'
                      ? '管理员赠送'
                      : subscription.source === 'PROMOTION'
                        ? '推广积分兑换'
                        : shortYuan(subscription.orderAmountMinor ?? subscription.priceMinor)}
                </strong>
                <span>/ 30 天</span>
              </span>
              <span className="bl-hub-sep" aria-hidden="true" />
              <span>{number(subscription.periodCredits)} 积分 / 期（到期不结转）</span>
              <span className="bl-hub-sep" aria-hidden="true" />
              <span>
                {compactDate(subscription.startsAt)} – {compactDate(subscription.endsAt)}
              </span>
            </div>
          ) : (
            <p className="bl-hub-empty-copy muted">
              {summary.registrationTrial
                ? '新用户体验已结束。选择正式套餐后，确认到账即可继续使用付费生成功能。'
                : '按需选择 30 天周期套餐，确认到账即刻发放完整积分，不自动扣费。'}
            </p>
          )}
          {trialActive &&
            summary.registrationTrial &&
            !summary.registrationTrial.hasGenerated &&
            stats.available > 0n && (
              <p className="muted" role="status">
                <span>体验积分已到账</span>{' '}
                <Link
                  className="text-link"
                  href="/dashboard/visual-factory?board=promo&template=promo-room-offer&trial=1"
                >
                  制作酒店海报
                </Link>
              </p>
            )}
          {featureLabels.length > 0 && <p className="muted">{featureLabels.join(' · ')}</p>}
        </div>

        <div className="billing-plan-actions bl-hub-sub-actions">
          {trialActive ? (
            <button type="button" onClick={onOpenPlans}>
              查看正式套餐 <Icon name="arrow" size={16} />
            </button>
          ) : subscription ? (
            <>
              <button
                disabled={Boolean(subscription.nextPeriod) || Boolean(pending)}
                onClick={() => onRenew(subscription.planId)}
              >
                {subscription.nextPeriod
                  ? subscription.nextPeriod.source === 'GIFT'
                    ? '下期已获赠'
                    : subscription.nextPeriod.source === 'PROMOTION'
                      ? '下期已兑换'
                      : '下期已续订'
                  : pending
                    ? '申请待确认'
                    : '续订下一期'}
              </button>
              <button type="button" className="outline" onClick={onOpenPlans}>
                {subscription.nextPeriod ? '查看升级套餐' : '升级套餐'}
              </button>
            </>
          ) : (
            <button type="button" onClick={onOpenPlans}>
              选择套餐 <Icon name="arrow" size={16} />
            </button>
          )}
        </div>
      </div>

      {subscription?.nextPeriod && (
        <div className="next-period bl-hub-next">
          <div className="bl-hub-next-main">
            <span className="next-period-tag">
              <i className="bl-dot" aria-hidden="true" />
              {subscription.nextPeriod.source === 'GIFT'
                ? '下期已获赠'
                : subscription.nextPeriod.source === 'PROMOTION'
                  ? '下期已兑换'
                  : '下期已排期'}
            </span>
            <strong>
              {subscription.nextPeriod.planName} · {number(subscription.nextPeriod.periodCredits)}{' '}
              积分
            </strong>
          </div>
          <small className="bl-num">
            将于 {compactDate(subscription.nextPeriod.startsAt)} –{' '}
            {compactDate(subscription.nextPeriod.endsAt)} 生效
          </small>
        </div>
      )}

      <div className="bl-hub-credits balance-metrics">
        <div className="bl-hub-credits-main">
          <div className="bl-hub-hero-col">
            <div className="bl-hub-hero-top">
              <span className="billing-card-eyebrow">
                {!subscription && hasExtraCredits ? '留存积分' : '可用积分'}
              </span>
              {subscription && cycle ? (
                <div className="bl-pill-group">
                  <span className={`bl-pill bl-num ${warnTone ? 'bl-pill-amber' : 'bl-pill-blue'}`}>
                    剩余 {stats.remainingPercent}%
                  </span>
                  <span className="bl-pill bl-pill-neutral bl-num">
                    剩 {cycle.remainingDays} 天
                  </span>
                </div>
              ) : (
                <span className="bl-pill bl-pill-neutral">暂未开通周期额度</span>
              )}
            </div>

            <div className="bl-credits-hero bl-num">
              <strong data-testid="available-credits">{number(summary.available)}</strong>
              <span>
                {hasExtraCredits ? '积分' : `/ ${number(subscription?.periodCredits ?? '0')} 积分`}
              </span>
            </div>

            {!subscription && hasExtraCredits && (
              <small className="bl-muted">开通订阅后可使用仍在有效期内的积分。</small>
            )}
          </div>

          <div className="bl-hub-usage-col">
            <div className="bl-tracks">
              <div className="bl-track-block">
                <div className="bl-track-meta">
                  <span>当前套餐消耗进度</span>
                  <span className="bl-num">
                    已用 {number(summary.periodUsed)}（{stats.usedPercent}%）
                    {heldPositive && (
                      <em className="bl-held-inline"> · 冻结 {number(summary.held)}</em>
                    )}
                  </span>
                </div>
                <div
                  className="bl-track"
                  role="progressbar"
                  aria-label="本期积分使用比例"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={stats.usedPercent}
                >
                  <div
                    className={stats.isLowCredits ? 'bl-bar-warn' : 'bl-bar-used'}
                    style={{ width: `${stats.usedPercent}%` }}
                  />
                  {stats.heldPercent > 0 && (
                    <div className="bl-bar-held" style={{ width: `${stats.heldPercent}%` }} />
                  )}
                </div>
              </div>

              <div className="bl-track-block">
                <div className="bl-track-meta">
                  <span>30 天周期时间进度</span>
                  <span className="bl-num bl-muted">
                    {cycle
                      ? `已过 ${cycle.elapsedDays} / ${cycle.totalDays} 天（${cycle.elapsedPercent}%）`
                      : '开通后开始计时'}
                  </span>
                </div>
                <div
                  className="bl-track bl-track-thin"
                  role="progressbar"
                  aria-label="本期周期时间进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={cycle?.elapsedPercent ?? 0}
                >
                  <div
                    className="bl-bar-time"
                    style={{ width: `${cycle?.elapsedPercent ?? 0}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="bl-hub-kpis">
              <div className="bl-hub-kpi">
                <span>本期已用</span>
                <strong className="bl-hub-kpi-val bl-num">{number(summary.periodUsed)}</strong>
              </div>
              <div className="bl-hub-kpi">
                <span>日均消耗</span>
                <span className="bl-hub-kpi-val bl-num">
                  {dailyAvg}
                  <small> / 天</small>
                </span>
              </div>
              <div className="bl-hub-kpi">
                <span>任务冻结</span>
                <strong
                  className={`bl-hub-kpi-val bl-num ${heldPositive ? 'bl-metric-amber' : 'bl-metric-muted'}`}
                >
                  {number(summary.held)}
                </strong>
              </div>
            </div>
          </div>
        </div>

        {hasExtraCredits && (
          <dl className="bl-credit-batches" aria-label="积分余额和到期时间">
            {batches.map((grant) => {
              const dotClass = grant.key.startsWith('check-in:')
                ? 'is-checkin'
                : grant.label === '新用户体验积分'
                  ? 'is-trial'
                  : '';
              return (
                <div key={grant.key} className="bl-batch-chip">
                  <dt>
                    <i className={`bl-batch-dot ${dotClass}`.trim()} aria-hidden="true" />
                    <span>{grant.label}</span>
                  </dt>
                  <dd className="bl-num">
                    <strong>{number(creditsString(grant.available))} 积分</strong>
                    <span>
                      {grant.expiresAt ? (
                        <>
                          <time dateTime={grant.expiresAt}>{compactDate(grant.expiresAt)}</time>{' '}
                          到期
                        </>
                      ) : (
                        '永久有效'
                      )}
                    </span>
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </div>

      {footer}
    </div>
  );
}
