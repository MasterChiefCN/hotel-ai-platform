'use client';

import type {
  PromotionProduct,
  PromotionSummary,
} from '../../../../../packages/contracts/src/promotion';
import { Icon } from '../../ui';
import { computeGoalProgress, conversionPercent } from './format';

export function PromotionOverviewStrip({
  summary,
  products,
  activeView,
  onGoMall,
}: {
  summary: PromotionSummary;
  products: readonly PromotionProduct[];
  activeView: string;
  onGoMall: () => void;
}) {
  const goal = computeGoalProgress(summary.balance, products);
  const directRate = conversionPercent(summary.direct.registered, summary.direct.paid);
  const indirectRate = conversionPercent(summary.indirect.registered, summary.indirect.paid);
  const totalInvited = summary.direct.registered + summary.indirect.registered;

  return (
    <div className="pr-overview-strip">
      <section className="pr-panel pr-asset-card" aria-label="推广积分资产">
        <div className="pr-card-top">
          <span className="pr-eyebrow">可兑换推广积分</span>
          <div className="pr-pill-group">
            <span className={`pr-pill ${goal.isNegative ? 'is-red' : 'is-blue'}`}>
              {goal.isNegative ? '待入账抵扣' : '永久有效'}
            </span>
            {goal.affordableCount > 0 && (
              <span className="pr-pill is-green pr-num">可兑 {goal.affordableCount} 款奖励</span>
            )}
          </div>
        </div>

        <div className="pr-asset-hero">
          <div className="pr-asset-balance">
            <strong className={`pr-num${goal.isNegative ? ' is-negative' : ''}`}>
              {summary.balance}
            </strong>
            <span>推广积分</span>
          </div>
          <div className="pr-asset-side">
            <div className="pr-pending-box">
              <span>待到账积分</span>
              <strong className="pr-num">{summary.pending}</strong>
            </div>
            {activeView !== '积分商城' && (
              <button type="button" className="pr-primary-btn" onClick={onGoMall}>
                去积分商城 <Icon name="arrow" size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="pr-goal-block">
          {goal.nextTarget && goal.firstTarget ? (
            <>
              <div className="pr-goal-meta">
                <span>
                  {goal.isNegative
                    ? `距离余额归零并解锁「${goal.firstTarget.name}」还需 ${goal.unlockFromNegative} 积分`
                    : goal.affordableCount > 0 && goal.shortfall !== '0.00'
                      ? `已可兑换 ${goal.affordableCount} 款奖励 · 距下一档「${goal.nextTarget.name}」还差 ${goal.shortfall} 积分`
                      : goal.affordableCount === goal.totalProducts
                        ? `余额充足，当前商城全部 ${goal.totalProducts} 款现金奖励均可直接兑换`
                        : `距离解锁首档「${goal.nextTarget.name}（¥${goal.nextTarget.cashAmount}）」还差 ${goal.shortfall} 积分`}
                </span>
                <span className="pr-goal-pct pr-num">{goal.progressPercent}%</span>
              </div>
              <div
                className="pr-track"
                role="progressbar"
                aria-label="现金奖励兑换进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={goal.progressPercent}
              >
                <div
                  className={`pr-track-fill${goal.isNegative ? ' is-red' : ''}`}
                  style={{ width: `${goal.progressPercent}%` }}
                />
              </div>
            </>
          ) : (
            <p className="pr-goal-empty">
              已到账推广积分永久有效，待管理员上架现金奖励后即可前往商城兑换。
            </p>
          )}
        </div>
      </section>

      <section className="pr-panel pr-funnel-card" aria-label="推广转化概览">
        <div className="pr-card-top">
          <span className="pr-eyebrow">推广转化概览</span>
          <span className="pr-muted-num pr-num">
            累计邀请 <strong>{totalInvited}</strong> 人
          </span>
        </div>

        <div className="promo-metrics">
          <section className="pr-funnel-row">
            <div className="pr-funnel-meta">
              <span className="pr-funnel-label">直接推广（一级）</span>
              <span className="pr-funnel-counts pr-num">
                注册 <strong>{summary.direct.registered}</strong> · 已付费{' '}
                <strong>{summary.direct.paid}</strong>
                <em className="is-blue"> ({directRate}%)</em>
              </span>
            </div>
            <div className="pr-track">
              <div className="pr-track-fill is-ink" style={{ width: `${directRate}%` }} />
            </div>
          </section>

          <section className="pr-funnel-row">
            <div className="pr-funnel-meta">
              <span className="pr-funnel-label">间接推广（二级）</span>
              <span className="pr-funnel-counts pr-num">
                注册 <strong>{summary.indirect.registered}</strong> · 已付费{' '}
                <strong>{summary.indirect.paid}</strong>
                <em> ({indirectRate}%)</em>
              </span>
            </div>
            <div className="pr-track">
              <div className="pr-track-fill" style={{ width: `${indirectRate}%` }} />
            </div>
          </section>
        </div>

        <div className="pr-funnel-foot">
          <span>已付费好友后续续订/升级持续计奖</span>
          <span>北京时间</span>
        </div>
      </section>
    </div>
  );
}
