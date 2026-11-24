import { useEffect, useState } from 'react';
import { Form, Input, Switch } from 'antd';
import {
  planSaleStatus,
  yuan,
  type PlanSaleView,
} from '../../../../../packages/contracts/src/billing';
import {
  formatBeijingTime,
  formatPriceYuan,
  fromBeijingInputValue,
  toBeijingInputValue,
} from '../../shared/format';

export type PlanSaleDraft = {
  enabled: boolean;
  priceYuan: string;
  startsAt: string | null;
  endsAt: string | null;
  showCompareAtPrice: boolean;
};

export function planSaleDraft(sale?: PlanSaleView | null): PlanSaleDraft {
  return {
    enabled: Boolean(sale),
    priceYuan: sale ? yuan(sale.priceMinor) : '',
    startsAt: sale?.startsAt ?? null,
    endsAt: sale?.endsAt ?? null,
    showCompareAtPrice: sale?.showCompareAtPrice ?? false,
  };
}

export function PlanSaleEditor({
  value,
  onChange,
  disabled,
}: {
  value: PlanSaleDraft;
  onChange(value: PlanSaleDraft): void;
  disabled: boolean;
}) {
  return (
    <fieldset className="plan-sale-editor">
      <legend>限时优惠</legend>
      <Form.Item label="启用限时优惠" htmlFor="billing-plan-sale-on">
        <Switch
          id="billing-plan-sale-on"
          checked={value.enabled}
          disabled={disabled}
          onChange={(enabled) => onChange({ ...value, enabled })}
        />
      </Form.Item>
      {value.enabled && (
        <>
          <Form.Item label="活动价（人民币元）" htmlFor="billing-plan-sale-price" required>
            <Input
              id="billing-plan-sale-price"
              inputMode="decimal"
              value={value.priceYuan}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, priceYuan: event.target.value })}
            />
          </Form.Item>
          <div className="form-grid">
            <Form.Item label="开始时间（北京时间）" htmlFor="billing-plan-sale-start" required>
              <Input
                id="billing-plan-sale-start"
                type="datetime-local"
                value={toBeijingInputValue(value.startsAt)}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...value, startsAt: fromBeijingInputValue(event.target.value) })
                }
              />
            </Form.Item>
            <Form.Item label="结束时间（北京时间）" htmlFor="billing-plan-sale-end" required>
              <Input
                id="billing-plan-sale-end"
                type="datetime-local"
                value={toBeijingInputValue(value.endsAt)}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...value, endsAt: fromBeijingInputValue(event.target.value) })
                }
              />
            </Form.Item>
          </div>
          <Form.Item
            label="显示划线价"
            htmlFor="billing-plan-sale-compare"
            extra="开启后，活动期间将每期价格标为「平时售价」。"
          >
            <Switch
              id="billing-plan-sale-compare"
              checked={value.showCompareAtPrice}
              disabled={disabled}
              onChange={(showCompareAtPrice) => onChange({ ...value, showCompareAtPrice })}
            />
          </Form.Item>
          <p className="plan-benefits-description">关闭限时优惠并保存，可提前结束活动。</p>
        </>
      )}
    </fieldset>
  );
}

export function PlanSaleSummary({ sale, serverTime }: { sale: PlanSaleView; serverTime: number }) {
  const { startsAt, endsAt } = sale;
  const [status, setStatus] = useState(() => planSaleStatus(sale, serverTime));
  useEffect(() => {
    const receivedAt = performance.now();
    let timer: number | undefined;
    const update = () => {
      const now = serverTime + (performance.now() - receivedAt);
      const status = planSaleStatus({ startsAt, endsAt }, now);
      setStatus(status);
      if (status === 'ENDED') return;
      const changeAt = Date.parse(status === 'SCHEDULED' ? startsAt : endsAt);
      timer = window.setTimeout(update, Math.min(changeAt - now + 1, 2147483647));
    };
    update();
    return () => window.clearTimeout(timer);
  }, [serverTime, startsAt, endsAt]);
  return (
    <span title={`${formatBeijingTime(startsAt, false)} 至 ${formatBeijingTime(endsAt, false)}`}>
      {formatPriceYuan(sale.priceMinor)} ·{' '}
      {{ SCHEDULED: '待开始', ACTIVE: '进行中', ENDED: '已结束' }[status]}
    </span>
  );
}
