'use client';
import { creditsString } from '../../../../../packages/contracts/src/credits';
import type { BillingSummary, OrderView } from '../../../../../packages/contracts/src/billing';
import { date, Icon, number } from '../../ui';
import {
  availableGrantCredits,
  creditBatchRows,
  creditUsageStats,
  hasAdditionalCreditBalance,
} from '../overview/helpers';
import { compactDate, cycleProgress, dailyAverageCredits, shortYuan } from './format';

export default function BillingOverview({
  summary,
  pending,
  onRenew,
  onOpenPlans,
}: {
  summary: BillingSummary;
  pending?: OrderView;
  onRenew(planId: string): void;
  onOpenPlans(): void;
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
  const cycle = subscription ? cycleProgress(subscription.startsAt, subscription.endsAt) : null;
  const dailyAvg = subscription
    ? dailyAverageCredits(summary.periodUsed, subscription.startsAt)
    : '0.00';
  const heldPositive = stats.held > 0n;
  const warnTone =
    stats.isLowCredits ||
    (cycle !== null && cycle.remainingDays <= 5 && stats.remainingPercent >= 30);

  return (
    <div className="billing-overview">
      <div className="panel billing-credits-card balance-metrics">
        <div className="bl-credits-body">
          <div className="billing-card-top">
            <span className="billing-card-eyebrow">
              {!subscription && hasExtraCredits ? '留存积分' : '可用积分'}
            </span>
            {subscription && cycle ? (
              <div className="bl-pill-group">
                <span className={`bl-pill bl-num ${warnTone ? 'bl-pill-amber' : 'bl-pill-blue'}`}>
                  剩余 {stats.remainingPercent}%
                </span>
                <span className="bl-pill bl-pill-neutral bl-num">剩 {cycle.remainingDays} 天</span>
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

          {hasExtraCredits && (
            <dl className="bl-credit-batches" aria-label="积分余额和到期时间">
              {batches.map((grant) => (
                <div key={grant.key}>
                  <dt>{grant.label}</dt>
                  <dd>
                    <strong className="bl-num">
                      {number(creditsString(grant.available))} 积分
                    </strong>
                    <span>
                      <time dateTime={grant.expiresAt}>{date(grant.expiresAt)}</time> 到期
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {!subscription && hasExtraCredits && (
            <small className="bl-muted">开通订阅后可使用。</small>
          )}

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
                <div className="bl-bar-time" style={{ width: `${cycle?.elapsedPercent ?? 0}%` }} />
              </div>
            </div>
          </div>
        </div>

        <div className="bl-sub-metrics">
          <div className="bl-sub-metric">
            <span>本期已用</span>
            <strong className="bl-num">{number(summary.periodUsed)}</strong>
          </div>
          <div className="bl-sub-metric">
            <span>日均消耗</span>
            <span className="bl-sub-metric-value bl-num">
              {dailyAvg}
              <small> / 天</small>
            </span>
          </div>
          <div className="bl-sub-metric">
            <span>任务冻结中</span>
            <strong className={`bl-num ${heldPositive ? 'bl-metric-amber' : 'bl-metric-muted'}`}>
              {number(summary.held)}
            </strong>
          </div>
        </div>
      </div>

      <div className="panel billing-plan-card">
        <div className="bl-plan-body">
          <div className="billing-card-top">
            <span className="billing-card-eyebrow">当前订阅</span>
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
          </div>

          {subscription ? (
            <>
              <div className="bl-plan-headline">
                <h2 className="billing-plan-name">{subscription.planName}</h2>
                <div className="bl-plan-price bl-num">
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
                </div>
              </div>
              <dl className="bl-plan-specs">
                <div>
                  <dt>本期周期</dt>
                  <dd className="bl-num">
                    {compactDate(subscription.startsAt)} – {compactDate(subscription.endsAt)}
                  </dd>
                </div>
                <div>
                  <dt>周期额度</dt>
                  <dd className="bl-num">
                    {number(subscription.periodCredits)} 积分 / 期（到期不结转）
                  </dd>
                </div>
              </dl>
            </>
          ) : (
            <div className="bl-plan-empty">
              <h2 className="billing-plan-name">尚未订阅</h2>
              <p className="billing-plan-meta muted">
                {summary.registrationTrial
                  ? '新用户体验已结束。选择正式套餐后，确认到账即可继续使用付费生成功能。'
                  : '按需选择 30 天周期套餐，确认到账即刻发放完整积分，不自动扣费。'}
              </p>
            </div>
          )}

          {subscription?.nextPeriod && (
            <div className="next-period">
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
              <small className="bl-num">
                {compactDate(subscription.nextPeriod.startsAt)} –{' '}
                {compactDate(subscription.nextPeriod.endsAt)}
              </small>
            </div>
          )}
        </div>

        <div className="billing-plan-actions">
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
    </div>
  );
}
