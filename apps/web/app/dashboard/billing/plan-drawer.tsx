'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import type {
  BillingSummary,
  OrderView,
  PlanView,
} from '../../../../../packages/contracts/src/billing';
import { isUpgrade } from '../../../../../packages/contracts/src/subscription-policy';
import Modal from '../../modal';
import { PlanBenefits } from '../../plan-benefits';
import { PlanSaleBanner, PlanSaleCompare, planPrice, usePlanTime } from '../../plan-sale';
import { ErrorNotice, Icon, number, Skeleton } from '../../ui';
import { useDashboard } from '../shell';
import { creditDiff, shortYuan } from './format';

export default function PlanDrawer({
  subscription,
  pending,
  onClose,
  onSelectPlan,
  onViewPending,
}: {
  subscription: BillingSummary['subscription'];
  pending?: OrderView;
  onClose(): void;
  onSelectPlan(planId: string): void;
  onViewPending(): void;
}) {
  const router = useRouter();
  const { isGuest } = useDashboard();
  const [plans, setPlans] = useState<PlanView[]>();
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const now = usePlanTime(plans);

  useEffect(() => {
    let active = true;
    setError('');
    api<PlanView[]>(isGuest ? '/public/billing/plans' : '/billing/plans')
      .then((value) => {
        if (!active) return;
        setPlans(
          value.sort((a, b) => {
            const diff = BigInt(a.priceMinor) - BigInt(b.priceMinor);
            return diff < 0n ? -1 : diff > 0n ? 1 : 0;
          }),
        );
      })
      .catch((cause) => {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 401 && !isGuest)
          router.replace('/?auth=login#home-access');
        else setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [reloadKey, router, isGuest]);

  return (
    <Modal title="套餐与升级" onClose={onClose} className="plan-drawer">
      <h2>套餐与升级</h2>
      <p className="muted">
        每期 30 天 · {subscription ? `当前使用：${subscription.planName}` : '选择适合的订阅方案'}
      </p>

      {pending && (
        <div className="plan-drawer-pending">
          <span>当前有待处理订单（{pending.planName}），需先付款或取消后再发起新申请。</span>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              onClose();
              onViewPending();
            }}
          >
            查看订单 →
          </button>
        </div>
      )}

      {error && <ErrorNotice message={error} retry={() => setReloadKey((v) => v + 1)} />}
      {!plans && !error && <Skeleton label="正在加载套餐列表" />}

      {plans && plans.length === 0 && (
        <div className="empty-state">
          <Icon name="card" size={28} />
          <h3>暂无可订阅套餐</h3>
          <p>套餐上架后将在这里显示。</p>
        </div>
      )}

      {plans && plans.length > 0 && (
        <div className="plan-drawer-list">
          {plans.map((plan) => {
            const price = planPrice(plan, now);
            const isCurrent = subscription?.planId === plan.id;
            const fromTrial = subscription?.source === 'REGISTRATION_TRIAL';
            const upgradable = Boolean(subscription && !isCurrent && isUpgrade(subscription, plan));
            const downgradeBlocked = Boolean(subscription && !isCurrent && !upgradable);
            const isBlocked =
              Boolean(pending) ||
              downgradeBlocked ||
              Boolean(isCurrent && subscription?.nextPeriod);
            const extraCredits =
              upgradable && subscription && !fromTrial
                ? creditDiff(plan.periodCredits, subscription.periodCredits)
                : null;

            let buttonLabel = '选择此套餐';
            if (pending) buttonLabel = '已有待处理订单';
            else if (isCurrent)
              buttonLabel = subscription?.nextPeriod
                ? subscription.nextPeriod.source === 'GIFT'
                  ? '下期已获赠'
                  : subscription.nextPeriod.source === 'PROMOTION'
                    ? '下期已兑换'
                    : '下期已续订'
                : '续订此套餐';
            else if (upgradable) buttonLabel = fromTrial ? '开通此套餐' : '升级到此套餐';
            else if (downgradeBlocked) buttonLabel = '暂不可切换';

            const cardClass = [
              'plan-drawer-card',
              isCurrent && 'current',
              upgradable && 'upgradable',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <article key={plan.id} className={cardClass} aria-label={plan.name}>
                <div className="plan-drawer-card-head">
                  <div className="plan-drawer-card-info">
                    <div className="plan-title">
                      <h3>{plan.name}</h3>
                      {isCurrent && <span className="badge blue">使用中</span>}
                      {upgradable && !fromTrial && <span className="badge green">可升级</span>}
                    </div>
                    <div className="plan-drawer-credits-row bl-num">
                      <span className="plan-drawer-credits">
                        {number(plan.periodCredits)} 积分 / 期
                      </span>
                      {extraCredits && (
                        <span className="badge green bl-num">+{number(extraCredits)} 积分</span>
                      )}
                    </div>
                  </div>
                  <div className="plan-drawer-price-col">
                    <div className="plan-drawer-price">
                      <strong>{shortYuan(price.amountMinor)}</strong>
                      <span>/ 30 天</span>
                    </div>
                    {price.sale && (
                      <PlanSaleCompare
                        sale={price.sale}
                        regularPriceMinor={plan.priceMinor}
                        align="end"
                      />
                    )}
                  </div>
                </div>
                {price.sale && <PlanSaleBanner sale={price.sale} now={now} compact />}

                <PlanBenefits
                  benefits={plan.benefits}
                  materialQuotaBytes={plan.materialQuotaBytes}
                  features={plan.features}
                  compact
                />

                {upgradable && (
                  <p className="plan-drawer-hint">
                    {fromTrial ? '付款成功后立即开通。体验积分' : '升级按新套餐全价支付。旧积分'}
                    按原期限保留并优先使用，新发放 {number(plan.periodCredits)} 积分自开通起有效 30
                    天
                    {subscription?.nextPeriod
                      ? subscription.nextPeriod.source === 'GIFT'
                        ? '（获赠的下期顺延）'
                        : subscription.nextPeriod.source === 'PROMOTION'
                          ? '（已兑换的下期顺延）'
                          : '（已付下期顺延）'
                      : ''}
                    。
                  </p>
                )}
                {downgradeBlocked && (
                  <small className="muted">仅支持升级更高价位与积分套餐，降级需等本期到期</small>
                )}

                <button
                  type="button"
                  className={upgradable || !subscription ? 'full-width' : 'outline full-width'}
                  disabled={isBlocked}
                  onClick={() => onSelectPlan(plan.id)}
                >
                  {buttonLabel}
                </button>
              </article>
            );
          })}
        </div>
      )}

      <div className="plan-drawer-footer">
        <Link href="/pricing" className="text-link" onClick={onClose}>
          打开公开价格页 <Icon name="external" size={14} />
        </Link>
      </div>
    </Modal>
  );
}
