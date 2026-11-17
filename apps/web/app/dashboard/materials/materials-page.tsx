'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  uploadMaterial,
  type MaterialUploadProgress,
} from '../../../../../packages/client/src/materials';
import {
  storageSize,
  type MaterialPage,
  type MaterialSummary,
  type MaterialView,
} from '../../../../../packages/contracts/src/materials';
import type { AssetDownloadView } from '../../../../../packages/contracts/src/generation';
import { BrandMark, ErrorNotice, Icon, date } from '../../ui';
import Modal from '../../modal';
import MaterialGallery from './gallery';
import UploadProgress from '../../upload-progress';
import DownloadImageButton from '../../download-image-button';
import { downloadMaterial } from '../../../../../packages/client/src/download';
import MaterialUnderstanding from './understanding';

export default function MaterialsPage() {
  const [data, setData] = useState<MaterialPage>();
  const [summary, setSummary] = useState<MaterialSummary>();
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState('desc');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MaterialUploadProgress>();
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [preview, setPreview] = useState<{ m: MaterialView; url: string }>();
  const [renaming, setRenaming] = useState<MaterialView>();
  const [name, setName] = useState('');
  const sequence = useRef(0);
  const uploadLock = useRef(false);
  async function reload() {
    const version = ++sequence.current;
    const params = new URLSearchParams({
      page: String(page),
      search: query,
      order,
      ...(source ? { source } : {}),
    });
    try {
      const [list, usage] = await Promise.all([
        api<MaterialPage>(`/materials?${params}`),
        api<MaterialSummary>('/materials/summary'),
      ]);
      if (version !== sequence.current) return;
      setData(list);
      setSummary(usage);
      if (!list.items.length && page > 1) setPage(page - 1);
    } catch (e) {
      if (version === sequence.current) setError(messageOf(e));
    }
  }
  useEffect(() => {
    void reload();
    return () => {
      sequence.current++;
    };
  }, [page, query, order, source]);
  async function refreshMaterials() {
    if (busy || refreshing) return;
    setRefreshing(true);
    setError('');
    try {
      await reload();
    } finally {
      setRefreshing(false);
    }
  }
  async function upload(files: FileList) {
    if (busy || uploadLock.current || !files.length) return;
    const queue = Array.from(files);
    uploadLock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      for (const [index, file] of queue.entries()) {
        setUploadProgress({
          fileName: file.name,
          current: index + 1,
          total: queue.length,
          percent: 0,
        });
        await uploadMaterial(file, (percent) =>
          setUploadProgress((value) => value && { ...value, percent }),
        );
      }
      setNotice('图片已保存到素材库');
      await reload();
    } catch (e) {
      setError(messageOf(e));
      await reload();
    } finally {
      setBusy(false);
      setUploadProgress(undefined);
      uploadLock.current = false;
    }
  }
  async function open(m: MaterialView) {
    try {
      const result = await api<AssetDownloadView>(`/materials/${m.id}/download`);
      setPreview({ m, url: result.url });
    } catch (e) {
      setError(messageOf(e));
    }
  }
  async function remove(ids: string[]) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<{ items: { success: boolean; message: string }[] }>(
        '/materials/batch-delete',
        'POST',
        { ids },
      );
      const failures = result.items.filter((r) => !r.success);
      setNotice(`已提交删除 ${result.items.length - failures.length} 张，文件删除完成后释放容量`);
      if (failures.length) setError(failures.map((r) => r.message).join('；'));
      setSelected([]);
      await reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const ratio = summary
    ? Math.min(100, (Number(summary.usedBytes) / Number(summary.quotaBytes)) * 100)
    : 0;
  return (
    <>
      <header className="page-heading material-page-heading">
        <h1>素材库</h1>
        <label
          className="primary material-upload"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
          }}
        >
          <span aria-hidden="true">＋</span> 上传图片
          <input
            aria-label="上传素材图片"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={(e) => {
              if (e.target.files?.length) void upload(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
        <p>统一管理上传图片与 AI 生成作品，随时复用。</p>
      </header>
      {error && <ErrorNotice message={error} />}
      {notice && <p role="status">{notice}</p>}
      {uploadProgress && <UploadProgress progress={uploadProgress} />}
      {summary && (
        <section className="panel material-capacity" aria-label="素材库容量">
          <div className="material-capacity-heading">
            <strong>存储空间</strong>
            <small>{summary.count} 张素材</small>
          </div>
          <div className="material-capacity-overview">
            <p className="material-capacity-total">
              <b>{storageSize(summary.usedBytes)}</b>
              <span>/ {storageSize(summary.quotaBytes)}</span>
            </p>
            <small>已使用 {ratio.toFixed(1)}%</small>
          </div>
          <progress
            className="material-meter"
            max={100}
            value={ratio}
            aria-label="素材容量使用比例"
          />
          <dl className="material-capacity-sources">
            <div>
              <dt>上传图片</dt>
              <dd>{storageSize(summary.uploadBytes)}</dd>
            </div>
            <div>
              <dt>AI 生成与排版</dt>
              <dd>{storageSize(summary.generatedBytes)}</dd>
            </div>
          </dl>
          {Number(summary.reservedBytes) > 0 && (
            <p className="material-capacity-reserved">
              处理中预留 {storageSize(summary.reservedBytes)}
            </p>
          )}
          {Number(summary.availableBytes) === 0 && (
            <p role="status">空间已满，请删除素材或联系管理员调整容量。</p>
          )}
        </section>
      )}
      <div className="material-toolbar material-library-toolbar">
        <div className="material-toolbar-heading">
          <div className="tabs" role="tablist" aria-label="素材来源">
            {[
              ['', '全部'],
              ['UPLOAD', '上传图片'],
              ['AIGC', 'AI 生成'],
              ['OTA_RENDER', '详情页排版'],
            ].map(([v, label]) => (
              <button
                key={v}
                role="tab"
                aria-selected={source === v}
                onClick={() => {
                  setSource(v!);
                  setPage(1);
                  setSelected([]);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            className="icon-button material-refresh"
            type="button"
            aria-label="刷新素材"
            title="刷新素材"
            aria-busy={refreshing}
            disabled={busy || refreshing}
            onClick={() => void refreshMaterials()}
          >
            <Icon name="refresh" size={18} />
          </button>
          <span className="sr-only" role="status">
            {refreshing ? '正在刷新素材' : ''}
          </span>
        </div>
        <div className="material-toolbar-controls">
          <form
            className="material-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(search);
              setPage(1);
            }}
          >
            <Icon name="search" size={17} />
            <input
              type="search"
              aria-label="搜索素材名称"
              placeholder="搜索素材名称"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <select
            aria-label="素材排序"
            value={order}
            onChange={(e) => {
              setOrder(e.target.value);
              setPage(1);
            }}
          >
            <option value="desc">最新优先</option>
            <option value="asc">最早优先</option>
          </select>
          <button
            className="outline"
            onClick={() => {
              setBatch(!batch);
              setSelected([]);
            }}
          >
            {batch ? '结束选择' : '批量选择'}
          </button>
        </div>
      </div>
      {batch && (
        <div className="material-selection">
          <span>已选 {selected.length} 张</span>
          <button
            disabled={busy || !selected.length}
            className="outline"
            onClick={() => void remove(selected)}
          >
            删除所选
          </button>
          <button className="text-link" onClick={() => setSelected([])}>
            清空选择
          </button>
        </div>
      )}
      {!data ? (
        <p role="status">正在加载素材…</p>
      ) : !data.items.length ? (
        <div className="panel empty material-empty">
          <BrandMark size={56} className="material-empty-mark" />
          <h2>{query ? '没有匹配的素材' : '素材库还没有图片'}</h2>
          <p>上传图片或完成一次图片生成后，会自动保存在这里。</p>
        </div>
      ) : (
        <MaterialGallery
          items={data.items}
          selected={selected}
          onPreview={(m) => void open(m)}
          onSelect={
            batch
              ? (m) =>
                  setSelected(
                    selected.includes(m.id)
                      ? selected.filter((id) => id !== m.id)
                      : [...selected, m.id],
                  )
              : undefined
          }
          actions={(m) => (
            <>
              <button
                className="text-link"
                disabled={m.state !== 'READY'}
                onClick={() => void open(m)}
              >
                预览与下载
              </button>
              {m.state === 'READY' && (
                <Link className="text-link" href={`/dashboard/visual-factory?material=${m.id}`}>
                  用作参考
                </Link>
              )}
              {m.state === 'READY' && <MaterialUnderstanding materialId={m.id} name={m.name} />}
              <button
                className="text-link"
                disabled={busy || m.state !== 'READY'}
                onClick={() => {
                  setRenaming(m);
                  setName(m.name);
                }}
              >
                重命名
              </button>
              <button
                className="text-link"
                disabled={busy || m.state === 'DELETING'}
                onClick={() => void remove([m.id])}
              >
                删除
              </button>
            </>
          )}
        />
      )}
      {data && (
        <div className="material-pagination">
          <span>共 {data.total} 张素材</span>
          <button className="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          <span>
            {page} / {Math.max(1, Math.ceil(data.total / 20))}
          </span>
          <button
            className="outline"
            disabled={page * 20 >= data.total}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </button>
        </div>
      )}
      {preview && (
        <Modal
          title="素材预览"
          className="material-preview-modal"
          onClose={() => setPreview(undefined)}
        >
          <h2>{preview.m.name}</h2>
          <img
            className="material-preview-image"
            src={preview.url}
            alt={preview.m.name}
            referrerPolicy="no-referrer"
          />
          <p>
            {preview.m.width} × {preview.m.height} · {storageSize(preview.m.sizeBytes)} ·{' '}
            {date(preview.m.createdAt)}
          </p>
          <div className="material-actions">
            <DownloadImageButton
              className="primary"
              download={() => downloadMaterial(preview.m.id, preview.m.name)}
            />
            <Link className="outline" href={`/dashboard/visual-factory?material=${preview.m.id}`}>
              用作参考图
            </Link>
          </div>
        </Modal>
      )}
      {renaming && (
        <Modal title="重命名素材" busy={busy} onClose={() => setRenaming(undefined)}>
          <h2>重命名素材</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              void api(`/materials/${renaming.id}`, 'PATCH', { name: name.trim() })
                .then(async () => {
                  setRenaming(undefined);
                  await reload();
                })
                .catch((e) => setError(messageOf(e)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              素材名称
              <input
                aria-label="素材名称"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button className="primary" disabled={busy || !name.trim()}>
              保存名称
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
