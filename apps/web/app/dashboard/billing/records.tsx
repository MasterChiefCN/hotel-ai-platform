'use client';
import { useEffect, useRef, useState } from 'react';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import {
  BILLING_PAGE_SIZES,
  ledgerKindLabel,
  orderStatusLabel,
  yuan,
  type LedgerView,
  type OrderView,
  type BillingPageResult,
} from '../../../../../packages/contracts/src/billing';
import { date, Icon, number, Skeleton } from '../../ui';
import { compactDate, ledgerKindTone, orderKindLabel, summarizeLedgerReason } from './format';

export default function BillingRecords({
  tab,
  onTabChange,
  ledger,
  orders,
  ledgerPage,
  orderPage,
  onPageChange,
  pageSize,
  onPageSizeChange,
  loading,
  busy,
  wechatEnabled,
  onRefresh,
  onOpenPayment,
  onCancelOrder,
}: {
  tab: 'ledger' | 'orders';
  onTabChange(tab: 'ledger' | 'orders'): void;
  ledger?: BillingPageResult<LedgerView>;
  orders?: BillingPageResult<OrderView>;
  ledgerPage: number;
  orderPage: number;
  onPageChange(page: number): void;
  pageSize: number;
  onPageSizeChange(pageSize: number): void;
  loading: boolean;
  busy: boolean;
  wechatEnabled: boolean;
  onRefresh(): void;
  onOpenPayment(orderId: string): void;
  onCancelOrder(order: OrderView): void;
}) {
  const [expandedReasonId, setExpandedReasonId] = useState<string>();
  const [copiedOrderNo, setCopiedOrderNo] = useState<string>();
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const recordsRef = useRef<HTMLElement>(null);
  const scrollAfterPageChange = useRef(false);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const activePage = tab === 'ledger' ? ledgerPage : orderPage;
  const total = (tab === 'ledger' ? ledger?.total : orders?.total) ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (loading) return;
    scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    if (scrollAfterPageChange.current && window.matchMedia('(max-width: 600px)').matches) {
      recordsRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    scrollAfterPageChange.current = false;
  }, [tab, activePage, pageSize, loading]);

  function changePage(page: number) {
    scrollAfterPageChange.current = true;
    onPageChange(page);
  }

  function changePageSize(size: number) {
    scrollAfterPageChange.current = true;
    onPageSizeChange(size);
  }

  async function copyOrderNo(orderNo: string) {
    try {
      await navigator.clipboard?.writeText(orderNo);
      setCopiedOrderNo(orderNo);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedOrderNo(undefined), 1500);
    } catch {
      // Clipboard unavailable in restricted browser contexts; ignore silently.
    }
  }

  return (
    <section className="billing-records" ref={recordsRef}>
      <div className="billing-toolbar">
        <div className="tabs" role="tablist" aria-label="账务记录">
          <button
            role="tab"
            id="ledger-tab"
            aria-selected={tab === 'ledger'}
            aria-controls="ledger-panel"
            onClick={() => onTabChange('ledger')}
          >
            积分明细
          </button>
          <button
            role="tab"
            id="orders-tab"
            aria-selected={tab === 'orders'}
            aria-controls="orders-panel"
            onClick={() => onTabChange('orders')}
          >
            订阅订单
          </button>
        </div>
        <div className="billing-toolbar-actions">
          <span className="billing-tz">北京时间</span>
          <button className="text-button" disabled={loading} onClick={onRefresh}>
            <Icon name="refresh" size={16} />
            刷新积分
          </button>
        </div>
      </div>

      <div
        className="table-panel"
        role="tabpanel"
        id={`${tab}-panel`}
        aria-labelledby={`${tab}-tab`}
        aria-busy={loading}
      >
        <div
          className={`table-scroll billing-records-scroll${loading ? ' is-loading' : ''}`}
          ref={scrollRef}
          role="region"
          aria-label={tab === 'ledger' ? '积分明细列表' : '订阅订单列表'}
          tabIndex={0}
        >
          {loading && <Skeleton label="正在加载账务记录" />}
          <div className="billing-records-content" aria-hidden={loading} inert={loading}>
            <table>
              {tab === 'ledger' ? (
                <>
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>类型</th>
                      <th>积分变动</th>
                      <th>说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger?.items.map((entry) => {
                      const summaryText = summarizeLedgerReason(entry.reason);
                      const hasFullDetail =
                        summaryText !== entry.reason || entry.reason.length > 22;
                      const isExpanded = expandedReasonId === entry.id;
                      const deltaRemaining = parseCredits(entry.deltaRemaining);
                      const deltaHeld = parseCredits(entry.deltaHeld);
                      const amountClass =
                        deltaRemaining > 0n ? 'billing-numeric positive' : 'billing-numeric';
                      return (
                        <tr key={entry.id}>
                          <td title={date(entry.createdAt)}>{compactDate(entry.createdAt)}</td>
                          <td>
                            <span className={`ledger-kind ${ledgerKindTone(entry.kind)}`}>
                              {ledgerKindLabel[entry.kind] ?? entry.kind}
                            </span>
                          </td>
                          <td className={amountClass}>
                            {deltaRemaining > 0n ? '+' : ''}
                            {number(entry.deltaRemaining)}
                            {deltaHeld !== 0n && (
                              <small>
                                冻结 {deltaHeld > 0n ? '+' : ''}
                                {number(entry.deltaHeld)}
                              </small>
                            )}
                          </td>
                          <td className="ledger-reason-cell">
                            {hasFullDetail ? (
                              <button
                                type="button"
                                className={`ledger-reason-toggle ${isExpanded ? 'expanded' : ''}`}
                                title={entry.reason}
                                aria-expanded={isExpanded}
                                onClick={() =>
                                  setExpandedReasonId(isExpanded ? undefined : entry.id)
                                }
                              >
                                <span>{isExpanded ? entry.reason : summaryText}</span>
                              </button>
                            ) : (
                              <span className="ledger-reason">{summaryText}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </>
              ) : (
                <>
                  <thead>
                    <tr>
                      <th>申请时间 / 单号</th>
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
                          <span title={date(order.createdAt)}>{compactDate(order.createdAt)}</span>
                          <small className="order-no-row">
                            <code>{order.orderNo}</code>
                            <button
                              type="button"
                              className="copy-mini"
                              aria-label={`复制订单号 ${order.orderNo}`}
                              title={copiedOrderNo === order.orderNo ? '已复制' : '复制订单号'}
                              onClick={() => void copyOrderNo(order.orderNo)}
                            >
                              <Icon
                                name={copiedOrderNo === order.orderNo ? 'check' : 'copy'}
                                size={12}
                              />
                            </button>
                          </small>
                        </td>
                        <td>
                          <div className="order-plan-row">
                            <span>{order.planName}</span>
                            <span className="order-kind-tag">{orderKindLabel[order.kind]}</span>
                          </div>
                          <small>
                            {order.scheduleConfirmed
                              ? `${compactDate(order.startsAt)} – ${compactDate(order.endsAt)}`
                              : order.kind === 'RENEW'
                                ? `预计 ${compactDate(order.startsAt)} 生效 · 30 天`
                                : '开通后 30 天有效'}
                            {order.terminatedAt && ` · ${compactDate(order.terminatedAt)} 升级结束`}
                          </small>
                        </td>
                        <td className="billing-numeric">¥{yuan(order.amountMinor)}</td>
                        <td>
                          <span className={`order-status ${order.status.toLowerCase()}`}>
                            {orderStatusLabel[order.status]}
                          </span>
                        </td>
                        <td>
                          {order.status === 'PENDING' ? (
                            <div className="order-actions">
                              {(wechatEnabled || order.paymentProvider === 'WECHAT') && (
                                <button
                                  className="text-button"
                                  disabled={busy}
                                  onClick={() => onOpenPayment(order.id)}
                                >
                                  微信支付 / 查单
                                </button>
                              )}
                              <button
                                className="text-button danger-text"
                                disabled={busy}
                                onClick={() => onCancelOrder(order)}
                              >
                                取消申请
                              </button>
                            </div>
                          ) : order.paymentProvider === 'WECHAT' ? (
                            <button
                              className="text-button"
                              disabled={busy}
                              onClick={() => onOpenPayment(order.id)}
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
          </div>
        </div>

        <div className="pagination billing-pagination">
          <small aria-live="polite">共 {total} 条记录</small>
          <div className="billing-pagination-controls">
            <label className="billing-page-size">
              每页
              <select
                aria-label="每页条数"
                value={pageSize}
                disabled={loading}
                onChange={(event) => changePageSize(Number(event.target.value))}
              >
                {BILLING_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size} 条
                  </option>
                ))}
              </select>
            </label>
            <button
              className="icon-button outline"
              aria-label="上一页"
              disabled={activePage <= 1 || loading}
              onClick={() => changePage(activePage - 1)}
            >
              ‹
            </button>
            <span aria-label={`第 ${activePage} 页，共 ${pageCount} 页`}>
              {activePage} / {pageCount}
            </span>
            <button
              className="icon-button outline"
              aria-label="下一页"
              disabled={activePage >= pageCount || loading}
              onClick={() => changePage(activePage + 1)}
            >
              ›
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
