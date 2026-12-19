'use client';
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import { handleImagePaste } from '../../../../packages/client/src/clipboard-images';
import {
  uploadMaterial,
  asReference,
  type MaterialUploadProgress,
} from '../../../../packages/client/src/materials';
import type { SelectedReference } from '../../../../packages/client/src/references';
import {
  UNFILED_MATERIALS,
  storageSize,
  type MaterialPage,
  type MaterialSortField,
  type MaterialSummary,
  type MaterialView,
} from '../../../../packages/contracts/src/materials';
import UploadProgress from '../upload-progress';
import { BrandMark, Icon } from '../ui';
import { useMaterialFolders } from './materials/folders';
import MaterialPickerModal from './material-picker-modal';
import { useDashboard } from './shell';

export type ReferencePickerHandle = {
  upload(files: ArrayLike<File>): Promise<void>;
};

export default function ReferencePicker({
  ref,
  value,
  onChange,
  maximum,
  disabled,
  onBusyChange,
  compact = false,
  composer = false,
  label = '参考图片',
  labelSuffix,
  replaceSingle = false,
}: {
  ref?: Ref<ReferencePickerHandle>;
  value: SelectedReference[];
  onChange(value: SelectedReference[]): void;
  maximum: number;
  disabled: boolean;
  onBusyChange(busy: boolean): void;
  compact?: boolean;
  composer?: boolean;
  label?: string;
  labelSuffix?: ReactNode;
  replaceSingle?: boolean;
}) {
  const { isGuest, requireAuth } = useDashboard();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SelectedReference[]>([]);
  const [library, setLibrary] = useState<MaterialPage>();
  const [summary, setSummary] = useState<MaterialSummary>();
  const { folders, folderError } = useMaterialFolders(open && !isGuest);
  const [folder, setFolder] = useState('');
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<MaterialSortField>('createdAt');
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MaterialUploadProgress>();
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);

  const lock = useRef(false);
  const alive = useRef(true);
  const serial = useRef(0);
  const dragDepth = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      serial.current++;
    };
  }, []);

  useEffect(() => {
    if (!open || search === query) return;
    const timer = setTimeout(() => {
      setQuery(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [open, search, query]);

  async function reload() {
    const version = ++serial.current;
    const params = new URLSearchParams({
      media: 'image',
      page: String(page),
      search: query,
      sort,
      order: 'desc',
      ...(source ? { source } : {}),
      ...(folder ? { folder } : {}),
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
      if (alive.current && version === serial.current) setError(messageOf(e));
    }
  }

  useEffect(() => {
    if (open) void reload();
  }, [open, page, source, query, sort, folder]);

  useEffect(() => {
    if (
      folder &&
      ((!folders && folderError) ||
        (folders && folder !== UNFILED_MATERIALS && !folders.some(({ id }) => id === folder)))
    ) {
      selectFolder('');
    }
  }, [folder, folderError, folders]);

  function selectFolder(id: string) {
    setFolder(id);
    setPage(1);
  }

  async function upload(files: ArrayLike<File>) {
    if (isGuest) {
      requireAuth({ actionLabel: '上传参考图片' });
      return;
    }
    if (disabled || lock.current || !files.length) return;
    const queue = Array.from(files);
    const selected = replaceSingle && maximum === 1 ? [] : open ? draft : value;
    if (selected.length + files.length > maximum) {
      setError(`本次最多添加 ${maximum} 张参考图`);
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
        const m = await uploadMaterial(
          file,
          (percent) => {
            if (alive.current) setUploadProgress((current) => current && { ...current, percent });
          },
          { folderId: open && folder && folder !== UNFILED_MATERIALS ? folder : undefined },
        );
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

  useImperativeHandle(ref, () => ({ upload }));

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
      setError(`本次最多添加 ${maximum} 张参考图`);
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

  function openModal() {
    menuRef.current?.removeAttribute('open');
    if (isGuest) {
      requireAuth({ actionLabel: '从素材库选择参考图片' });
      return;
    }
    setDraft([...value]);
    setError('');
    setOpen(true);
  }

  const altPrefix = label === '参考图片' ? '参考图' : label;
  const isAtLimit = !replaceSingle && value.length >= maximum;
  const isSingleMediaBar = !composer && maximum === 1 && value.length === 1;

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
          if (isGuest) {
            requireAuth({ actionLabel: '上传参考图片' });
            return;
          }
          fileRef.current?.click();
        }}
      >
        上传图片
      </button>
      <button
        type="button"
        className="outline"
        disabled={disabled || uploading}
        onClick={openModal}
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
          (composer ? ' reference-picker-composer' : '') +
          (value.length ? ' has-items' : '') +
          (dragging ? ' is-dragging' : '') +
          (isAtLimit ? ' is-at-limit' : '')
        }
        disabled={disabled || uploading}
        tabIndex={composer || disabled || uploading ? undefined : 0}
        onPaste={(event) => {
          if (!disabled && !uploading && !open) {
            handleImagePaste(event, (files) => void upload(files));
          }
        }}
        onDragEnter={(e) => {
          if (disabled || uploading || composer || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(e) => {
          if (disabled || uploading) return;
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
          if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
        }}
      >
        <legend className={composer ? 'sr-only' : undefined}>
          {compact ? (
            <>
              <span className="rp-title">
                {label}
                {labelSuffix}
              </span>
              <span
                className={
                  'reference-count' +
                  (isAtLimit ? ' is-full' : value.length > 0 ? ' is-filled' : '')
                }
              >
                {value.length} / {maximum}
              </span>
            </>
          ) : (
            '参考图（可选）'
          )}
        </legend>

        <p className={composer ? 'sr-only' : 'rp-desc'}>
          {dragging
            ? '松开即可上传图片到此区域…'
            : compact
              ? '可拖拽或聚焦后粘贴 · 最多 ' + maximum + ' 张 · 单张 10 MiB · JPEG / PNG / WebP'
              : '可拖拽或聚焦后粘贴 JPEG、PNG、WebP，单张最多 10 MiB，最多 ' +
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
                  className="outline rp-action-btn"
                  disabled={!replaceSingle && value.length >= maximum}
                  onClick={() => {
                    if (isGuest) {
                      requireAuth({ actionLabel: '上传参考图片' });
                      return;
                    }
                    fileRef.current?.click();
                  }}
                >
                  <Icon name="upload" size={15} />
                  <span>{replaceSingle && value.length ? '更换图片' : '上传图片'}</span>
                </button>
                {!open && fileInput}
              </>
            ) : (
              <label
                className="reference-drop"
                onClick={(e) => {
                  if (isGuest) {
                    e.preventDefault();
                    requireAuth({ actionLabel: '上传参考图片' });
                  }
                }}
              >
                上传参考图{!open && fileInput}
              </label>
            )}
            <button type="button" className="outline rp-action-btn" onClick={openModal}>
              <Icon name="image" size={15} />
              <span>从素材库选择</span>
            </button>
          </div>
        )}

        {!open && uploadProgress && <UploadProgress progress={uploadProgress} />}
        {!open && error && (
          <p role="alert" className="rp-alert">
            {error}
          </p>
        )}

        <div
          className={
            'reference-thumbnails' + (isSingleMediaBar ? ' reference-thumbnails-single' : '')
          }
        >
          {composer
            ? value.map((r, i) => (
                <figure key={r.id}>
                  {r.previewUrl && (
                    <img
                      src={r.previewUrl}
                      alt={`${altPrefix} ${i + 1}`}
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <figcaption>
                    {r.width} × {r.height}
                  </figcaption>
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`移除${altPrefix} ${i + 1}`}
                    onClick={() => onChange(value.filter((m) => m.id !== r.id))}
                  >
                    移除
                  </button>
                </figure>
              ))
            : isSingleMediaBar
              ? value.map((r, i) => (
                  <figure key={r.id} className="rp-single-card">
                    <div
                      className={
                        'rp-single-thumb' + (r.contentType === 'image/png' ? ' mp-checker' : '')
                      }
                    >
                      {r.previewUrl ? (
                        <img
                          src={r.previewUrl}
                          alt={`${altPrefix} ${i + 1}`}
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span className="rp-thumb-fallback" aria-hidden="true">
                          <BrandMark size={26} />
                        </span>
                      )}
                    </div>
                    <figcaption className="rp-single-meta">
                      <strong className="rp-single-dims">
                        {r.width && r.height ? `${r.width} × ${r.height}` : '已选图片'}
                      </strong>
                      <span className="rp-single-sub">
                        {Number(r.sizeBytes) > 0 ? storageSize(r.sizeBytes) : '可随时更换'}
                        {r.contentType === 'image/png' && (
                          <span className="rp-format-tag">PNG</span>
                        )}
                      </span>
                    </figcaption>
                    <button
                      type="button"
                      className="text-link rp-remove-btn"
                      aria-label={`移除${altPrefix} ${i + 1}`}
                      onClick={() => onChange(value.filter((m) => m.id !== r.id))}
                    >
                      移除
                    </button>
                  </figure>
                ))
              : value.map((r, i) => (
                  <figure key={r.id} className="rp-thumb-card">
                    <div
                      className={
                        'rp-thumb-cover' + (r.contentType === 'image/png' ? ' mp-checker' : '')
                      }
                    >
                      {r.previewUrl ? (
                        <img
                          src={r.previewUrl}
                          alt={`${altPrefix} ${i + 1}`}
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span className="rp-thumb-fallback" aria-hidden="true">
                          <BrandMark size={28} />
                        </span>
                      )}
                      <span className="rp-thumb-index" aria-hidden="true">
                        #{i + 1}
                      </span>
                    </div>
                    <div className="rp-thumb-foot">
                      <figcaption>
                        {r.width && r.height ? `${r.width} × ${r.height}` : '已选'}
                      </figcaption>
                      <button
                        type="button"
                        className="text-link rp-remove-btn"
                        aria-label={`移除${altPrefix} ${i + 1}`}
                        onClick={() => onChange(value.filter((m) => m.id !== r.id))}
                      >
                        移除
                      </button>
                    </div>
                  </figure>
                ))}
        </div>
      </fieldset>

      {open && (
        <MaterialPickerModal
          label={label}
          maximum={maximum}
          replaceSingle={replaceSingle}
          disabled={disabled}
          uploading={uploading}
          uploadProgress={uploadProgress}
          error={error}
          summary={summary}
          library={library}
          draft={draft}
          source={source}
          folders={folders}
          folder={folder}
          search={search}
          query={query}
          sort={sort}
          page={page}
          fileInput={fileInput}
          onSourceChange={(next) => {
            setSource(next);
            setPage(1);
          }}
          onFolderChange={selectFolder}
          onSearchChange={setSearch}
          onSearchSubmit={() => {
            setQuery(search);
            setPage(1);
          }}
          onClearSearch={() => {
            setSearch('');
            setQuery('');
            setPage(1);
          }}
          onClearFilters={() => {
            setSource('');
            setSearch('');
            setQuery('');
            selectFolder('');
          }}
          onSortChange={(next) => {
            setSort(next);
            setPage(1);
          }}
          onPageChange={setPage}
          onSelect={select}
          onMoveDraft={move}
          onRemoveDraft={(id) => setDraft(draft.filter((m) => m.id !== id))}
          onClearDraft={() => setDraft([])}
          onUpload={(files) => void upload(files)}
          onTriggerUpload={() => fileRef.current?.click()}
          onClose={() => setOpen(false)}
          onConfirm={() => {
            onChange(draft);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
