'use client';
import { useEffect, useRef, useState } from 'react';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import {
  BILLING_PAGE_SIZES,
  ledgerEntryLabel,
  orderStatusLabel,
  subscriptionGiftStatusLabel,
  yuan,
  type LedgerView,
  type OrderView,
  type BillingPageResult,
  type SubscriptionGiftView,
} from '../../../../../packages/contracts/src/billing';
import { date, Icon, number, Skeleton } from '../../ui';
import {
  compactDate,
  compactLedgerTime,
  LEDGER_FILTER_OPTIONS,
  ledgerKindTone,
  orderKindLabel,
  summarizeLedgerReason,
  type LedgerFilterKey,
} from './format';

export type BillingRecordsTab = 'ledger' | 'orders' | 'gifts';
const tabLabels = { ledger: '积分明细', orders: '订阅订单', gifts: '赠送记录' };

export default function BillingRecords({
  tab,
  onTabChange,
  ledger,
  orders,
  gifts,
  ledgerFilter,
  onLedgerFilterChange,
  ledgerPage,
  orderPage,
  giftPage,
  onPageChange,
  pageSize,
  onPageSizeChange,
  loading,
  busy,
  wechatEnabled,
  onOpenPayment,
  onCancelOrder,
}: {
  tab: BillingRecordsTab;
  onTabChange(tab: BillingRecordsTab): void;
  ledger?: BillingPageResult<LedgerView>;
  orders?: BillingPageResult<OrderView>;
  gifts?: BillingPageResult<SubscriptionGiftView>;
  ledgerFilter: LedgerFilterKey;
  onLedgerFilterChange(filter: LedgerFilterKey): void;
  ledgerPage: number;
  orderPage: number;
  giftPage: number;
  onPageChange(page: number): void;
  pageSize: number;
  onPageSizeChange(pageSize: number): void;
  loading: boolean;
  busy: boolean;
  wechatEnabled: boolean;
  onOpenPayment(orderId: string): void;
  onCancelOrder(order: OrderView): void;
}) {
  const [expandedReasonId, setExpandedReasonId] = useState<string>();
  const [copiedOrderNo, setCopiedOrderNo] = useState<string>();
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordsRef = useRef<HTMLElement>(null);
  const scrollAfterUpdate = useRef(false);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const activePage = { ledger: ledgerPage, orders: orderPage, gifts: giftPage }[tab];
  const total = { ledger, orders, gifts }[tab]?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (loading || !scrollAfterUpdate.current) return;
    scrollAfterUpdate.current = false;
    const node = recordsRef.current;
    if (!node) return;
    const narrow = window.matchMedia('(max-width: 600px)').matches;
    if (narrow || node.getBoundingClientRect().top < 0) {
      node.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [tab, activePage, pageSize, ledgerFilter, loading]);

  function changePage(page: number) {
    scrollAfterUpdate.current = true;
    onPageChange(page);
  }

  function changePageSize(size: number) {
    scrollAfterUpdate.current = true;
    onPageSizeChange(size);
  }

  function changeFilter(filter: LedgerFilterKey) {
    scrollAfterUpdate.current = true;
    onLedgerFilterChange(filter);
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

  const isFilteredEmpty = tab === 'ledger' && total === 0 && ledgerFilter !== 'ALL';

  return (
    <section className="billing-records table-panel" ref={recordsRef}>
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
            {ledger && ledgerFilter === 'ALL' && (
              <span className="bl-tab-count bl-num" aria-hidden="true">
                {ledger.total}
              </span>
            )}
          </button>
          <button
            role="tab"
            id="orders-tab"
            aria-selected={tab === 'orders'}
            aria-controls="orders-panel"
            onClick={() => onTabChange('orders')}
          >
            订阅订单
            {orders && (
              <span className="bl-tab-count bl-num" aria-hidden="true">
                {orders.total}
              </span>
            )}
          </button>
          <button
            role="tab"
            id="gifts-tab"
            aria-selected={tab === 'gifts'}
            aria-controls="gifts-panel"
            onClick={() => onTabChange('gifts')}
          >
            赠送记录
          </button>
        </div>
        <div className="billing-toolbar-actions">
          {tab === 'ledger' && (
            <div className="bl-filter-pills" role="group" aria-label="流水类型筛选">
              {LEDGER_FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`bl-filter-pill${ledgerFilter === opt.key ? ' is-active' : ''}`}
                  aria-pressed={ledgerFilter === opt.key}
                  onClick={() => changeFilter(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          <span className="billing-tz">北京时间</span>
        </div>
      </div>

      <div
        className="billing-panel-body"
        role="tabpanel"
        id={`${tab}-panel`}
        aria-labelledby={`${tab}-tab`}
        aria-busy={loading}
      >
        <div
          className={`table-scroll billing-records-scroll${loading ? ' is-loading' : ''}`}
          role="region"
          aria-label={`${tabLabels[tab]}列表`}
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
                      <th>说明</th>
                      <th className="bl-col-right">积分变动</th>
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
                        deltaRemaining > 0n
                          ? 'billing-numeric bl-col-right positive'
                          : deltaRemaining < 0n
                            ? 'billing-numeric bl-col-right negative'
                            : 'billing-numeric bl-col-right muted';
                      return (
                        <tr key={entry.id}>
                          <td title={date(entry.createdAt)}>
                            {compactLedgerTime(entry.createdAt)}
                          </td>
                          <td>
                            <span className={`ledger-kind ${ledgerKindTone(entry.kind)}`}>
                              <i className="bl-dot" aria-hidden="true" />
                              {ledgerEntryLabel(entry)}
                            </span>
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
                                <small aria-hidden="true">{isExpanded ? '收起 ▴' : '详情 ▾'}</small>
                              </button>
                            ) : (
                              <span className="ledger-reason">{summaryText}</span>
                            )}
                            {entry.checkInExpiresAt !== undefined && (
                              <small className="bl-check-in-expiry">
                                {entry.checkInExpiresAt ? (
                                  <>
                                    <time dateTime={entry.checkInExpiresAt}>
                                      {compactDate(entry.checkInExpiresAt)}
                                    </time>{' '}
                                    到期
                                  </>
                                ) : (
                                  '永久有效'
                                )}
                              </small>
                            )}
                          </td>
                          <td className={amountClass}>
                            {deltaRemaining > 0n ? '+' : ''}
                            {number(entry.deltaRemaining)}
                            {deltaHeld !== 0n && (
                              <small className="bl-held-delta">
                                冻结 {deltaHeld > 0n ? '+' : ''}
                                {number(entry.deltaHeld)}
                              </small>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </>
              ) : tab === 'gifts' ? (
                <>
                  <thead>
                    <tr>
                      <th>获得时间</th>
                      <th>套餐 / 周期</th>
                      <th className="bl-col-right">套餐积分</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gifts?.items.map((gift) => (
                      <tr key={gift.id}>
                        <td title={date(gift.createdAt)}>{compactLedgerTime(gift.createdAt)}</td>
                        <td>
                          <div className="order-plan-row">{gift.planName}</div>
                          <small>
                            {compactDate(gift.startsAt)} –{' '}
                            {compactDate(gift.terminatedAt ?? gift.endsAt)}
                          </small>
                        </td>
                        <td className="billing-numeric bl-col-right">
                          {number(gift.periodCredits)}
                        </td>
                        <td>{subscriptionGiftStatusLabel[gift.status]}</td>
                      </tr>
                    ))}
                  </tbody>
                </>
              ) : (
                <>
                  <thead>
                    <tr>
                      <th>申请时间 / 单号</th>
                      <th>套餐 / 周期</th>
                      <th className="bl-col-right">金额</th>
                      <th>状态</th>
                      <th className="bl-col-right">操作</th>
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
                        <td className="billing-numeric bl-col-right">¥{yuan(order.amountMinor)}</td>
                        <td>
                          <span className={`order-status ${order.status.toLowerCase()}`}>
                            <i className="bl-dot" aria-hidden="true" />
                            {orderStatusLabel[order.status]}
                          </span>
                        </td>
                        <td className="bl-col-right">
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
                <h3>
                  {isFilteredEmpty
                    ? '当前筛选下暂无流水记录'
                    : tab === 'ledger'
                      ? '暂无积分记录'
                      : tab === 'gifts'
                        ? '暂无赠送记录'
                        : '暂无订阅订单'}
                </h3>
                <p>
                  {isFilteredEmpty
                    ? '可切换其他流水类型，或恢复查看全部积分变动记录。'
                    : tab === 'ledger'
                      ? '积分发放与使用记录将在这里显示。'
                      : tab === 'gifts'
                        ? '获赠的订阅将在这里显示。'
                        : '你的订阅申请将在这里显示。'}
                </p>
                {isFilteredEmpty && (
                  <button
                    type="button"
                    className="outline small-button"
                    onClick={() => changeFilter('ALL')}
                  >
                    查看全部记录
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="pagination billing-pagination">
          <small aria-live="polite">共 {total} 条记录</small>
          <div className="billing-pagination-controls">
            <label className="billing-page-size">
              <span>每页</span>
              <span className="billing-select-wrap">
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
                <svg
                  className="billing-select-chevron"
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M4.5 6.25L8 9.75L11.5 6.25"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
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
