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
import { isUpgrade, periodEnd } from '../../../../packages/contracts/src/subscription-policy';
import { creditsString } from '../../../../packages/contracts/src/credits';
import Modal from '../modal';
import { PlanBenefits } from '../plan-benefits';
import { PlanSaleBanner, PlanSaleCompare, planPrice, usePlanTime } from '../plan-sale';
import { date, ErrorNotice, Icon, number, Skeleton } from '../ui';
import type { PaymentCapability } from '../../../../packages/contracts/src/payments';
import { availableGrantCredits, creditBatchRows } from './billing/usage';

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
  const [consent, setConsent] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const key = useRef<{ quote: string; id: string }>(null);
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
        const found = plans.find((p) => p.id === planId);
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
  const fromTrial = subscription?.source === 'REGISTRATION_TRIAL';
  const now = usePlanTime(plan ? [plan] : undefined);
  const price = plan && planPrice(plan, now);
  const quote =
    plan && price ? `${plan.id}:${plan.revision}:${price.amountMinor}:${price.phase ?? ''}` : '';
  const accepted = Boolean(quote && quote === consent);
  const priceChanged = Boolean(quote && consent && !accepted);
  const upgrading = Boolean(
    subscription && subscription.planId !== planId && plan && isUpgrade(subscription, plan),
  );
  const retainedPreview = creditBatchRows(
    summary?.grants.filter((grant) => availableGrantCredits(grant) > 0n) ?? [],
  );
  const blocked = pending
    ? '你已有待确认收款的申请，请先处理现有订单。'
    : subscription && subscription.planId !== planId && !upgrading
      ? '有效期内只能升级到价格更高且积分更多的套餐，降级请等待套餐到期。'
      : subscription?.nextPeriod && !upgrading
        ? subscription.nextPeriod.source === 'GIFT'
          ? '你已获赠下一期，无需重复申请。'
          : subscription.nextPeriod.source === 'PROMOTION'
            ? '你已兑换下一期，无需重复申请。'
            : '你已续订下一期，无需重复申请。'
        : '';
  const startsAt = subscription && !upgrading ? subscription.endsAt : undefined;
  const endsAt = startsAt ? periodEnd(new Date(startsAt)).toISOString() : undefined;
  const title = fromTrial
    ? '确认开通正式套餐'
    : upgrading
      ? '确认升级'
      : subscription
        ? '确认续订'
        : '确认订阅';
  async function submit() {
    if (!plan || !price || !accepted || blocked || busy) return;
    setBusy(true);
    setError('');
    if (key.current?.quote !== quote)
      key.current = {
        quote,
        id: `sub_${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`,
      };
    try {
      const order = await api<OrderView>('/billing/orders', 'POST', {
        planId: plan.id,
        planRevision: plan.revision,
        idempotencyKey: key.current.id,
        acceptBillingRules: accepted,
        expectedPriceMinor: price.amountMinor,
      });
      await onComplete(order, Boolean(capability?.wechat.enabled));
    } catch (cause) {
      setError(messageOf(cause));
      if (cause instanceof ApiError && cause.status === 409) {
        setConsent('');
        key.current = null;
        setNotice('订阅信息已变化，请按最新套餐和周期重新确认。');
        setRevision((v) => v + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <h2>{title}</h2>
      <p className="muted">{plan?.name ?? '正在查询套餐'} · 每期 30 天</p>
      {error && (
        <ErrorNotice
          message={error}
          retry={() => {
            setConsent('');
            setRevision((v) => v + 1);
          }}
        />
      )}
      {(priceChanged || notice) && (
        <p className="info-notice" role="status">
          {priceChanged ? '套餐价格已变化，请确认最新金额后再提交。' : notice}
        </p>
      )}
      {!summary && !error && <Skeleton />}
      {plan && price && summary && (
        <>
          {price.sale && (
            <PlanSaleBanner sale={price.sale} now={now} compact className="confirmation-sale-bar" />
          )}
          <dl className="confirmation-details">
            <div className="confirmation-amount-row">
              <dt>应付金额</dt>
              <dd className="confirmation-amount-cell">
                <span className="amount">¥{yuan(price.amountMinor)}</span>
                {price.sale && (
                  <PlanSaleCompare
                    sale={price.sale}
                    regularPriceMinor={plan.priceMinor}
                    align="end"
                  />
                )}
              </dd>
            </div>
            <div>
              <dt>{subscription && !upgrading ? '下期积分' : '本期积分'}</dt>
              <dd>{number(plan.periodCredits)}</dd>
            </div>
            <div>
              <dt>{subscription && !upgrading ? '下期生效时间' : '生效时间'}</dt>
              <dd>{startsAt ? date(startsAt) : '确认到账后'}</dd>
            </div>
            <div>
              <dt>{subscription && !upgrading ? '下期截止' : '本期截止'}</dt>
              <dd>
                {endsAt ? date(endsAt) : '成功开通后满 30 天'}
                <small>北京时间</small>
              </dd>
            </div>
          </dl>
          <div className="confirmation-benefits">
            <h3>套餐权益</h3>
            <PlanBenefits
              benefits={plan.benefits}
              materialQuotaBytes={plan.materialQuotaBytes}
              features={plan.features}
              compact
            />
          </div>
          <div className="billing-policy">
            {upgrading
              ? fromTrial
                ? '确认到账后立即开通正式套餐。体验积分按原到期时间保留并优先扣除，新积分有效 30 天。'
                : '按新套餐全价支付。旧积分按原到期时间保留并优先扣除。新套餐的完整积分自开通起有效 30 天。'
              : subscription
                ? '下期积分于本期结束时生效，不提前计入本期可用。'
                : '确认到账并成功开通后发放完整积分，有效期固定为 30 天（720 小时）。'}
            {upgrading && retainedPreview.length > 0 && (
              <>
                <p>预计保留的积分以确认到账时的余额为准。</p>
                <ul>
                  {retainedPreview.map((grant) => (
                    <li key={grant.key}>
                      {grant.label} · {number(creditsString(grant.available))} 积分 ·{' '}
                      {grant.expiresAt ? (
                        <>
                          <time dateTime={grant.expiresAt}>{date(grant.expiresAt)}</time> 到期
                        </>
                      ) : (
                        '永久有效'
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {upgrading &&
              subscription?.nextPeriod &&
              (subscription.nextPeriod.source !== 'PURCHASE' ? (
                <p>
                  {subscription.nextPeriod.source === 'GIFT' ? '获赠' : '兑换'}的下期「
                  {subscription.nextPeriod.planName}」将顺延至新套餐到期后生效，保留完整 30 天。
                </p>
              ) : (
                <p>
                  已付下期「{subscription.nextPeriod.planName}
                  」保留，顺延至新套餐到期后生效，再享有完整 30 天；不退款、不抵扣本次费用。
                </p>
              ))}
            <br />
            每期未用完的积分到期作废，不结转，不自动扣费。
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
                onChange={(event) => {
                  setConsent(event.target.checked ? quote : '');
                  setNotice('');
                }}
              />
              我已了解 30 天有效期、升级积分保留及到期作废规则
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
