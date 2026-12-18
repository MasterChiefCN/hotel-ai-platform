'use client';
import Link from 'next/link';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import { handleImagePaste } from '../../../../../packages/client/src/clipboard-images';
import {
  uploadMaterial,
  type MaterialUploadProgress,
} from '../../../../../packages/client/src/materials';
import {
  MATERIAL_NAME_MAX,
  MATERIAL_PAGE_SIZES,
  UNFILED_MATERIALS,
  storageSize,
  type MaterialPage,
  type MaterialPageSize,
  type MaterialSortField,
  type MaterialSummary,
  type MaterialView,
} from '../../../../../packages/contracts/src/materials';
import Modal from '../../modal';
import { ErrorNotice, Icon } from '../../ui';
import UploadProgress from '../../upload-progress';
import {
  MaterialAssetGrid,
  MaterialAssetList,
  MaterialEmpty,
  MaterialSkeleton,
} from './asset-views';
import { BatchDock, DeleteConfirmModal } from './batch-dock';
import { CapacityCapsule, QuotaBanner } from './capacity-bar';
import CameraModal from './camera-modal';
import {
  MaterialFolderBar,
  MaterialFolderDialog,
  MaterialFolderLocation,
  materialFolderName,
  useMaterialFolders,
  type FolderDialog,
} from './folders';
import LightboxModal from './lightbox-modal';
import MaterialToolbar, { type MaterialViewMode } from './toolbar';
import { useDashboard } from '../shell';

export default function MaterialsPage() {
  const { isGuest, requireAuth } = useDashboard();
  const [data, setData] = useState<MaterialPage>();
  const [summary, setSummary] = useState<MaterialSummary>();
  const { folders, folderError, refreshFolders } = useMaterialFolders(!isGuest);
  const [folder, setFolder] = useState('');
  const [folderDialog, setFolderDialog] = useState<FolderDialog>();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraUploadError, setCameraUploadError] = useState('');
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<MaterialSortField>('createdAt');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<MaterialPageSize>(20);
  const [viewMode, setViewMode] = useState<MaterialViewMode>('grid');
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MaterialUploadProgress>();
  const [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [previewId, setPreviewId] = useState<string>();
  const [renaming, setRenaming] = useState<MaterialView>();
  const [renameValue, setRenameValue] = useState('');
  const [sheetItem, setSheetItem] = useState<MaterialView>();
  const [pendingDelete, setPendingDelete] = useState<MaterialView[]>();
  const activeFolder = useRef(folder);
  const sequence = useRef(0);
  const uploadLock = useRef(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    if (isGuest) return;
    // 上传或删除完成后，回调可能仍指向切换前的文件夹。
    if (folder !== activeFolder.current) return;
    const version = ++sequence.current;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      search: query,
      sort,
      order,
      ...(source ? { source } : {}),
      ...(folder ? { folder } : {}),
    });
    try {
      const [list, usage] = await Promise.all([
        api<MaterialPage>(`/materials?${params}`),
        api<MaterialSummary>('/materials/summary'),
      ]);
      if (version !== sequence.current) return;
      setLoadError('');
      setData(list);
      setSummary(usage);
      if (!list.items.length && page > 1) {
        setPage(Math.max(1, Math.ceil(list.total / pageSize)));
      }
      return list;
    } catch (e) {
      if (version === sequence.current) setLoadError(messageOf(e));
    }
  }, [isGuest, page, pageSize, query, sort, order, source, folder]);

  useEffect(() => {
    if (isGuest) return;
    void reload();
    return () => {
      sequence.current++;
    };
  }, [isGuest, reload]);

  useEffect(() => {
    if (isGuest || !data?.items.some((item) => item.thumbnailPending)) return;
    const timer = setTimeout(() => void reload(), 4000);
    return () => clearTimeout(timer);
  }, [data, isGuest, reload]);

  useEffect(() => {
    if (
      folder &&
      ((!folders && folderError) ||
        (folders && folder !== UNFILED_MATERIALS && !folders.some(({ id }) => id === folder)))
    ) {
      selectFolder('');
    }
  }, [folder, folderError, folders]);

  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => {
      setQuery(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  async function refreshMaterials() {
    if (busy || refreshing) return;
    setRefreshing(true);
    setError('');
    try {
      await Promise.all([reload(), refreshFolders()]);
    } finally {
      setRefreshing(false);
    }
  }

  function requireUploadAuth() {
    requireAuth({
      actionLabel: '上传图片至个人素材库',
      returnTo: '/dashboard/materials',
    });
  }

  async function upload(files: ArrayLike<File>, fromCamera = false) {
    if (busy || uploadLock.current || !files.length) return;
    if (isGuest) {
      requireUploadAuth();
      return;
    }
    const queue = Array.from(files);
    uploadLock.current = true;
    setBusy(true);
    setError('');
    if (fromCamera) setCameraUploadError('');
    setNotice('');
    try {
      for (const [index, file] of queue.entries()) {
        setUploadProgress({
          fileName: file.name,
          current: index + 1,
          total: queue.length,
          percent: 0,
        });
        await uploadMaterial(
          file,
          (percent) => setUploadProgress((value) => value && { ...value, percent }),
          {
            useDateName: fromCamera,
            folderId: folder && folder !== UNFILED_MATERIALS ? folder : undefined,
          },
        );
      }
      if (fromCamera) setCameraOpen(false);
      setNotice('图片已保存到素材库');
      await reload();
    } catch (e) {
      if (fromCamera) setCameraUploadError(messageOf(e));
      else setError(messageOf(e));
      await reload();
    } finally {
      setBusy(false);
      setUploadProgress(undefined);
      uploadLock.current = false;
    }
  }

  async function confirmDelete() {
    if (!pendingDelete?.length || busy) return;
    const ids = pendingDelete.map((item) => item.id);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<{ items: { id: string; success: boolean; message: string }[] }>(
        '/materials/batch-delete',
        'POST',
        { ids },
      );
      const succeeded = new Set(result.items.filter((r) => r.success).map((r) => r.id));
      const failures = result.items.filter((r) => !r.success);
      if (succeeded.size > 0) {
        setNotice(`已提交删除 ${succeeded.size} 张，文件删除完成后释放容量`);
      }
      if (failures.length) {
        setError(failures.map((r) => r.message).join('；'));
      }
      setSelected((prev) => prev.filter((id) => !succeeded.has(id)));
      if (previewId && succeeded.has(previewId)) {
        setPreviewId(undefined);
      }
      setPendingDelete(undefined);
      await reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const readyItems = useMemo(() => items.filter((m) => m.state === 'READY'), [items]);
  const selectableItems = useMemo(() => items.filter((m) => m.state !== 'DELETING'), [items]);
  const selectedItems = useMemo(
    () => items.filter((m) => selected.includes(m.id)),
    [items, selected],
  );
  const previewItem = useMemo(
    () => readyItems.find((m) => m.id === previewId),
    [readyItems, previewId],
  );
  const allVisibleSelected =
    selectableItems.length > 0 && selectableItems.every((m) => selected.includes(m.id));
  const isFull = summary ? BigInt(summary.availableBytes) === 0n : false;
  const pasteImage = useEffectEvent((event: ClipboardEvent) => {
    const target = event.target;
    if (
      busy ||
      (!isGuest && isFull) ||
      document.querySelector('dialog[open]') ||
      !(target instanceof Element) ||
      (target !== document.body && !pageRef.current?.contains(target)) ||
      target.closest(
        'textarea, input:not([type="file"]), [contenteditable]:not([contenteditable="false"])',
      )
    ) {
      return;
    }
    handleImagePaste(event, (files) => void upload(files));
  });

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => pasteImage(event);
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));
  const totalDisplay = data?.total ?? summary?.countsBySource?.all ?? summary?.count;
  const uploadFolderLabel =
    folder && folder !== UNFILED_MATERIALS
      ? (folders?.find((f) => f.id === folder)?.name ?? '当前文件夹')
      : '未分类';

  function toggleSelect(m: MaterialView) {
    if (m.state === 'DELETING') return;
    setSelected((prev) => {
      const next = prev.includes(m.id) ? prev.filter((id) => id !== m.id) : [...prev, m.id];
      if (next.length > 0) setBatch(true);
      return next;
    });
  }

  function selectFolder(id: string) {
    if (id !== activeFolder.current) {
      activeFolder.current = id;
      sequence.current++;
      setData(undefined);
      setLoadError('');
      setPreviewId(undefined);
      setRenaming(undefined);
      setSheetItem(undefined);
      setPendingDelete(undefined);
      setFolderDialog((dialog) => (dialog?.mode === 'move' ? undefined : dialog));
    }
    setFolder(id);
    setPage(1);
    setSelected([]);
  }

  if (isGuest) {
    return (
      <div ref={pageRef} className="mat-page">
        <header className="mat-header">
          <div className="mat-header-title">
            <div className="mat-title-row">
              <h1>素材库</h1>
            </div>
            <p>统一管理上传图片与 AI 生成作品，长期保存随时复用。</p>
          </div>
          <div className="mat-header-controls">
            <button type="button" className="button small-button" onClick={requireUploadAuth}>
              <Icon name="upload" size={15} />
              <span>上传图片</span>
            </button>
          </div>
        </header>
        <div className="panel guest-empty-panel">
          <Icon name="image" size={26} />
          <h2>管理酒店实拍与 AI 生成素材</h2>
          <p className="muted">
            登录后可使用个人私有素材空间（默认 1 GiB），支持文件夹归档与跨工作台复用。
          </p>
          <button type="button" className="button" onClick={requireUploadAuth}>
            上传图片 <Icon name="arrow" size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={pageRef}
      className="mat-page"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        if (!isFull && e.dataTransfer.files.length) void upload(e.dataTransfer.files);
      }}
    >
      <header className="mat-header">
        <div className="mat-header-title">
          <div className="mat-title-row">
            <h1>素材库</h1>
            {totalDisplay !== undefined && (
              <span className="mat-count-pill">{totalDisplay} 张</span>
            )}
          </div>
          <p>管理上传图片与 AI 生成作品，支持拖拽或粘贴图片到素材库。</p>
        </div>

        <div className="mat-header-controls">
          {summary && <CapacityCapsule summary={summary} />}
          <div className="mat-upload-split" role="group" aria-label="添加图片">
            <label className="mat-upload-btn mat-upload-primary">
              <Icon name="upload" size={15} />
              <span>上传图片</span>
              <input
                ref={fileInputRef}
                aria-label="上传素材图片"
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={busy || isFull}
                onChange={(e) => {
                  if (e.target.files?.length) void upload(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              className="mat-camera-btn"
              type="button"
              aria-label="拍照上传"
              title="使用摄像头拍照上传"
              disabled={busy || isFull}
              onClick={() => {
                setCameraUploadError('');
                setCameraOpen(true);
              }}
            >
              <Icon name="camera" size={15} />
              <span>拍照</span>
            </button>
          </div>
        </div>
      </header>

      {summary && (
        <QuotaBanner
          summary={summary}
          onQuickClean={() => {
            setBatch(true);
          }}
        />
      )}

      {loadError && <ErrorNotice message={loadError} retry={() => void refreshMaterials()} />}
      {error && <ErrorNotice message={error} />}

      <MaterialToolbar
        source={source}
        onSourceChange={(next) => {
          setSource(next);
          setPage(1);
          setSelected([]);
        }}
        summary={summary}
        search={search}
        query={query}
        total={data?.total}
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
        sort={sort}
        order={order}
        onSortChange={(nextSort, nextOrder) => {
          setSort(nextSort);
          setOrder(nextOrder);
          setPage(1);
        }}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        batch={batch}
        onToggleBatch={() => {
          setBatch((v) => {
            if (v) setSelected([]);
            return !v;
          });
        }}
        refreshing={refreshing}
        busy={busy}
        onRefresh={() => void refreshMaterials()}
      />

      <MaterialFolderBar
        folders={folders}
        folder={folder}
        busy={busy}
        onSelect={selectFolder}
        onCreate={() => setFolderDialog({ mode: 'create' })}
        onManage={() => setFolderDialog({ mode: 'manage' })}
      />

      {folderError && <ErrorNotice message={folderError} retry={() => void refreshFolders()} />}

      {!data ? (
        loadError ? null : (
          <MaterialSkeleton />
        )
      ) : !items.length ? (
        <MaterialEmpty
          query={query}
          source={source}
          folder={folder}
          busy={busy || isFull}
          onClearFilters={() => {
            setSource('');
            setSearch('');
            setQuery('');
            selectFolder('');
          }}
          onUploadFiles={(files) => void upload(files)}
        />
      ) : viewMode === 'list' ? (
        <MaterialAssetList
          items={items}
          selected={selected}
          busy={busy}
          allVisibleSelected={allVisibleSelected}
          onSelectAllVisible={() => setSelected(selectableItems.map((m) => m.id))}
          onClearSelection={() => setSelected([])}
          onPreview={(m) => setPreviewId(m.id)}
          onToggleSelect={toggleSelect}
          onRename={(m) => {
            setRenaming(m);
            setRenameValue(m.name);
          }}
          onDelete={(m) => setPendingDelete([m])}
        />
      ) : (
        <MaterialAssetGrid
          items={items}
          compact={viewMode === 'compact'}
          batch={batch}
          selected={selected}
          busy={busy}
          onPreview={(m) => setPreviewId(m.id)}
          onToggleSelect={toggleSelect}
          onRename={(m) => {
            setRenaming(m);
            setRenameValue(m.name);
          }}
          onDelete={(m) => setPendingDelete([m])}
          onOpenSheet={(m) => setSheetItem(m)}
        />
      )}

      {data && (
        <div className="mat-pagination">
          <span className="mat-tabular">
            共 {data.total} 项素材 · 第 {page} / {totalPages} 页
          </span>
          <div className="mat-pagination-controls">
            <label className="mat-page-size-label">
              每页
              <select
                className="mat-select"
                aria-label="每页条数"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value) as MaterialPageSize);
                  setPage(1);
                  setSelected([]);
                }}
              >
                {MATERIAL_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size} 条
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="mat-page-btn"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              上一页
            </button>
            <span className="mat-page-indicator">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              className="mat-page-btn"
              disabled={page * pageSize >= data.total}
              onClick={() => setPage(page + 1)}
            >
              下一页
            </button>
          </div>
        </div>
      )}

      {dragging && !isFull && (
        <div className="mat-drop-overlay" aria-hidden="true">
          <div className="mat-drop-icon">
            <Icon name="up" size={26} />
          </div>
          <h2>释放鼠标，立即上传至素材库</h2>
          <p>支持 JPEG / PNG / WebP · 单张最大 10 MiB · 支持多图自动队列上传</p>
        </div>
      )}

      {uploadProgress && !cameraOpen && (
        <div className="mat-upload-dock">
          <UploadProgress progress={uploadProgress} />
        </div>
      )}

      {notice && (
        <div className="mat-toast" role="status">
          <span className="mat-toast-dot" aria-hidden="true" />
          <span>{notice}</span>
          <button
            type="button"
            className="mat-toast-close"
            aria-label="关闭提示"
            onClick={() => setNotice('')}
          >
            ✕
          </button>
        </div>
      )}

      {(batch || selectedItems.length > 0) && (
        <BatchDock
          selectedItems={selectedItems}
          visibleSelectableCount={selectableItems.length}
          allVisibleSelected={allVisibleSelected}
          busy={busy}
          onSelectAllVisible={() => setSelected(selectableItems.map((m) => m.id))}
          onClear={() => setSelected([])}
          onMoveSelected={
            folders
              ? () => setFolderDialog({ mode: 'move', items: selectedItems, batch: true })
              : undefined
          }
          onDeleteSelected={() => setPendingDelete(selectedItems)}
          onClose={() => {
            setBatch(false);
            setSelected([]);
          }}
        />
      )}

      {previewItem && folderDialog?.mode !== 'move' && (
        <LightboxModal
          material={previewItem}
          readyItems={readyItems}
          busy={busy}
          folderName={materialFolderName(previewItem.folderId, folders)}
          onSelect={(next) => setPreviewId(next.id)}
          onRenamed={(updated) => {
            setNotice('已更新素材名称');
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
                  }
                : prev,
            );
            void reload();
          }}
          onDelete={(m) => setPendingDelete([m])}
          onMove={
            folders ? (m) => setFolderDialog({ mode: 'move', items: [m], batch: false }) : undefined
          }
          onClose={() => setPreviewId(undefined)}
        />
      )}

      {renaming && (
        <Modal title="重命名素材" busy={busy} onClose={() => setRenaming(undefined)}>
          <h2>重命名素材</h2>
          <form
            className="mat-rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              void api(`/materials/${renaming.id}`, 'PATCH', { name: renameValue.trim() })
                .then(async () => {
                  setRenaming(undefined);
                  setNotice('已更新素材名称');
                  await reload();
                })
                .catch((err) => setError(messageOf(err)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              素材名称
              <input
                aria-label="素材名称"
                required
                maxLength={MATERIAL_NAME_MAX}
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
              />
            </label>
            <button type="submit" className="primary" disabled={busy || !renameValue.trim()}>
              保存名称
            </button>
          </form>
        </Modal>
      )}

      {sheetItem && (
        <Modal title="素材操作" className="mat-sheet-modal" onClose={() => setSheetItem(undefined)}>
          <h2>{sheetItem.name}</h2>
          <p className="muted">
            {sheetItem.width && sheetItem.height
              ? `${sheetItem.width} × ${sheetItem.height} · `
              : ''}
            {storageSize(sheetItem.sizeBytes)}
          </p>
          {sheetItem.state === 'READY' && (
            <MaterialFolderLocation
              name={materialFolderName(sheetItem.folderId, folders)}
              busy={busy}
              onChange={
                folders
                  ? () => {
                      setFolderDialog({ mode: 'move', items: [sheetItem], batch: false });
                      setSheetItem(undefined);
                    }
                  : undefined
              }
            />
          )}
          <div className="mat-sheet-list">
            {sheetItem.state === 'READY' && (
              <>
                <button
                  type="button"
                  className="mat-sheet-item"
                  onClick={() => {
                    const target = sheetItem;
                    setSheetItem(undefined);
                    setPreviewId(target.id);
                  }}
                >
                  <span>预览与下载</span>
                  <Icon name="external" size={16} />
                </button>
                <Link
                  className="mat-sheet-item"
                  href={`/dashboard/visual-factory?material=${sheetItem.id}`}
                >
                  <span>用作参考</span>
                  <Icon name="arrow" size={16} />
                </Link>
                <button
                  type="button"
                  className="mat-sheet-item"
                  disabled={busy}
                  onClick={() => {
                    const target = sheetItem;
                    setSheetItem(undefined);
                    setRenaming(target);
                    setRenameValue(target.name);
                  }}
                >
                  <span>重命名</span>
                  <Icon name="edit" size={16} />
                </button>
              </>
            )}
            <button
              type="button"
              className="mat-sheet-item is-danger"
              disabled={busy || sheetItem.state === 'DELETING'}
              onClick={() => {
                const target = sheetItem;
                setSheetItem(undefined);
                setPendingDelete([target]);
              }}
            >
              <span>删除</span>
              <Icon name="close" size={16} />
            </button>
          </div>
        </Modal>
      )}

      {pendingDelete && (
        <DeleteConfirmModal
          targets={pendingDelete}
          busy={busy}
          onCancel={() => setPendingDelete(undefined)}
          onConfirm={() => void confirmDelete()}
        />
      )}

      {folderDialog && folders && (
        <MaterialFolderDialog
          dialog={folderDialog}
          folders={folders}
          onClose={() => setFolderDialog(undefined)}
          onMoveConflict={async () => {
            const [list] = await Promise.all([reload(), refreshFolders()]);
            if (!list || folderDialog.mode !== 'move') return false;
            const ready = new Map(
              list.items.filter((item) => item.state === 'READY').map((item) => [item.id, item]),
            );
            const items = folderDialog.items.flatMap(({ id }) => ready.get(id) ?? []);
            setFolderDialog((current) =>
              current === folderDialog ? { ...folderDialog, items } : current,
            );
            return true;
          }}
          onSaved={(message, change) => {
            setFolderDialog(undefined);
            setNotice(message);
            setError('');
            if (change && 'ids' in change) {
              const movedIds = new Set(change.ids);
              const staysInFolder = !folder || folder === (change.folderId ?? UNFILED_MATERIALS);
              setSelected([]);
              if (!staysInFolder) {
                setPreviewId((id) => (id && movedIds.has(id) ? undefined : id));
              }
              setData((previous) => {
                if (!previous) return previous;
                const items = staysInFolder
                  ? previous.items.map((item) =>
                      movedIds.has(item.id) ? { ...item, folderId: change.folderId } : item,
                    )
                  : previous.items.filter((item) => !movedIds.has(item.id));
                return {
                  ...previous,
                  items,
                  total: previous.total - previous.items.length + items.length,
                };
              });
              void reload();
            } else {
              if (change?.deletedId === folder) selectFolder('');
              else void reload();
              void refreshFolders();
            }
          }}
        />
      )}
      {cameraOpen && (
        <CameraModal
          busy={busy}
          error={cameraUploadError}
          progress={uploadProgress}
          folderName={uploadFolderLabel}
          onClose={() => setCameraOpen(false)}
          onRetake={() => setCameraUploadError('')}
          onConfirm={(file) => void upload([file], true)}
          onFallbackUpload={() => {
            setCameraOpen(false);
            requestAnimationFrame(() => fileInputRef.current?.click());
          }}
        />
      )}
    </div>
  );
}
