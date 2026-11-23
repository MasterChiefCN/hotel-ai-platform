'use client';

import type { PromotionEntry } from '../../../../../packages/contracts/src/promotion';
import { Icon, Skeleton } from '../../ui';
import {
  compactDate,
  compactLedgerTime,
  ENTRY_KIND_META,
  LEDGER_FILTER_OPTIONS,
  type LedgerFilterKey,
} from './format';

const PAGE_SIZE = 20;

export function PromotionLedgerPanel({
  entries,
  total,
  page,
  loading,
  filter,
  onFilterChange,
  onPageChange,
}: {
  entries: PromotionEntry[];
  total: number;
  page: number;
  loading: boolean;
  filter: LedgerFilterKey;
  onFilterChange: (next: LedgerFilterKey) => void;
  onPageChange: (nextPage: number) => void;
}) {
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const isFilteredEmpty = total === 0 && filter !== 'ALL';

  return (
    <section
      className="pr-panel pr-ledger-panel"
      aria-labelledby="promo-records-title"
      aria-busy={loading}
    >
      <div className="pr-ledger-toolbar">
        <div>
          <h2 id="promo-records-title">积分明细</h2>
          <p>推广积分可在积分商城兑换现金奖励，所有发放与扣减永久留痕。</p>
        </div>
        <div className="pr-ledger-controls">
          <div className="pr-filter-pills" role="group" aria-label="推广流水筛选">
            {LEDGER_FILTER_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                className={`pr-filter-pill${filter === option.key ? ' is-active' : ''}`}
                aria-pressed={filter === option.key}
                onClick={() => onFilterChange(option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="pr-tz">北京时间</span>
        </div>
      </div>

      {loading && entries.length === 0 ? (
        <div className="pr-ledger-skeleton">
          <Skeleton label="正在加载推广积分明细" />
        </div>
      ) : entries.length === 0 ? (
        <div className="pr-empty-box">
          <Icon name="document" size={28} />
          <h3>{isFilteredEmpty ? '当前筛选下暂无记录' : '暂无推广积分记录'}</h3>
          <p>
            {isFilteredEmpty
              ? '可切换上方筛选类型，或恢复查看全部推广积分流水。'
              : '分享左侧专属海报给酒店同行，好友购买套餐后明细将在此展示。'}
          </p>
          {isFilteredEmpty && (
            <button type="button" className="pr-outline-btn" onClick={() => onFilterChange('ALL')}>
              查看全部记录
            </button>
          )}
        </div>
      ) : (
        <div className={`pr-table-wrap${loading ? ' is-loading' : ''}`}>
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>类型</th>
                <th>说明 / 关联单号</th>
                <th className="pr-col-right">积分变动</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const meta = ENTRY_KIND_META[entry.kind];
                const isDebit = entry.delta.startsWith('-');
                return (
                  <tr key={entry.id}>
                    <td className="pr-cell-time pr-num" title={compactDate(entry.createdAt)}>
                      <time dateTime={entry.createdAt}>{compactLedgerTime(entry.createdAt)}</time>
                    </td>
                    <td className="pr-cell-kind">
                      <span className={`pr-kind-pill is-${meta.tone}`}>
                        <i className="pr-dot" aria-hidden="true" />
                        {meta.label}
                      </span>
                      {entry.level && (
                        <small className="pr-tier-note">
                          {entry.level === 1 ? '直接推广' : '间接推广'}
                        </small>
                      )}
                    </td>
                    <td className="pr-cell-reason">
                      <span className="pr-reason-main">{entry.reason}</span>
                      {entry.orderRef && (
                        <small className="pr-order-ref pr-num">关联订单尾号 {entry.orderRef}</small>
                      )}
                    </td>
                    <td
                      className={`pr-col-right pr-delta pr-num ${isDebit ? 'promo-debit' : 'promo-credit'}`}
                    >
                      {isDebit ? entry.delta : `+${entry.delta}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {total > PAGE_SIZE && (
        <nav className="pr-pagination" aria-label="积分明细分页">
          <small>共 {total} 条记录</small>
          <div className="pr-pagination-controls">
            <button
              type="button"
              aria-label="上一页"
              disabled={loading || page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              ‹
            </button>
            <span className="pr-num" aria-label={`第 ${page} 页，共 ${pageCount} 页`}>
              {page} / {pageCount}
            </span>
            <button
              type="button"
              aria-label="下一页"
              disabled={loading || page * PAGE_SIZE >= total}
              onClick={() => onPageChange(page + 1)}
            >
              ›
            </button>
          </div>
        </nav>
      )}
    </section>
  );
}
