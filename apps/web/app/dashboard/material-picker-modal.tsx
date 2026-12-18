'use client';
import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { handleImagePaste } from '../../../../packages/client/src/clipboard-images';
import type { SelectedReference } from '../../../../packages/client/src/references';
import type { MaterialUploadProgress } from '../../../../packages/client/src/materials';
import {
  MATERIAL_NAME_MAX,
  storageSize,
  type MaterialFolderView,
  type MaterialPage,
  type MaterialSortField,
  type MaterialSummary,
  type MaterialView,
} from '../../../../packages/contracts/src/materials';
import Modal from '../modal';
import UploadProgress from '../upload-progress';
import { BrandMark, Icon } from '../ui';
import MaterialGallery from './materials/gallery';
import { MaterialFolderOptions } from './materials/folders';

const SOURCES = [
  ['', '全部'],
  ['UPLOAD', '上传图片'],
  ['AIGC', 'AI 生成'],
  ['OTA_RENDER', '详情页排版'],
] as const;

export default function MaterialPickerModal({
  label,
  maximum,
  replaceSingle,
  disabled,
  uploading,
  uploadProgress,
  error,
  summary,
  library,
  draft,
  source,
  folders,
  folder,
  search,
  query,
  sort,
  page,
  fileInput,
  onSourceChange,
  onFolderChange,
  onSearchChange,
  onSearchSubmit,
  onClearSearch,
  onClearFilters,
  onSortChange,
  onPageChange,
  onSelect,
  onMoveDraft,
  onRemoveDraft,
  onClearDraft,
  onUpload,
  onTriggerUpload,
  onClose,
  onConfirm,
}: {
  label: string;
  maximum: number;
  replaceSingle: boolean;
  disabled: boolean;
  uploading: boolean;
  uploadProgress?: MaterialUploadProgress;
  error: string;
  summary?: MaterialSummary;
  library?: MaterialPage;
  draft: SelectedReference[];
  source: string;
  folders?: MaterialFolderView[];
  folder: string;
  search: string;
  query: string;
  sort: MaterialSortField;
  page: number;
  fileInput: ReactNode;
  onSourceChange(source: string): void;
  onFolderChange(folder: string): void;
  onSearchChange(search: string): void;
  onSearchSubmit(): void;
  onClearSearch(): void;
  onClearFilters(): void;
  onSortChange(sort: MaterialSortField): void;
  onPageChange(page: number): void;
  onSelect(item: MaterialView): void;
  onMoveDraft(from: number, to: number): void;
  onRemoveDraft(id: string): void;
  onClearDraft(): void;
  onUpload(files: ArrayLike<File>): void;
  onTriggerUpload(): void;
  onClose(): void;
  onConfirm(): void;
}) {
  const dragged = useRef(0);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);

  const isSingleReplace = replaceSingle && maximum === 1;
  const pageSize = library?.pageSize ?? 20;
  const totalPages = library ? Math.max(1, Math.ceil(library.total / pageSize)) : 1;
  const hasFilter = Boolean(source || folder || query.trim());

  const counts = summary?.countsBySource;
  const countFor = (key: string) => {
    if (!counts) return undefined;
    if (key === '') return counts.all;
    if (key === 'UPLOAD') return counts.UPLOAD;
    if (key === 'AIGC') return counts.AIGC;
    if (key === 'OTA_RENDER') return counts.OTA_RENDER;
    return undefined;
  };

  const usedBytes = Number(summary?.usedBytes ?? 0);
  const quotaBytes = Math.max(1, Number(summary?.quotaBytes ?? 1));
  const usedRatio = summary ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;

  const subtitle =
    label === '参考图片'
      ? '选择图片作为本次生成的参考图。'
      : label === '酒店 Logo'
        ? '选择酒店 Logo，保留原图用于助手品牌创作。'
        : label === '头图'
          ? '选择用于详情页头图的照片。'
          : '选择用于当前模块的照片。';

  const confirmText =
    label === '参考图片'
      ? `添加到参考图（${draft.length}）`
      : label === '酒店 Logo'
        ? draft.length
          ? '使用此 Logo'
          : '不使用 Logo'
        : label === '头图'
          ? draft.length
            ? '使用所选头图'
            : '不使用头图'
          : `添加所选照片（${draft.length}）`;

  return createPortal(
    <Modal
      title="从素材库选择"
      className={`material-picker-modal${dragging ? ' is-dragging' : ''}`}
      busy={uploading}
      hideClose
      onClose={onClose}
    >
      <div
        className="mp-shell"
        onPaste={(event) => {
          if (!disabled && !uploading) handleImagePaste(event, onUpload);
        }}
        onDragEnter={(e) => {
          if (disabled || uploading || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(e) => {
          if (disabled || uploading || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
        }}
        onDragLeave={() => {
          if (!dragging) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          if (!disabled && !uploading && e.dataTransfer.files.length) {
            onUpload(e.dataTransfer.files);
          }
        }}
      >
        <header className="mp-header">
          <div className="mp-header-info">
            <div className="mp-title-row">
              <h2>从素材库选择</h2>
              {summary && (
                <div className="mp-capacity-pill" title="素材库已用空间与总配额">
                  <span>
                    {storageSize(summary.usedBytes)} / {storageSize(summary.quotaBytes)}
                  </span>
                  <span className="mp-cap-track" aria-hidden="true">
                    <span
                      className={
                        'mp-cap-fill' +
                        (usedRatio >= 98 ? ' is-full' : usedRatio >= 85 ? ' is-warn' : '')
                      }
                      style={{ width: `${usedRatio}%` }}
                    />
                  </span>
                </div>
              )}
            </div>
            <p className="muted mp-subtitle">{subtitle} 可拖拽或粘贴图片。</p>
          </div>
          <button
            type="button"
            autoFocus
            className="icon-button mp-close-btn"
            aria-label="关闭窗口"
            disabled={uploading}
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="mp-toolbar">
          <div className="mp-segmented" role="tablist" aria-label="选图来源">
            {SOURCES.map(([value, tabLabel]) => {
              const count = countFor(value);
              return (
                <button
                  type="button"
                  key={value || 'all'}
                  role="tab"
                  aria-label={tabLabel}
                  aria-selected={source === value}
                  className="mp-seg-btn"
                  onClick={() => onSourceChange(value)}
                >
                  <span>{tabLabel}</span>
                  {count !== undefined && (
                    <span aria-hidden="true" className="mp-seg-count">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mp-toolbar-controls">
            <form
              className="mp-search-box"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                onSearchSubmit();
              }}
            >
              <Icon name="search" size={15} />
              <input
                type="search"
                aria-label="搜索参考素材"
                placeholder="搜索素材名称"
                maxLength={MATERIAL_NAME_MAX}
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  className="mp-clear-search"
                  aria-label="清除搜索"
                  onClick={onClearSearch}
                >
                  <Icon name="close" size={13} />
                </button>
              )}
            </form>

            {folders && (
              <select
                className="mp-sort-select mp-folder-select"
                aria-label="素材文件夹"
                value={folder}
                disabled={uploading}
                onChange={(e) => onFolderChange(e.target.value)}
              >
                <option value="">全部图片</option>
                <MaterialFolderOptions folders={folders} />
              </select>
            )}

            <select
              className="mp-sort-select"
              aria-label="素材排序"
              value={sort}
              onChange={(e) => onSortChange(e.target.value as MaterialSortField)}
            >
              <option value="createdAt">最新上传</option>
              <option value="size">按体积从大到小</option>
            </select>

            <label className="mp-upload-btn">
              <Icon name="plus" size={15} />
              <span>上传图片</span>
              {fileInput}
            </label>
          </div>
        </div>

        {(error || uploadProgress) && (
          <div className="mp-status-band">
            {error && (
              <p role="alert" className="mp-error-banner">
                {error}
              </p>
            )}
            {uploadProgress && <UploadProgress progress={uploadProgress} />}
          </div>
        )}

        <div className="mp-body">
          {dragging && (
            <div className="mp-drop-banner" role="status">
              <Icon name="upload" size={16} />
              <span>松开鼠标即可上传图片到素材库，并自动加入已选</span>
            </div>
          )}

          {!library ? (
            <div className="mp-skeleton-wrap" role="status" aria-label="正在加载素材">
              <div className="mp-skeleton-grid" aria-hidden="true">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div className="mp-skeleton-card" key={idx}>
                    <div className="mp-skeleton-cover" />
                    <div className="mp-skeleton-meta">
                      <div className="mp-skeleton-line" />
                      <div className="mp-skeleton-line is-short" />
                    </div>
                  </div>
                ))}
              </div>
              <span className="sr-only">正在加载素材…</span>
            </div>
          ) : !library.items.length ? (
            <div className="mp-empty">
              <BrandMark size={44} className="mp-empty-mark" />
              <p className="empty mp-empty-title">
                {hasFilter ? '没有匹配的素材' : '暂无可选素材'}
              </p>
              <p className="mp-empty-desc">
                {hasFilter
                  ? '试试调整搜索关键词、来源或文件夹。'
                  : '上传图片后将保存到素材库中，可在全平台各个工具直接选用。'}
              </p>
              {hasFilter ? (
                <button type="button" className="outline mp-empty-btn" onClick={onClearFilters}>
                  清除筛选条件
                </button>
              ) : (
                <button
                  type="button"
                  className="outline mp-empty-btn"
                  disabled={disabled || uploading}
                  onClick={onTriggerUpload}
                >
                  <Icon name="plus" size={15} />
                  <span>上传第一张图片</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <MaterialGallery
                items={library.items}
                selected={draft.map((r) => r.id)}
                onSelect={uploading ? undefined : onSelect}
                replaceSingle={isSingleReplace}
              />
              {library.total > pageSize && (
                <div className="material-pagination mp-pagination">
                  <span>
                    共 {library.total} 张 · 第 {page} / {totalPages} 页
                  </span>
                  <div className="mp-page-btns">
                    <button
                      type="button"
                      className="outline"
                      disabled={page <= 1 || uploading}
                      onClick={() => onPageChange(page - 1)}
                    >
                      上一页
                    </button>
                    <button
                      type="button"
                      className="outline"
                      disabled={page * pageSize >= library.total || uploading}
                      onClick={() => onPageChange(page + 1)}
                    >
                      下一页
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {draft.length > 0 && (
          <div className="material-selected-strip">
            <div className="mp-tray-head">
              <div className="mp-tray-title">
                <strong>
                  已选 {draft.length} / {maximum} 张
                </strong>
                <span className="mp-tray-hint">
                  {isSingleReplace ? '点选新图片将自动替换' : '可拖动或点击箭头调整顺序'}
                </span>
              </div>
              <button
                type="button"
                className="mp-clear-draft"
                disabled={uploading}
                onClick={onClearDraft}
              >
                清空已选
              </button>
            </div>

            <div className="mp-tray-list">
              {draft.map((r, i) => (
                <div
                  key={r.id}
                  className="mp-tray-item"
                  draggable={!uploading && !isSingleReplace}
                  onDragStart={() => {
                    dragged.current = i;
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    onMoveDraft(dragged.current, i);
                  }}
                >
                  <span className="mp-tray-order">{i + 1}</span>
                  {r.previewUrl ? (
                    <img
                      className={r.contentType === 'image/png' ? 'mp-checker' : undefined}
                      src={r.previewUrl}
                      alt={`已选素材 ${i + 1}`}
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="mp-tray-placeholder" aria-hidden="true">
                      <BrandMark size={20} />
                    </span>
                  )}
                  {!isSingleReplace && (
                    <>
                      <button
                        type="button"
                        aria-label={`参考图 ${i + 1} 前移`}
                        disabled={i === 0 || uploading}
                        onClick={() => onMoveDraft(i, i - 1)}
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        aria-label={`参考图 ${i + 1} 后移`}
                        disabled={i === draft.length - 1 || uploading}
                        onClick={() => onMoveDraft(i, i + 1)}
                      >
                        →
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label={`取消选择参考图 ${i + 1}`}
                    disabled={uploading}
                    onClick={() => onRemoveDraft(r.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <footer className="material-picker-footer">
          <div className="mp-footer-meta">
            {draft.length === 0 && (
              <strong className="mp-footer-count">已选 0 / {maximum} 张</strong>
            )}
            <small>选择已有素材不会重复占用空间，可拖动调整顺序。</small>
          </div>
          <div className="mp-footer-actions">
            <button
              type="button"
              className="outline mp-cancel-btn"
              disabled={uploading}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="mp-confirm-btn"
              disabled={uploading}
              onClick={onConfirm}
            >
              {confirmText}
            </button>
          </div>
        </footer>
      </div>
    </Modal>,
    document.body,
  );
}
