'use client';
import { useEffect, useState } from 'react';
import {
  planSaleStatus,
  type PlanSaleView,
  type PlanView,
} from '../../../packages/contracts/src/billing';
import { formatCompactYuan, planSaleSavingsMinor } from './plan-sale-format';
import { date } from './ui';

export { formatCompactYuan, planSaleSavingsMinor };

export function usePlanTime(plans: PlanView[] | undefined) {
  const serverTime = plans?.[0]?.serverTime;
  const lastEnd = Math.max(
    0,
    ...(plans?.map((plan) => {
      const sale = plan.sale;
      return sale ? Date.parse(sale.endsAt) : 0;
    }) ?? []),
  );
  const [sample, setSample] = useState<{ serverTime: number; now: number }>();
  useEffect(() => {
    if (serverTime === undefined || lastEnd <= serverTime) return;
    const receivedAt = performance.now();
    const update = () => {
      const now = serverTime + (performance.now() - receivedAt);
      setSample({ serverTime, now });
      if (now >= lastEnd) window.clearInterval(timer);
    };
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [serverTime, lastEnd]);
  return sample && sample.serverTime === serverTime ? sample.now : (serverTime ?? 0);
}

export function planPrice(plan: PlanView, now: number) {
  const phase = plan.sale ? planSaleStatus(plan.sale, now) : null;
  const sale = phase === 'ACTIVE' ? plan.sale : null;
  return { amountMinor: sale?.priceMinor ?? plan.priceMinor, sale, phase };
}

export function PlanSaleSavingsPill({
  sale,
  regularPriceMinor,
}: {
  sale: PlanSaleView;
  regularPriceMinor: string;
}) {
  const savings = planSaleSavingsMinor(sale, regularPriceMinor);
  if (!savings) return null;
  return <span className="plan-sale-save-pill">立省 ¥{formatCompactYuan(savings)}</span>;
}

export function PlanSaleCompare({
  sale,
  regularPriceMinor,
  showSavings = true,
  align = 'start',
  className,
}: {
  sale: PlanSaleView;
  regularPriceMinor: string;
  showSavings?: boolean;
  align?: 'start' | 'end';
  className?: string;
}) {
  if (!sale.showCompareAtPrice) return null;
  return (
    <span
      className={`plan-sale-compare${align === 'end' ? ' align-end' : ''}${className ? ` ${className}` : ''}`}
    >
      <span className="plan-sale-compare-label">
        原价 <del>¥{formatCompactYuan(regularPriceMinor)}</del>
      </span>
      {showSavings && <PlanSaleSavingsPill sale={sale} regularPriceMinor={regularPriceMinor} />}
    </span>
  );
}

export function PlanSaleBanner({
  sale,
  now,
  compact = false,
  className,
}: {
  sale: PlanSaleView;
  now: number;
  compact?: boolean;
  className?: string;
}) {
  const secondsLeft = Math.max(0, Math.ceil((Date.parse(sale.endsAt) - now) / 1000));
  const days = Math.floor(secondsLeft / 86400);
  const time = [
    Math.floor((secondsLeft % 86400) / 3600),
    Math.floor((secondsLeft % 3600) / 60),
    secondsLeft % 60,
  ]
    .map((part) => part.toString().padStart(2, '0'))
    .join(':');
  const urgent = secondsLeft > 0 && secondsLeft < 86400;
  return (
    <div
      className={`plan-sale-bar${compact ? ' compact' : ''}${urgent ? ' is-urgent' : ''}${className ? ` ${className}` : ''}`}
      role="timer"
      aria-label={`限时优惠，截止 ${date(sale.endsAt)}（北京时间）`}
      title={`${date(sale.endsAt)}（北京时间）截止`}
    >
      <span className="plan-sale-badge">
        <span className="plan-sale-dot" aria-hidden="true" />
        限时优惠
      </span>
      <span className="plan-sale-timer">
        <span className="plan-sale-timer-label">距结束</span>
        <span className="plan-sale-clock">
          {days > 0 ? `${days} 天 ` : ''}
          {time}
        </span>
      </span>
    </div>
  );
}
