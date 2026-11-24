'use client';

import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  subscriptionRedemptionPhaseLabels,
  type PromotionList,
  type PromotionRedemption,
} from '../../../../../packages/contracts/src/promotion';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import {
  compactDate,
  REDEMPTION_FILTER_OPTIONS,
  REDEMPTION_STATUS_META,
  REDEMPTION_STEPS,
  type RedemptionFilterKey,
} from './format';

const PAGE_SIZE = 20;

export function PromotionRedemptionHistory({
  revision = 0,
  onDataLoaded,
}: {
  revision?: number;
  onDataLoaded?: () => void;
}) {
  const [list, setList] = useState<PromotionList<PromotionRedemption>>();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<RedemptionFilterKey>('ALL');
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const onDataLoadedRef = useRef(onDataLoaded);
  onDataLoadedRef.current = onDataLoaded;

  useEffect(() => {
    let active = true;
    const statuses =
      REDEMPTION_FILTER_OPTIONS.find((option) => option.key === filter)?.statuses ?? '';
    const statusQuery = statuses ? `&status=${statuses}` : '';
    api<PromotionList<PromotionRedemption>>(
      `/promotion/mall/redemptions?page=${page}${statusQuery}`,
    )
      .then((result) => {
        if (!active) return;
        setList(result);
        setError('');
        onDataLoadedRef.current?.();
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, filter, reloadTick, revision]);

  function load(nextPage: number, nextFilter = filter) {
    setLoading(true);
    setError('');
    if (nextFilter !== filter) {
      setFilter(nextFilter);
      setPage(1);
    } else if (nextPage !== page) {
      setPage(nextPage);
    } else {
      setReloadTick((value) => value + 1);
    }
  }

  const pageCount = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;
  const isFilteredEmpty = list?.items.length === 0 && filter !== 'ALL';

  return (
    <section
      className="pr-panel pr-history-panel"
      aria-labelledby="promo-history-title"
      aria-busy={loading}
    >
      <div className="pr-ledger-toolbar">
        <div className="pr-history-heading">
          <h2 id="promo-history-title">我的兑换</h2>
          <div className="pr-filter-pills" role="group" aria-label="兑换状态筛选">
            {REDEMPTION_FILTER_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                className={`pr-filter-pill${filter === option.key ? ' is-active' : ''}`}
                aria-pressed={filter === option.key}
                onClick={() => load(1, option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          className="pr-outline-btn"
          onClick={() => load(page)}
          disabled={loading}
        >
          <Icon name="refresh" size={14} />
          刷新进度
        </button>
      </div>

      {error && <ErrorNotice message={error} retry={() => load(page)} />}

      {loading && !list ? (
        <div className="pr-ledger-skeleton">
          <Skeleton label="正在加载我的兑换记录" />
        </div>
      ) : list && list.items.length === 0 ? (
        <div className="pr-empty-box">
          <Icon name="history" size={28} />
          <h3>{isFilteredEmpty ? '当前筛选下暂无兑换单' : '暂无兑换记录'}</h3>
          <p>
            {isFilteredEmpty
              ? '切换上方状态筛选可查看其他阶段的兑换记录。'
              : '在积分商城提交兑换后，可在此查看订阅排期或现金打款进度。'}
          </p>
          {isFilteredEmpty && (
            <button type="button" className="pr-outline-btn" onClick={() => load(1, 'ALL')}>
              查看全部记录
            </button>
          )}
        </div>
      ) : (
        list && (
          <>
            <ul className={`pr-redemption-list${loading ? ' is-loading' : ''}`}>
              {list.items.map((item) => {
                const statusMeta = REDEMPTION_STATUS_META[item.status];
                const isReturned = item.status === 'REJECTED' || item.status === 'CLOSED';
                return (
                  <li key={item.id} className="pr-redemption-item">
                    <div className="pr-redemption-top">
                      <div className="pr-redemption-info">
                        <div className="pr-redemption-title-row">
                          <strong>{item.productName}</strong>
                          <span className="pr-redemption-cash pr-num">
                            {item.subscription ? '平台订阅' : '¥' + item.cashAmount}
                          </span>
                          <span className="pr-redemption-cost pr-num">
                            -{item.pointCost} 推广积分
                          </span>
                        </div>
                        <div className="pr-redemption-meta-row">
                          {item.maskedAccount && <span>支付宝 {item.maskedAccount}</span>}
                          <time dateTime={item.createdAt}>
                            申请于 {compactDate(item.createdAt)}
                          </time>
                          {item.paidAt && (
                            <time className="is-paid-time" dateTime={item.paidAt}>
                              打款于 {compactDate(item.paidAt)}
                            </time>
                          )}
                        </div>
                      </div>
                      <span className={`pr-kind-pill is-${statusMeta.tone}`}>
                        <i
                          className={`pr-dot${statusMeta.pulse ? ' is-pulse' : ''}`}
                          aria-hidden="true"
                        />
                        {item.subscription
                          ? subscriptionRedemptionPhaseLabels[item.subscription.phase]
                          : statusMeta.label}
                      </span>
                    </div>

                    {isReturned ? (
                      <div className="pr-returned-banner">
                        <span>{item.reason ? `原因：${item.reason}` : '管理员已关闭该兑换单'}</span>
                        <span className="pr-returned-tag">✓ 已退回积分</span>
                      </div>
                    ) : item.subscription ? (
                      <p className="pr-subscription-period">
                        {item.subscription.planName} · 北京时间{' '}
                        {compactDate(item.subscription.startsAt)} 至{' '}
                        {compactDate(item.subscription.terminatedAt ?? item.subscription.endsAt)}
                      </p>
                    ) : (
                      <div className="pr-stepper" aria-label="兑换进度">
                        {REDEMPTION_STEPS.map((label, index) => {
                          const stepNumber = index + 1;
                          const done = statusMeta.step >= stepNumber;
                          const current = statusMeta.step === stepNumber;
                          return (
                            <div key={label} className="pr-step">
                              <div
                                className={`pr-step-bar${
                                  done ? (statusMeta.step === 4 ? ' is-done' : ' is-active') : ''
                                }`}
                              />
                              <span
                                className={`pr-step-label${
                                  current ? ' is-current' : done ? ' is-reached' : ''
                                }`}
                              >
                                {label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            {list.total > PAGE_SIZE && (
              <nav className="pr-pagination" aria-label="兑换分页">
                <small>共 {list.total} 条记录</small>
                <div className="pr-pagination-controls">
                  <button
                    type="button"
                    aria-label="上一页"
                    disabled={loading || page <= 1}
                    onClick={() => load(page - 1)}
                  >
                    ‹
                  </button>
                  <span className="pr-num" aria-label={`第 ${page} 页，共 ${pageCount} 页`}>
                    {page} / {pageCount}
                  </span>
                  <button
                    type="button"
                    aria-label="下一页"
                    disabled={loading || page * PAGE_SIZE >= list.total}
                    onClick={() => load(page + 1)}
                  >
                    ›
                  </button>
                </div>
              </nav>
            )}
          </>
        )
      )}
    </section>
  );
}
