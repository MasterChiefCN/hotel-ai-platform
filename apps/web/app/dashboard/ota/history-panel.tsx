'use client';
import {
  otaScenes,
  type OtaPage as HistoryPage,
  type OtaScene,
} from '../../../../../packages/contracts/src/ota';
import { Icon, date } from '../../ui';
import { SCENE_META, sceneNameOf } from './helpers';

export default function OtaHistoryPanel({
  records,
  page,
  filter,
  searchInput,
  searchQuery,
  busy,
  onFilterChange,
  onSearchChange,
  onClearSearch,
  onRefresh,
  onPageChange,
  onOpenRecord,
  onRequestDelete,
}: {
  records?: HistoryPage;
  page: number;
  filter: string;
  searchInput: string;
  searchQuery: string;
  busy: boolean;
  onFilterChange(scene: string): void;
  onSearchChange(value: string): void;
  onClearSearch(): void;
  onRefresh(): void;
  onPageChange(nextPage: number): void;
  onOpenRecord(id: string): void;
  onRequestDelete(item: { id: string; title: string; scene: OtaScene }): void;
}) {
  const counts = records?.sceneCounts;
  const totalAll = records?.totalAll ?? (filter ? undefined : records?.total);

  return (
    <div className="ota-history-wrap">
      <div className="panel ota-history-toolbar">
        <div className="ota-history-pills" role="group" aria-label="工具筛选">
          <button
            type="button"
            className="ota-filter-pill"
            aria-pressed={filter === ''}
            onClick={() => onFilterChange('')}
          >
            全部工具
            {totalAll !== undefined && <span className="ota-filter-count">{totalAll}</span>}
          </button>
          {otaScenes.map((s) => (
            <button
              key={s.id}
              type="button"
              className="ota-filter-pill"
              aria-pressed={filter === s.id}
              onClick={() => onFilterChange(s.id)}
            >
              {s.name}
              {counts && <span className="ota-filter-count">{counts[s.id]}</span>}
            </button>
          ))}
        </div>

        <div className="ota-history-search-row">
          <div className="ota-search-box">
            <Icon name="search" size={15} />
            <input
              type="search"
              aria-label="搜索运营记录"
              placeholder="按记录标题关键词搜索…"
              value={searchInput}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                className="ota-search-clear"
                aria-label="清除搜索"
                onClick={onClearSearch}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="secondary-button ota-compact-btn"
            disabled={busy}
            onClick={onRefresh}
          >
            <Icon name="refresh" size={14} />
            刷新记录
          </button>
        </div>
      </div>

      <div className="ota-records">
        {records?.items.map((r) => {
          const meta = SCENE_META[r.scene];
          return (
            <article className="panel ota-record-card" key={r.id}>
              <div className="ota-record-main">
                <div className="ota-record-top">
                  <span className={`ota-scene-badge ${meta.badgeClass}`}>
                    {sceneNameOf(r.scene)}
                  </span>
                  <button
                    type="button"
                    className="text-button ota-record-title-btn"
                    onClick={() => onOpenRecord(r.id)}
                  >
                    {r.title}
                  </button>
                </div>
                <p className="muted">
                  {sceneNameOf(r.scene)} · {r.versionCount}个版本 · 更新于 {date(r.updatedAt)}
                </p>
              </div>
              <div className="ota-record-actions">
                <button
                  type="button"
                  className="secondary-button ota-compact-btn"
                  disabled={busy}
                  onClick={() => onOpenRecord(r.id)}
                >
                  打开继续
                </button>
                <button
                  type="button"
                  className="text-button ota-danger-text"
                  disabled={busy}
                  onClick={() => onRequestDelete({ id: r.id, title: r.title, scene: r.scene })}
                >
                  删除记录
                </button>
              </div>
            </article>
          );
        })}
        {records && !records.items.length && (
          <div className="panel ota-history-empty">
            <p className="muted">
              {searchQuery || filter ? '没有找到符合条件的运营记录。' : '暂无记录。'}
            </p>
            {(searchQuery || filter) && (
              <button
                type="button"
                className="secondary-button ota-compact-btn"
                onClick={() => {
                  onFilterChange('');
                  onClearSearch();
                }}
              >
                重置筛选条件
              </button>
            )}
          </div>
        )}
      </div>

      <div className="ota-pagination">
        <button
          type="button"
          className="secondary-button"
          disabled={page <= 1 || busy}
          onClick={() => onPageChange(page - 1)}
        >
          上一页
        </button>
        <span>
          第{page}页 · 共{records?.total ?? 0}条
        </span>
        <button
          type="button"
          className="secondary-button"
          disabled={page * 12 >= (records?.total ?? 0) || busy}
          onClick={() => onPageChange(page + 1)}
        >
          下一页
        </button>
      </div>
    </div>
  );
}
