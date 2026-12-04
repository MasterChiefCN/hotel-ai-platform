'use client';
import Link from 'next/link';
import { storageSize, type MaterialView } from '../../../../../packages/contracts/src/materials';
import { BrandMark, Icon, date } from '../../ui';

export function isLongMaterial(m: MaterialView) {
  if (m.contentType === 'video/mp4') return false;
  return (
    m.source === 'OTA_RENDER' ||
    (Boolean(m.width && m.height) && m.height! / Math.max(1, m.width!) >= 2)
  );
}

export function sourceLabel(source: MaterialView['source']) {
  if (source === 'UPLOAD') return '上传';
  if (source === 'OTA_RENDER') return '详情页排版';
  return 'AI 生成';
}

function sourceBadgeClass(source: MaterialView['source']) {
  if (source === 'UPLOAD') return 'mat-badge mat-badge-upload';
  if (source === 'OTA_RENDER') return 'mat-badge mat-badge-ota';
  return 'mat-badge mat-badge-aigc';
}

export function MaterialSkeleton() {
  return (
    <div className="mat-grid" role="status" aria-label="正在加载素材">
      {Array.from({ length: 8 }).map((_, index) => (
        <div className="mat-skeleton-card" key={index}>
          <div className="mat-skeleton-cover" />
          <div className="mat-skeleton-meta">
            <div className="mat-skeleton-line" />
            <div className="mat-skeleton-line is-short" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MaterialEmpty({
  query,
  source,
  folder,
  busy,
  onClearFilters,
  onUploadFiles,
}: {
  query: string;
  source: string;
  folder: string;
  busy: boolean;
  onClearFilters(): void;
  onUploadFiles(files: FileList): void;
}) {
  const hasFilter = Boolean(query || source || folder);
  return (
    <div className="mat-empty">
      <BrandMark size={52} className="mat-empty-mark" />
      <h2>{hasFilter ? '没有匹配的素材' : '素材库还没有图片'}</h2>
      <p>
        {hasFilter
          ? '试试调整搜索关键词、来源或文件夹。'
          : '点击下方按钮或直接把图片拖进页面，在视图工厂、智能助手与 OTA 工具中生成的图片也会自动归档于此。'}
      </p>
      <div className="mat-empty-actions">
        {hasFilter ? (
          <button type="button" className="outline mat-empty-btn" onClick={onClearFilters}>
            清除筛选条件
          </button>
        ) : (
          <label className="mat-upload-btn mat-empty-btn">
            <Icon name="plus" size={16} />
            <span>上传第一张图片</span>
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              disabled={busy}
              onChange={(e) => {
                if (e.target.files?.length) onUploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>
    </div>
  );
}

export function MaterialAssetGrid({
  items,
  compact = false,
  batch,
  selected,
  busy,
  onPreview,
  onToggleSelect,
  onRename,
  onDelete,
  onOpenSheet,
}: {
  items: MaterialView[];
  compact?: boolean;
  batch: boolean;
  selected: string[];
  busy: boolean;
  onPreview(m: MaterialView): void;
  onToggleSelect(m: MaterialView): void;
  onRename(m: MaterialView): void;
  onDelete(m: MaterialView): void;
  onOpenSheet(m: MaterialView): void;
}) {
  return (
    <div
      className={'mat-grid' + (compact ? ' is-compact' : '') + (batch ? ' mat-batch-active' : '')}
    >
      {items.map((m) => {
        const isReady = m.state === 'READY';
        const isDeleting = m.state === 'DELETING';
        const isSelected = selected.includes(m.id);
        const selOrder = selected.indexOf(m.id) + 1;
        const isLong = isLongMaterial(m);
        const isPng = m.contentType === 'image/png';

        return (
          <article
            key={m.id}
            className={
              'material-card mat-card' +
              (isSelected ? ' selected' : '') +
              (isDeleting ? ' is-deleting' : '')
            }
          >
            <div
              className={
                'mat-cover-wrap' + (isPng ? ' mat-checker' : '') + (isLong ? ' is-long' : '')
              }
            >
              <button
                type="button"
                className="mat-cover-btn"
                disabled={batch ? isDeleting : !isReady}
                aria-label={batch ? `选择素材 ${m.name}` : `预览 ${m.name}`}
                onClick={() => (batch ? onToggleSelect(m) : isReady ? onPreview(m) : undefined)}
              >
                {m.thumbnailUrl ? (
                  <img
                    loading="lazy"
                    src={m.thumbnailUrl}
                    alt={m.name}
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="mat-placeholder">
                    <BrandMark size={44} />
                    <span>
                      {m.contentType === 'video/mp4'
                        ? isReady
                          ? 'MP4 视频'
                          : '视频不可用'
                        : `图片${isReady ? '处理中' : '不可用'}`}
                    </span>
                  </span>
                )}
              </button>

              <div className="mat-cover-badges">
                <span className={sourceBadgeClass(m.source)}>{sourceLabel(m.source)}</span>
                {isLong && <span className="mat-badge mat-badge-long">长图</span>}
                {m.contentType === 'video/mp4' && (
                  <span className="mat-badge mat-badge-long">视频</span>
                )}
              </div>

              {!isDeleting && (
                <button
                  type="button"
                  className={'mat-check-btn' + (isSelected ? ' checked' : '')}
                  aria-label={isSelected ? `取消勾选 ${m.name}` : `勾选 ${m.name}`}
                  aria-pressed={isSelected}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSelect(m);
                  }}
                >
                  {isSelected ? selOrder : ''}
                </button>
              )}

              {isDeleting && (
                <div className="mat-deleting-overlay" role="status">
                  <Icon name="refresh" size={20} />
                  <strong>删除中…</strong>
                  <span>完成后释放容量</span>
                </div>
              )}

              {!isDeleting && !batch && (
                <div className="mat-card-hover-bar">
                  {isReady ? (
                    <>
                      <button type="button" className="mat-hover-pill" onClick={() => onPreview(m)}>
                        预览与下载
                      </button>
                      <div className="mat-hover-icons">
                        <Link
                          className="mat-hover-pill"
                          href={`/dashboard/visual-factory?material=${m.id}`}
                        >
                          用作参考
                        </Link>
                        <button
                          type="button"
                          className="mat-hover-pill"
                          disabled={busy}
                          onClick={() => onRename(m)}
                        >
                          重命名
                        </button>
                        <button
                          type="button"
                          className="mat-hover-pill is-danger"
                          disabled={busy}
                          onClick={() => onDelete(m)}
                        >
                          删除
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="mat-hover-pill is-danger"
                      disabled={busy}
                      onClick={() => onDelete(m)}
                    >
                      删除
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="mat-card-footer">
              <div className="mat-card-info">
                <strong title={m.name}>{m.name}</strong>
                <small>
                  {m.width && m.height ? `${m.width} × ${m.height}` : '尺寸待核对'} ·{' '}
                  {storageSize(m.sizeBytes)}
                </small>
                {m.state !== 'READY' && !isDeleting && (
                  <div className="mat-card-warn">文件待核对</div>
                )}
                {m.cleanupError && (
                  <div className="mat-card-warn" role="status">
                    文件处理待重试
                  </div>
                )}
              </div>
              {!isDeleting && !batch && (
                <button
                  type="button"
                  className="mat-mobile-more"
                  aria-label={`更多操作 ${m.name}`}
                  onClick={() => onOpenSheet(m)}
                >
                  <Icon name="more" size={18} />
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function MaterialAssetList({
  items,
  selected,
  busy,
  allVisibleSelected,
  onSelectAllVisible,
  onClearSelection,
  onPreview,
  onToggleSelect,
  onRename,
  onDelete,
}: {
  items: MaterialView[];
  selected: string[];
  busy: boolean;
  allVisibleSelected: boolean;
  onSelectAllVisible(): void;
  onClearSelection(): void;
  onPreview(m: MaterialView): void;
  onToggleSelect(m: MaterialView): void;
  onRename(m: MaterialView): void;
  onDelete(m: MaterialView): void;
}) {
  return (
    <div className="mat-list-wrap">
      <div className="mat-list-scroll">
        <table className="mat-list-table">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="全选本页素材"
                  checked={allVisibleSelected}
                  disabled={busy || !items.some((m) => m.state !== 'DELETING')}
                  onChange={(e) => (e.target.checked ? onSelectAllVisible() : onClearSelection())}
                />
              </th>
              <th>素材</th>
              <th>来源</th>
              <th>尺寸 / 大小</th>
              <th>创建时间</th>
              <th style={{ textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((m) => {
              const isReady = m.state === 'READY';
              const isDeleting = m.state === 'DELETING';
              const isSelected = selected.includes(m.id);
              const isPng = m.contentType === 'image/png';
              return (
                <tr key={m.id} className={isSelected ? 'is-selected' : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`选择素材 ${m.name}`}
                      checked={isSelected}
                      disabled={busy || isDeleting}
                      onChange={() => onToggleSelect(m)}
                    />
                  </td>
                  <td>
                    <div className="mat-list-asset">
                      <button
                        type="button"
                        className={'mat-list-thumb' + (isPng ? ' mat-checker' : '')}
                        disabled={!isReady}
                        aria-label={`预览 ${m.name}`}
                        onClick={() => (isReady ? onPreview(m) : undefined)}
                      >
                        {m.thumbnailUrl ? (
                          <img src={m.thumbnailUrl} alt={m.name} referrerPolicy="no-referrer" />
                        ) : (
                          <BrandMark size={20} />
                        )}
                      </button>
                      <div style={{ minWidth: 0 }}>
                        <button
                          type="button"
                          className="mat-list-name"
                          disabled={!isReady}
                          title={m.name}
                          onClick={() => (isReady ? onPreview(m) : undefined)}
                        >
                          {m.name}
                        </button>
                        {m.state !== 'READY' && (
                          <div className="mat-card-warn">
                            {isDeleting ? '删除中，完成后释放容量' : '文件待核对'}
                          </div>
                        )}
                        {m.cleanupError && (
                          <div className="mat-card-warn" role="status">
                            文件处理待重试
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span className={sourceBadgeClass(m.source)}>{sourceLabel(m.source)}</span>
                  </td>
                  <td
                    className="mat-tabular"
                    style={{ whiteSpace: 'nowrap', color: 'var(--muted)' }}
                  >
                    {m.width && m.height ? `${m.width} × ${m.height}` : '尺寸待核对'} ·{' '}
                    {storageSize(m.sizeBytes)}
                  </td>
                  <td
                    className="mat-tabular"
                    style={{ whiteSpace: 'nowrap', color: 'var(--muted)' }}
                  >
                    {date(m.createdAt)}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <div className="mat-list-actions">
                      <button
                        type="button"
                        className="mat-link-btn"
                        disabled={!isReady}
                        onClick={() => onPreview(m)}
                      >
                        预览与下载
                      </button>
                      {isReady && (
                        <Link
                          className="mat-link-btn"
                          href={`/dashboard/visual-factory?material=${m.id}`}
                        >
                          用作参考
                        </Link>
                      )}
                      <button
                        type="button"
                        className="mat-link-btn"
                        disabled={busy || !isReady}
                        onClick={() => onRename(m)}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        className="mat-link-btn is-danger"
                        disabled={busy || isDeleting}
                        onClick={() => onDelete(m)}
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
