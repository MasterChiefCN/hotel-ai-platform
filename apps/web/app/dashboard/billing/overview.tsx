'use client';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import type { BillingSummary, OrderView } from '../../../../../packages/contracts/src/billing';
import { Icon, number } from '../../ui';
import { compactDate, shortYuan } from './format';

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
  const quota = parseCredits(subscription?.periodCredits ?? '0');
  const used = parseCredits(summary.periodUsed);
  const percent = quota > 0n ? Math.min(100, Number((used * 10000n) / quota) / 100) : 0;

  return (
    <div className="billing-overview">
      <div className="panel billing-plan-card">
        <div className="billing-card-top">
          <span className="billing-card-eyebrow">当前订阅</span>
          {subscription ? (
            <span className="badge blue">使用中</span>
          ) : (
            <span className="badge">未开通</span>
          )}
        </div>

        {subscription ? (
          <>
            <h2 className="billing-plan-name">{subscription.planName}</h2>
            <p className="billing-plan-meta">
              {shortYuan(subscription.priceMinor)} / 30 天 ·{' '}
              {number(subscription.periodCredits)} 积分 / 期
            </p>
            <p className="billing-plan-expiry">到期 {compactDate(subscription.endsAt)}</p>
          </>
        ) : (
          <>
            <h2 className="billing-plan-name">尚未订阅</h2>
            <p className="billing-plan-meta muted">开通套餐后即可获得 30 天周期积分额度。</p>
          </>
        )}

        {subscription?.nextPeriod && (
          <div className="next-period">
            <span className="next-period-tag">下期已排期</span>
            <strong>
              {subscription.nextPeriod.planName} ·{' '}
              {number(subscription.nextPeriod.periodCredits)} 积分
            </strong>
            <small>
              {compactDate(subscription.nextPeriod.startsAt)} –{' '}
              {compactDate(subscription.nextPeriod.endsAt)}
            </small>
          </div>
        )}

        <div className="billing-plan-actions">
          {subscription ? (
            <>
              <button
                disabled={Boolean(subscription.nextPeriod) || Boolean(pending)}
                onClick={() => onRenew(subscription.planId)}
              >
                {subscription.nextPeriod
                  ? '下期已续订'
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

      <div className="panel billing-credits-card">
        <div className="billing-card-top">
          <span className="billing-card-eyebrow">本期积分</span>
          <span className="billing-quota-meta">
            {subscription
              ? `总额 ${number(subscription.periodCredits)} · 已用 ${percent}%`
              : '暂未开通周期额度'}
          </span>
        </div>

        <div className="balance-metrics">
          <div className="balance-primary">
            <span>可用积分</span>
            <strong data-testid="available-credits">{number(summary.available)}</strong>
          </div>
          <div
            className="usage-track billing-track"
            role="progressbar"
            aria-label="本期积分使用比例"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div style={{ width: `${percent}%` }} />
          </div>
          <div className="balance-sub">
            <span>本期已用</span>
            <strong>{number(summary.periodUsed)}</strong>
          </div>
          <div className="balance-sub">
            <span>冻结中</span>
            <strong>{number(summary.held)}</strong>
          </div>
        </div>
      </div>
    </div>
  );
}
