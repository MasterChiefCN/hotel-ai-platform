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
import { ErrorNotice, Icon, number, Skeleton } from '../../ui';
import { shortYuan } from './format';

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
  const [plans, setPlans] = useState<PlanView[]>();
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    api<PlanView[]>('/billing/plans')
      .then((value) => {
        if (!active) return;
        setPlans(
          value
            .filter((plan) => plan.versions.length > 0)
            .sort((a, b) => {
              const diff = BigInt(a.versions[0]!.priceMinor) - BigInt(b.versions[0]!.priceMinor);
              return diff < 0n ? -1 : diff > 0n ? 1 : 0;
            }),
        );
      })
      .catch((cause) => {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
        else setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [reloadKey, router]);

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
            const version = plan.versions[0]!;
            const isCurrent = subscription?.planId === plan.id;
            const upgradable = Boolean(
              subscription && !isCurrent && isUpgrade(subscription, version),
            );
            const downgradeBlocked = Boolean(subscription && !isCurrent && !upgradable);
            const isBlocked =
              Boolean(pending) ||
              downgradeBlocked ||
              Boolean(isCurrent && subscription?.nextPeriod);

            let buttonLabel = '选择此套餐';
            if (pending) buttonLabel = '已有待处理订单';
            else if (isCurrent)
              buttonLabel = subscription?.nextPeriod ? '下期已续订' : '续订此套餐';
            else if (upgradable) buttonLabel = '升级到此套餐';
            else if (downgradeBlocked) buttonLabel = '暂不可切换';

            const cardClass = [
              'plan-drawer-card',
              isCurrent && 'current',
              upgradable && 'upgradable',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <article key={plan.id} className={cardClass}>
                <div className="plan-drawer-card-head">
                  <div className="plan-title">
                    <h3>{plan.name}</h3>
                    {isCurrent && <span className="badge blue">使用中</span>}
                    {upgradable && <span className="badge green">可升级</span>}
                  </div>
                  <div className="plan-drawer-price">
                    <strong>{shortYuan(version.priceMinor)}</strong>
                    <span>/ 30 天</span>
                  </div>
                </div>

                <p className="plan-drawer-credits">{number(version.periodCredits)} 积分 / 期</p>

                {upgradable && (
                  <small className="plan-drawer-hint">升级后立即替换本期剩余积分并重算 30 天</small>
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
