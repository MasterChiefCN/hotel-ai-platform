'use client';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  ledgerKindLabel,
  orderStatusLabel,
  yuan,
  type PageResult,
  type LedgerView,
  type OrderView,
} from '../../../../../packages/contracts/src/billing';
import { date, ErrorNotice, Icon, number, PageHeading, Skeleton } from '../../ui';
import { useDashboard } from '../shell';
import Usage from '../usage';
import type { PaymentCapability } from '../../../../../packages/contracts/src/payments';

export default function Billing() {
  const router = useRouter();
  const { summary, summaryError, refresh, revision, openSubscription, openPayment } =
    useDashboard();
  const [tab, setTab] = useState<'ledger' | 'orders'>('ledger');
  const [orders, setOrders] = useState<PageResult<OrderView>>();
  const [ledger, setLedger] = useState<PageResult<LedgerView>>();
  const [orderPage, setOrderPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [capability, setCapability] = useState<PaymentCapability>();
  useEffect(() => {
    api<PaymentCapability>('/billing/payments')
      .then(setCapability)
      .catch((e) => setError(messageOf(e)));
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api<PageResult<OrderView>>(`/billing/orders?page=${orderPage}`),
      api<PageResult<LedgerView>>(`/billing/ledger?page=${ledgerPage}`),
    ])
      .then(([o, l]) => {
        if (active) {
          setOrders(o);
          setLedger(l);
          setError('');
        }
      })
      .catch((cause) => {
        if (active) {
          if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
          else setError(messageOf(cause));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision, orderPage, ledgerPage, router]);
  async function cancel(order: OrderView) {
    setBusy(true);
    setNotice('');
    try {
      await api(`/billing/orders/${order.id}/cancel`, 'POST');
      setNotice('订阅申请已取消。');
      await refresh();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  const subscription = summary?.subscription;
  const pending = orders?.items.find((order) => order.status === 'PENDING');
  const pendingWechat = Boolean(
    capability?.wechat.enabled || pending?.paymentProvider === 'WECHAT',
  );
  const activePage = tab === 'ledger' ? ledgerPage : orderPage;
  const total = (tab === 'ledger' ? ledger?.total : orders?.total) ?? 0;
  function changePage(page: number) {
    if (tab === 'ledger') setLedgerPage(page);
    else setOrderPage(page);
  }
  return (
    <section className="billing-page">
      <PageHeading title="订阅与积分" description="查看当前套餐、积分流水与订阅申请。">
        <Link href="/pricing" className="button outline">
          查看套餐 <Icon name="external" size={16} />
        </Link>
      </PageHeading>
      {summaryError && <ErrorNotice message={summaryError} retry={() => void refresh()} />}
      {error && <ErrorNotice message={error} retry={() => void refresh()} />}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      {pending && (
        <div className="info-notice">
          <Icon name="info" />
          <div>
            <strong>{pendingWechat ? '订阅订单待付款' : '订阅申请待确认收款'}</strong>
            <p>
              {pendingWechat
                ? '可使用微信扫码支付，确认到账后自动开通套餐。付款截止：'
                : '请联系管理员核对线下收款，确认后套餐与积分才会生效。申请截止：'}
              {date(pending.expiresAt)}。
            </p>
          </div>
          <button
            className="text-button"
            onClick={() => (pendingWechat ? openPayment(pending.id) : setTab('orders'))}
          >
            {pendingWechat ? '微信扫码支付 →' : '查看订单 →'}
          </button>
        </div>
      )}
      {!summary && !summaryError && <Skeleton />}
      {summary && (
        <div className="panel subscription-panel">
          <div className="subscription-header">
            <div>
              <div className="plan-title">
                <h2>{subscription?.planName ?? '尚未订阅'}</h2>
                {subscription && <span className="badge blue">使用中</span>}
              </div>
              {subscription ? (
                <>
                  <p className="subscription-price">
                    ¥{yuan(subscription.priceMinor).replace(/\.00$/, '')} / 30 天 ·{' '}
                    {number(subscription.periodCredits)} 积分 / 30 天
                  </p>
                  <small>本期至 {date(subscription.endsAt)}（北京时间）</small>
                </>
              ) : (
                <p className="muted">选择订阅套餐，开启更多可能。</p>
              )}
            </div>
            <div className="renew-action">
              {subscription ? (
                <button
                  disabled={Boolean(subscription.nextPeriod) || Boolean(pending)}
                  onClick={() => openSubscription(subscription.planId)}
                >
                  {subscription.nextPeriod ? '下期已续订' : pending ? '申请待确认' : '续订下一期'}
                </button>
              ) : (
                <Link href="/pricing" className="button">
                  选择套餐 <Icon name="arrow" size={17} />
                </Link>
              )}
              <Link href="/pricing" className="text-link">
                查看升级套餐
              </Link>
              <small>不自动扣费</small>
            </div>
          </div>
          <div className="billing-usage">
            <Usage summary={summary} />
            <div className="balance-metrics">
              <div>
                <span>可用</span>
                <strong data-testid="available-credits">{number(summary.available)}</strong>
              </div>
              <div>
                <span>本期已用</span>
                <strong>{number(summary.periodUsed)}</strong>
              </div>
              <div>
                <span>冻结中</span>
                <strong>{number(summary.held)}</strong>
              </div>
              <small>本期未用完积分到期作废；已付下期在本期结束后生效。</small>
            </div>
          </div>
          {subscription?.nextPeriod && (
            <p className="next-period">
              下期：{subscription.nextPeriod.planName} ·{' '}
              {number(subscription.nextPeriod.periodCredits)} 积分 ·{' '}
              {date(subscription.nextPeriod.startsAt)} 生效，至{' '}
              {date(subscription.nextPeriod.endsAt)} 到期
            </p>
          )}
        </div>
      )}
      <div className="billing-toolbar">
        <div className="tabs" role="tablist" aria-label="账务记录">
          <button
            role="tab"
            id="ledger-tab"
            aria-selected={tab === 'ledger'}
            aria-controls="ledger-panel"
            onClick={() => setTab('ledger')}
          >
            积分明细
          </button>
          <button
            role="tab"
            id="orders-tab"
            aria-selected={tab === 'orders'}
            aria-controls="orders-panel"
            onClick={() => setTab('orders')}
          >
            订阅订单
          </button>
        </div>
        <button className="text-button" disabled={loading} onClick={() => void refresh()}>
          <Icon name="refresh" size={16} />
          刷新积分
        </button>
      </div>
      <div
        className="table-panel"
        role="tabpanel"
        id={`${tab}-panel`}
        aria-labelledby={`${tab}-tab`}
        aria-busy={loading}
      >
        {loading ? (
          <Skeleton label="正在加载账务记录" />
        ) : (
          <>
            <div className="table-scroll">
              <table>
                {tab === 'ledger' ? (
                  <>
                    <thead>
                      <tr>
                        <th>时间（北京时间）</th>
                        <th>类型</th>
                        <th>积分变化</th>
                        <th>说明</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger?.items.map((entry) => (
                        <tr key={entry.id}>
                          <td>{date(entry.createdAt)}</td>
                          <td>{ledgerKindLabel[entry.kind] ?? entry.kind}</td>
                          <td className={parseCredits(entry.deltaRemaining) > 0n ? 'positive' : ''}>
                            {parseCredits(entry.deltaRemaining) > 0n ? '+' : ''}
                            {number(entry.deltaRemaining)}
                            {parseCredits(entry.deltaHeld) !== 0n && (
                              <small>
                                冻结 {parseCredits(entry.deltaHeld) > 0n ? '+' : ''}
                                {number(entry.deltaHeld)}
                              </small>
                            )}
                          </td>
                          <td>{entry.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                ) : (
                  <>
                    <thead>
                      <tr>
                        <th>申请时间（北京时间）</th>
                        <th>套餐 / 周期</th>
                        <th>金额</th>
                        <th>状态</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders?.items.map((order) => (
                        <tr key={order.id}>
                          <td>
                            {date(order.createdAt)}
                            <small>{order.orderNo}</small>
                          </td>
                          <td>
                            {order.planName}
                            <small>
                              {order.scheduleConfirmed
                                ? `${date(order.startsAt)} — ${date(order.endsAt)}`
                                : order.kind === 'RENEW'
                                  ? `预计 ${date(order.startsAt)} 生效，有效 30 天`
                                  : '成功开通后有效 30 天'}
                              {order.terminatedAt &&
                                `（已于 ${date(order.terminatedAt)} 升级结束）`}
                            </small>
                          </td>
                          <td>¥{yuan(order.amountMinor)}</td>
                          <td>
                            <span className={`order-status ${order.status.toLowerCase()}`}>
                              {orderStatusLabel[order.status]}
                            </span>
                          </td>
                          <td>
                            {order.status === 'PENDING' ? (
                              <div className="order-actions">
                                {(capability?.wechat.enabled ||
                                  order.paymentProvider === 'WECHAT') && (
                                  <button
                                    className="text-button"
                                    disabled={busy}
                                    onClick={() => openPayment(order.id)}
                                  >
                                    微信支付 / 查单
                                  </button>
                                )}
                                <button
                                  className="text-button"
                                  disabled={busy}
                                  onClick={() => void cancel(order)}
                                >
                                  取消申请
                                </button>
                              </div>
                            ) : order.paymentProvider === 'WECHAT' ? (
                              <button
                                className="text-button"
                                disabled={busy}
                                onClick={() => openPayment(order.id)}
                              >
                                查询微信支付
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                )}
              </table>
            </div>
            {total === 0 && (
              <div className="empty-state">
                <Icon name={tab === 'ledger' ? 'document' : 'card'} size={30} />
                <h3>{tab === 'ledger' ? '暂无积分记录' : '暂无订阅订单'}</h3>
                <p>
                  {tab === 'ledger'
                    ? '积分发放与使用记录将在这里显示。'
                    : '你的订阅申请将在这里显示。'}
                </p>
              </div>
            )}
            <div className="pagination">
              <small>共 {total} 条记录</small>
              <div>
                <button
                  className="icon-button outline"
                  aria-label="上一页"
                  disabled={activePage <= 1 || loading}
                  onClick={() => changePage(activePage - 1)}
                >
                  ‹
                </button>
                <span>{activePage}</span>
                <button
                  className="icon-button outline"
                  aria-label="下一页"
                  disabled={activePage * 20 >= total || loading}
                  onClick={() => changePage(activePage + 1)}
                >
                  ›
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      <div className="info-notice billing-note">
        <Icon name="info" />
        <span>
          {capability?.wechat.enabled
            ? '支持微信扫码支付，确认到账后自动开通套餐。'
            : '订阅申请需管理员确认线下收款，微信支付暂未开放。'}
        </span>
      </div>
    </section>
  );
}
