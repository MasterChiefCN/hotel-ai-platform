'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, messageOf } from '../../../../packages/client/src';
import {
  uploadMaterial,
  asReference,
  type MaterialUploadProgress,
} from '../../../../packages/client/src/materials';
import type { SelectedReference } from '../../../../packages/client/src/references';
import {
  storageSize,
  type MaterialPage,
  type MaterialSummary,
  type MaterialView,
} from '../../../../packages/contracts/src/materials';
import Modal from '../modal';
import MaterialGallery from './materials/gallery';
import UploadProgress from '../upload-progress';
import { Icon } from '../ui';

export default function ReferencePicker({
  value,
  onChange,
  maximum,
  disabled,
  onBusyChange,
  compact = false,
  composer = false,
  label = '参考图片',
  replaceSingle = false,
}: {
  value: SelectedReference[];
  onChange(value: SelectedReference[]): void;
  maximum: number;
  disabled: boolean;
  onBusyChange(busy: boolean): void;
  compact?: boolean;
  composer?: boolean;
  label?: string;
  replaceSingle?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SelectedReference[]>([]);
  const [library, setLibrary] = useState<MaterialPage>();
  const [summary, setSummary] = useState<MaterialSummary>();
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MaterialUploadProgress>();
  const [error, setError] = useState('');
  const lock = useRef(false);
  const alive = useRef(true);
  const serial = useRef(0);
  const dragged = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      serial.current++;
    };
  }, []);
  async function reload() {
    const version = ++serial.current;
    const params = new URLSearchParams({
      page: String(page),
      search: query,
      ...(source ? { source } : {}),
    });
    try {
      const [data, usage] = await Promise.all([
        api<MaterialPage>(`/materials?${params}`),
        api<MaterialSummary>('/materials/summary'),
      ]);
      if (alive.current && version === serial.current) {
        setLibrary(data);
        setSummary(usage);
      }
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    }
  }
  useEffect(() => {
    if (open) void reload();
  }, [open, page, source, query]);
  async function upload(files: FileList) {
    if (disabled || lock.current || !files.length) return;
    const queue = Array.from(files);
    const selected = replaceSingle && maximum === 1 ? [] : open ? draft : value;
    if (selected.length + files.length > maximum) {
      setError(`此模型最多支持 ${maximum} 张参考图`);
      return;
    }
    lock.current = true;
    setUploading(true);
    onBusyChange(true);
    setError('');
    const next = [...selected];
    try {
      for (const [index, file] of queue.entries()) {
        setUploadProgress({
          fileName: file.name,
          current: index + 1,
          total: queue.length,
          percent: 0,
        });
        const m = await uploadMaterial(file, (percent) => {
          if (alive.current) setUploadProgress((value) => value && { ...value, percent });
        });
        if (!alive.current) return;
        next.push({ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' });
        if (open) setDraft([...next]);
        else onChange([...next]);
      }
      if (open) await reload();
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    } finally {
      lock.current = false;
      if (alive.current) {
        setUploading(false);
        setUploadProgress(undefined);
        onBusyChange(false);
      }
    }
  }
  function select(m: MaterialView) {
    if (draft.some((r) => r.id === m.id)) {
      setDraft(draft.filter((r) => r.id !== m.id));
      return;
    }
    if (draft.length >= maximum) {
      if (replaceSingle && maximum === 1) {
        setDraft([{ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
        setError('');
        return;
      }
      setError(`此模型最多支持 ${maximum} 张参考图`);
      return;
    }
    setError('');
    setDraft([...draft, { ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= draft.length) return;
    const copy = [...draft];
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item!);
    setDraft(copy);
  }
  const fileInput = (
    <input
      ref={fileRef}
      hidden={(compact || composer) && !open}
      type="file"
      aria-label={label === '参考图片' ? '上传参考图' : '上传' + label}
      accept="image/jpeg,image/png,image/webp"
      multiple={!replaceSingle}
      disabled={
        disabled || uploading || (!replaceSingle && (open ? draft.length : value.length) >= maximum)
      }
      onChange={(e) => {
        if (e.target.files?.length) void upload(e.target.files);
        e.target.value = '';
      }}
    />
  );
  const actions = (
    <>
      <button
        type="button"
        className="outline"
        disabled={disabled || uploading || value.length >= maximum}
        onClick={() => {
          menuRef.current?.removeAttribute('open');
          fileRef.current?.click();
        }}
      >
        上传图片
      </button>
      <button
        type="button"
        className="outline"
        disabled={disabled || uploading}
        onClick={() => {
          menuRef.current?.removeAttribute('open');
          setDraft([...value]);
          setError('');
          setOpen(true);
        }}
      >
        从素材库选择
      </button>
    </>
  );
  return (
    <>
      <fieldset
        className={
          'reference-picker' +
          (compact ? ' reference-picker-compact' : '') +
          (composer ? ' reference-picker-composer' : '')
        }
        disabled={disabled || uploading}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
        }}
      >
        <legend className={composer ? 'sr-only' : undefined}>
          {compact ? (
            <>
              <span>{label}</span>
              <span className="reference-count">
                {value.length} / {maximum}
              </span>
            </>
          ) : (
            '参考图（可选）'
          )}
        </legend>
        <p className={composer ? 'sr-only' : undefined}>
          {compact
            ? '最多 ' + maximum + ' 张 · 单张 10 MiB · JPEG / PNG / WebP'
            : 'JPEG、PNG、WebP，单张最多 10 MiB，最多 ' +
              maximum +
              ' 张。上传后保存到素材库，可重复使用。'}
        </p>
        {composer ? (
          <>
            <details
              className="reference-attach-menu"
              ref={menuRef}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  menuRef.current?.removeAttribute('open');
                  menuRef.current?.querySelector('summary')?.focus();
                }
              }}
            >
              <summary
                aria-label="添加图片"
                aria-disabled={disabled || uploading}
                onClick={(e) => {
                  if (disabled || uploading) e.preventDefault();
                }}
              >
                <Icon name="plus" size={20} />
              </summary>
              <div className="reference-attach-actions">{actions}</div>
            </details>
            {!open && fileInput}
          </>
        ) : (
          <div className="material-actions">
            {compact ? (
              <>
                <button
                  type="button"
                  className="outline"
                  disabled={!replaceSingle && value.length >= maximum}
                  onClick={() => fileRef.current?.click()}
                >
                  {replaceSingle && value.length ? '更换图片' : '上传图片'}
                </button>
                {!open && fileInput}
              </>
            ) : (
              <label className="reference-drop">上传参考图{!open && fileInput}</label>
            )}
            <button
              type="button"
              className="outline"
              onClick={() => {
                setDraft([...value]);
                setError('');
                setOpen(true);
              }}
            >
              从素材库选择
            </button>
          </div>
        )}
        {!open && uploadProgress && <UploadProgress progress={uploadProgress} />}
        {!open && error && <p role="alert">{error}</p>}
        <div className="reference-thumbnails">
          {value.map((r, i) => (
            <figure key={r.id}>
              {r.previewUrl && (
                <img
                  src={r.previewUrl}
                  alt={`${label === '参考图片' ? '参考图' : label} ${i + 1}`}
                  referrerPolicy="no-referrer"
                />
              )}
              <figcaption>
                {r.width} × {r.height}
              </figcaption>
              <button
                type="button"
                className="text-link"
                aria-label={`移除${label === '参考图片' ? '参考图' : label} ${i + 1}`}
                onClick={() => onChange(value.filter((m) => m.id !== r.id))}
              >
                移除
              </button>
            </figure>
          ))}
        </div>
      </fieldset>
      {open &&
        createPortal(
          <Modal
            title="从素材库选择"
            className="material-picker-modal"
            busy={uploading}
            onClose={() => setOpen(false)}
          >
            <h2>从素材库选择</h2>
            <p className="muted">
              {label === '参考图片'
                ? '选择图片作为本次生成的参考图。'
                : label === '酒店 Logo'
                  ? '选择酒店 Logo，保留原图用于助手品牌创作。'
                  : label === '头图'
                    ? '选择用于详情页头图的照片。'
                    : '选择用于当前模块的照片。'}
              {summary && ` ${storageSize(summary.usedBytes)} / ${storageSize(summary.quotaBytes)}`}
            </p>
            <div className="material-toolbar">
              <div className="tabs" role="tablist" aria-label="选图来源">
                {[
                  ['', '全部'],
                  ['UPLOAD', '上传图片'],
                  ['AIGC', 'AI 生成'],
                  ['OTA_RENDER', '详情页排版'],
                ].map(([v, label]) => (
                  <button
                    type="button"
                    key={v}
                    role="tab"
                    aria-selected={source === v}
                    onClick={() => {
                      setSource(v!);
                      setPage(1);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <form
                className="material-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  setQuery(search);
                  setPage(1);
                }}
              >
                <input
                  aria-label="搜索参考素材"
                  placeholder="搜索素材名称"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button className="outline">搜索</button>
              </form>
              <label className="material-upload outline">＋ 上传图片{fileInput}</label>
            </div>
            {error && <p role="alert">{error}</p>}
            {uploadProgress && <UploadProgress progress={uploadProgress} />}
            {!library ? (
              <p role="status">正在加载素材…</p>
            ) : !library.items.length ? (
              <p className="empty">暂无可选素材</p>
            ) : (
              <MaterialGallery
                items={library.items}
                selected={draft.map((r) => r.id)}
                onSelect={uploading ? undefined : select}
              />
            )}
            <div className="material-pagination">
              <button
                type="button"
                className="outline"
                disabled={page <= 1 || uploading}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </button>
              <span>{page}</span>
              <button
                type="button"
                className="outline"
                disabled={!library || page * 20 >= library.total || uploading}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
            <div className="material-selected-strip">
              <strong>
                已选 {draft.length} / {maximum} 张
              </strong>
              {draft.map((r, i) => (
                <div
                  key={r.id}
                  draggable={!uploading}
                  onDragStart={() => {
                    dragged.current = i;
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    move(dragged.current, i);
                  }}
                >
                  <span>{i + 1}</span>
                  {r.previewUrl && (
                    <img
                      src={r.previewUrl}
                      alt={`已选素材 ${i + 1}`}
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <button
                    type="button"
                    aria-label={`参考图 ${i + 1} 前移`}
                    disabled={i === 0 || uploading}
                    onClick={() => move(i, i - 1)}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    aria-label={`参考图 ${i + 1} 后移`}
                    disabled={i === draft.length - 1 || uploading}
                    onClick={() => move(i, i + 1)}
                  >
                    →
                  </button>
                  <button
                    type="button"
                    aria-label={`取消选择参考图 ${i + 1}`}
                    disabled={uploading}
                    onClick={() => setDraft(draft.filter((m) => m.id !== r.id))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <footer className="material-picker-footer">
              <small>选择已有素材不会重复占用空间，可拖动调整顺序。</small>
              <button
                type="button"
                className="outline"
                disabled={uploading}
                onClick={() => setOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  onChange(draft);
                  setOpen(false);
                }}
              >
                {label === '参考图片'
                  ? `添加到参考图（${draft.length}）`
                  : label === '酒店 Logo'
                    ? draft.length
                      ? '使用此 Logo'
                      : '不使用 Logo'
                    : label === '头图'
                      ? draft.length
                        ? '使用所选头图'
                        : '不使用头图'
                      : `添加所选照片（${draft.length}）`}
              </button>
            </footer>
          </Modal>,
          document.body,
        )}
    </>
  );
}
