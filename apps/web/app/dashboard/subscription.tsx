'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import {
  yuan,
  type PlanView,
  type BillingSummary,
  type OrderView,
  type PageResult,
} from '../../../../packages/contracts/src/billing';
import { monthEnd } from '../../../../packages/billing/src/calendar';
import Modal from '../modal';
import { date, ErrorNotice, Icon, number, Skeleton } from '../ui';
import type { PaymentCapability } from '../../../../packages/contracts/src/payments';

export default function Subscription({
  planId,
  onClose,
  onComplete,
}: {
  planId: string;
  onClose(): void;
  onComplete(order: OrderView, payWithWechat: boolean): Promise<void>;
}) {
  const [plan, setPlan] = useState<PlanView>();
  const [summary, setSummary] = useState<BillingSummary>();
  const [capability, setCapability] = useState<PaymentCapability>();
  const [pending, setPending] = useState<OrderView>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const key = useRef<string>('');
  useEffect(() => {
    let active = true;
    setPlan(undefined);
    setSummary(undefined);
    Promise.all([
      api<PlanView[]>('/public/billing/plans'),
      api<BillingSummary>('/billing/summary'),
      api<PageResult<OrderView>>('/billing/orders?page=1'),
      api<PaymentCapability>('/billing/payments'),
    ])
      .then(([plans, billing, orders, payments]) => {
        if (!active) return;
        const found = plans.find((p) => p.id === planId && p.versions.length);
        setPlan(found);
        setSummary(billing);
        setCapability(payments);
        setError(found ? '' : '此套餐已下架或暂不可订阅，请重新选择套餐。');
        setPending(orders.items.find((o) => o.status === 'PENDING'));
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [planId, revision]);
  const subscription = summary?.subscription;
  const blocked = pending
    ? '你已有待确认收款的申请，请先处理现有订单。'
    : subscription?.nextPeriod
      ? '你已续订下个月，无需重复申请。'
      : subscription && subscription.planId !== planId
        ? '当前仅支持续订同一套餐；更换套餐请等待本期订阅到期。'
        : '';
  const version = plan?.versions[0];
  const startsAt = subscription ? summary!.nextResetAt : undefined;
  const endsAt = startsAt ? monthEnd(new Date(startsAt)).toISOString() : summary?.nextResetAt;
  async function submit() {
    if (!version || !accepted || blocked || busy) return;
    setBusy(true);
    setError('');
    if (!key.current)
      key.current = `sub_${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
    try {
      const order = await api<OrderView>('/billing/orders', 'POST', {
        planVersionId: version.id,
        idempotencyKey: key.current,
        acceptCalendarMonth: accepted,
      });
      await onComplete(order, Boolean(capability?.wechat.enabled));
    } catch (cause) {
      setError(messageOf(cause));
      if (cause instanceof ApiError && cause.status === 409) {
        setAccepted(false);
        key.current = '';
        setNotice('订阅信息已变化，请按最新套餐和周期重新确认。');
        setRevision((v) => v + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={subscription ? '确认续订' : '确认订阅'} onClose={onClose} busy={busy}>
      <h2>{subscription ? '确认续订' : '确认订阅'}</h2>
      <p className="muted">
        {plan?.name ?? '正在查询套餐'} · {subscription ? '下个自然月' : '当前自然月'}
      </p>
      {error && (
        <ErrorNotice
          message={error}
          retry={() => {
            setAccepted(false);
            setRevision((v) => v + 1);
          }}
        />
      )}
      {notice && (
        <p className="info-notice" role="status">
          {notice}
        </p>
      )}
      {!summary && !error && <Skeleton />}
      {version && summary && (
        <>
          <dl className="confirmation-details">
            <div>
              <dt>应付金额</dt>
              <dd className="amount">¥{yuan(version.priceMinor)}</dd>
            </div>
            <div>
              <dt>{subscription ? '下期积分' : '本期积分'}</dt>
              <dd>{number(version.monthlyCredits)}</dd>
            </div>
            <div>
              <dt>生效时间</dt>
              <dd>{startsAt ? date(startsAt) : '确认到账后'}</dd>
            </div>
            <div>
              <dt>本期截止</dt>
              <dd>
                {date(endsAt!)}
                <small>北京时间</small>
              </dd>
            </div>
          </dl>
          <div className="billing-policy">
            {subscription
              ? '下期积分于下月 1 日 00:00 生效，不提前计入本月可用。'
              : '月中开通仍收整月费用，发放完整积分。'}
            <br />
            当月未用完作废，不结转，不自动扣费。
          </div>
          {blocked ? (
            <div className="blocked-state">
              <Icon name="info" />
              <p>{blocked}</p>
              <Link href="/dashboard/billing" className="text-link" onClick={onClose}>
                查看订阅订单 →
              </Link>
            </div>
          ) : (
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => setAccepted(event.target.checked)}
              />
              我已了解自然月计费、月中开通及月底积分作废规则
            </label>
          )}
          <div className="confirmation-payment">
            <span>收款方式</span>
            <strong>
              {capability?.wechat.enabled ? '微信 Native 扫码支付' : '管理员人工确认'}
            </strong>
          </div>
          <p className="muted fine-print">
            {capability?.wechat.enabled
              ? '提交后自动打开微信支付二维码，确认到账后自动开通。'
              : '微信支付尚未启用；请联系管理员核对线下收款。'}
          </p>
          <button
            className="full-width"
            disabled={!accepted || Boolean(blocked) || busy}
            onClick={() => void submit()}
          >
            {busy ? '正在提交…' : '提交订阅申请'}
            <Icon name="arrow" size={17} />
          </button>
        </>
      )}
    </Modal>
  );
}
