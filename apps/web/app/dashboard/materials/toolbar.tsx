'use client';
import {
  MATERIAL_NAME_MAX,
  type MaterialSortField,
  type MaterialSummary,
} from '../../../../../packages/contracts/src/materials';
import { Icon } from '../../ui';

export type MaterialViewMode = 'grid' | 'compact' | 'list';

const sources = [
  ['', '全部'],
  ['UPLOAD', '上传图片'],
  ['AIGC', 'AI 生成'],
  ['OTA_RENDER', '详情页排版'],
] as const;

export default function MaterialToolbar({
  source,
  onSourceChange,
  summary,
  search,
  query,
  total,
  onSearchChange,
  onSearchSubmit,
  onClearSearch,
  sort,
  order,
  onSortChange,
  viewMode,
  onViewModeChange,
  batch,
  onToggleBatch,
  refreshing,
  busy,
  onRefresh,
}: {
  source: string;
  onSourceChange(source: string): void;
  summary?: MaterialSummary;
  search: string;
  query: string;
  total?: number;
  onSearchChange(value: string): void;
  onSearchSubmit(): void;
  onClearSearch(): void;
  sort: MaterialSortField;
  order: 'asc' | 'desc';
  onSortChange(sort: MaterialSortField, order: 'asc' | 'desc'): void;
  viewMode: MaterialViewMode;
  onViewModeChange(mode: MaterialViewMode): void;
  batch: boolean;
  onToggleBatch(): void;
  refreshing: boolean;
  busy: boolean;
  onRefresh(): void;
}) {
  const counts = summary?.countsBySource;
  const countFor = (key: string) => {
    if (!counts) return undefined;
    if (key === '') return counts.all;
    if (key === 'UPLOAD') return counts.UPLOAD;
    if (key === 'AIGC') return counts.AIGC;
    if (key === 'OTA_RENDER') return counts.OTA_RENDER;
    return undefined;
  };

  return (
    <div className="mat-toolbar">
      <div className="mat-toolbar-main">
        <div className="mat-segmented" role="tablist" aria-label="素材来源">
          {sources.map(([value, label]) => {
            const count = countFor(value);
            return (
              <button
                key={value || 'all'}
                type="button"
                role="tab"
                aria-label={label}
                aria-selected={source === value}
                className="mat-seg-btn"
                onClick={() => onSourceChange(value)}
              >
                <span>{label}</span>
                {count !== undefined && (
                  <span aria-hidden="true" className="mat-seg-count">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="mat-toolbar-controls">
          <form
            className="mat-search-box"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              onSearchSubmit();
            }}
          >
            <Icon name="search" size={16} />
            <input
              type="search"
              aria-label="搜索素材名称"
              placeholder="搜索素材名称"
              maxLength={MATERIAL_NAME_MAX}
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="mat-clear-search"
                aria-label="清除搜索"
                title="清除搜索"
                onClick={onClearSearch}
              >
                ✕
              </button>
            )}
          </form>

          <select
            className="mat-select"
            aria-label="素材排序"
            value={`${sort}:${order}`}
            onChange={(e) => {
              const [nextSort, nextOrder] = e.target.value.split(':') as [
                MaterialSortField,
                'asc' | 'desc',
              ];
              onSortChange(nextSort, nextOrder);
            }}
          >
            <option value="createdAt:desc">最新优先</option>
            <option value="createdAt:asc">最早优先</option>
            <option value="size:desc">体积从大到小</option>
            <option value="size:asc">体积从小到大</option>
          </select>

          <div className="mat-view-switch" role="group" aria-label="视图模式">
            <button
              type="button"
              className={'mat-view-btn' + (viewMode === 'grid' ? ' is-active' : '')}
              aria-label="标准网格"
              title="标准网格"
              aria-pressed={viewMode === 'grid'}
              onClick={() => onViewModeChange('grid')}
            >
              <Icon name="grid" size={15} />
            </button>
            <button
              type="button"
              className={'mat-view-btn' + (viewMode === 'compact' ? ' is-active' : '')}
              aria-label="紧凑画廊"
              title="紧凑画廊"
              aria-pressed={viewMode === 'compact'}
              onClick={() => onViewModeChange('compact')}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path d="M3 3h4v4H3zM10 3h4v4h-4zM17 3h4v4h-4zM3 10h4v4H3zM10 10h4v4h-4zM17 10h4v4h-4zM3 17h4v4H3zM10 17h4v4h-4zM17 17h4v4h-4z" />
              </svg>
            </button>
            <button
              type="button"
              className={'mat-view-btn' + (viewMode === 'list' ? ' is-active' : '')}
              aria-label="列表视图"
              title="列表视图"
              aria-pressed={viewMode === 'list'}
              onClick={() => onViewModeChange('list')}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
              </svg>
            </button>
          </div>

          <button
            type="button"
            className={'mat-batch-btn' + (batch ? ' is-active' : '')}
            onClick={onToggleBatch}
          >
            {batch ? '结束选择' : '批量选择'}
          </button>

          <button
            type="button"
            className="mat-refresh-btn"
            aria-label="刷新素材"
            title="刷新素材"
            aria-busy={refreshing}
            disabled={busy || refreshing}
            onClick={onRefresh}
          >
            <Icon name="refresh" size={16} />
          </button>
          <span className="sr-only" role="status">
            {refreshing ? '正在刷新素材' : ''}
          </span>
        </div>
      </div>

      {query && (
        <div className="mat-filter-chips">
          <span>当前筛选：</span>
          <span className="mat-chip">
            关键词“{query}”
            <button
              type="button"
              className="mat-chip-close"
              aria-label="清除筛选关键词"
              onClick={onClearSearch}
            >
              ✕
            </button>
          </span>
          {total !== undefined && <span className="mat-chip-total">匹配 {total} 张</span>}
        </div>
      )}
    </div>
  );
}
