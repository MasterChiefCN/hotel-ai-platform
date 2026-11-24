'use client';
import { useEffect, useState } from 'react';
import {
  planSaleStatus,
  yuan,
  type PlanSaleView,
  type PlanView,
} from '../../../packages/contracts/src/billing';
import { date } from './ui';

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

export function PlanSaleDetails({
  sale,
  regularPriceMinor,
  now,
}: {
  sale: PlanSaleView;
  regularPriceMinor: string;
  now: number;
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
  return (
    <div className="plan-sale-details">
      {sale.showCompareAtPrice && (
        <span className="plan-sale-comparison">
          平时售价 <del>¥{yuan(regularPriceMinor).replace(/\.00$/, '')}</del>
        </span>
      )}
      <span
        className="plan-sale-countdown"
        role="timer"
        aria-label={`限时优惠，截止 ${date(sale.endsAt)}（北京时间）`}
        title={`${date(sale.endsAt)}（北京时间）截止`}
      >
        限时优惠 · 距结束 {days > 0 ? `${days} 天 ` : ''}
        <span>{time}</span>
      </span>
    </div>
  );
}
