import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Pagination, Space, Tabs } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import {
  asReference,
  uploadMaterial,
  type MaterialUploadProgress,
} from '../../../packages/client/src/materials';
import type { SelectedReference } from '../../../packages/client/src/references';
import {
  storageSize,
  type MaterialPage,
  type MaterialSummary,
  type MaterialView,
} from '../../../packages/contracts/src/materials';
import UploadProgress from './upload-progress';

export default function ReferencePicker({
  value,
  onChange,
  maximum,
  disabled,
  onBusyChange,
}: {
  value: SelectedReference[];
  onChange(value: SelectedReference[]): void;
  maximum: number;
  disabled: boolean;
  onBusyChange(busy: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SelectedReference[]>([]);
  const [data, setData] = useState<MaterialPage>();
  const [summary, setSummary] = useState<MaterialSummary>();
  const [page, setPage] = useState(1);
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MaterialUploadProgress>();
  const [error, setError] = useState('');
  const lock = useRef(false);
  const alive = useRef(true);
  const serial = useRef(0);
  const dragged = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      serial.current++;
    };
  }, []);
  async function reload() {
    const version = ++serial.current;
    try {
      const [list, usage] = await Promise.all([
        api<MaterialPage>(
          `/materials?${new URLSearchParams({ page: String(page), search: query, ...(source ? { source } : {}) })}`,
        ),
        api<MaterialSummary>('/materials/summary'),
      ]);
      if (alive.current && version === serial.current) {
        setData(list);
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
    const next = [...(open ? draft : value)];
    if (next.length + files.length > maximum) {
      setError(`此模型最多支持 ${maximum} 张参考图`);
      return;
    }
    lock.current = true;
    setBusy(true);
    onBusyChange(true);
    setError('');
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
        setBusy(false);
        setUploadProgress(undefined);
        onBusyChange(false);
      }
    }
  }
  function select(m: MaterialView) {
    if (draft.some((r) => r.id === m.id)) setDraft(draft.filter((r) => r.id !== m.id));
    else if (draft.length >= maximum) setError(`此模型最多支持 ${maximum} 张参考图`);
    else setDraft([...draft, { ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= draft.length) return;
    const next = [...draft];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    setDraft(next);
  }
  const uploadInput = (
    <input
      aria-label="上传参考图"
      type="file"
      accept="image/jpeg,image/png,image/webp"
      multiple
      disabled={disabled || busy || (open ? draft.length : value.length) >= maximum}
      onChange={(e) => {
        if (e.target.files?.length) void upload(e.target.files);
        e.target.value = '';
      }}
    />
  );
  return (
    <>
      <fieldset
        className="reference-picker"
        disabled={disabled || busy}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
        }}
      >
        <legend>参考图（可选）</legend>
        <p>JPEG、PNG、WebP，单张最多 10 MiB，最多 {maximum} 张。上传后保存到素材库，可重复使用。</p>
        <Space wrap>
          <label className="reference-drop">上传参考图{!open && uploadInput}</label>
          <Button
            disabled={disabled || busy}
            onClick={() => {
              setDraft([...value]);
              setOpen(true);
              setError('');
            }}
          >
            从素材库选择
          </Button>
        </Space>
        {!open && error && <p role="alert">{error}</p>}
        {!open && uploadProgress && <UploadProgress progress={uploadProgress} />}
        <div className="reference-thumbnails">
          {value.map((r, i) => (
            <figure key={r.id}>
              {r.previewUrl && (
                <img src={r.previewUrl} alt={`参考图 ${i + 1}`} referrerPolicy="no-referrer" />
              )}
              <figcaption>
                {r.width} × {r.height}
              </figcaption>
              <button
                type="button"
                className="text-link"
                disabled={disabled || busy}
                aria-label={`移除参考图 ${i + 1}`}
                onClick={() => onChange(value.filter((m) => m.id !== r.id))}
              >
                移除
              </button>
            </figure>
          ))}
        </div>
      </fieldset>
      <Modal
        title="从素材库选择"
        open={open}
        width={1120}
        className="material-picker-modal"
        onCancel={() => {
          if (!busy) setOpen(false);
        }}
        footer={
          <div className="material-picker-footer">
            <small>选择已有素材不会重复占用空间，可拖动调整顺序。</small>
            <Button disabled={busy} onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button
              type="primary"
              disabled={busy}
              onClick={() => {
                onChange(draft);
                setOpen(false);
              }}
            >
              添加到参考图（{draft.length}）
            </Button>
          </div>
        }
      >
        <p className="settings-note">
          选择图片作为本次生成的参考图。
          {summary && `${storageSize(summary.usedBytes)} / ${storageSize(summary.quotaBytes)}`}
        </p>
        <div className="material-admin-toolbar">
          <Tabs
            activeKey={source}
            onChange={(v) => {
              setSource(v);
              setPage(1);
            }}
            items={[
              { key: '', label: '全部' },
              { key: 'UPLOAD', label: '上传图片' },
              { key: 'AIGC', label: 'AI 生成' },
            ]}
          />
          <Input.Search
            aria-label="搜索参考素材"
            placeholder="搜索素材名称"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onSearch={() => {
              setQuery(search);
              setPage(1);
            }}
          />
          <label className="reference-drop">＋ 上传图片{uploadInput}</label>
        </div>
        {error && <Alert type="error" showIcon message={error} />}
        {uploadProgress && <UploadProgress progress={uploadProgress} />}
        {!data ? (
          <p>正在加载素材…</p>
        ) : !data.items.length ? (
          <p className="empty-state">暂无可选素材</p>
        ) : (
          <div className="material-picker-grid">
            {data.items.map((m) => (
              <button
                type="button"
                className={`material-picker-card ${draft.some((r) => r.id === m.id) ? 'selected' : ''}`}
                key={m.id}
                disabled={busy || m.state !== 'READY'}
                aria-label={`选择素材 ${m.name}`}
                onClick={() => select(m)}
              >
                <div className="material-picker-cover">
                  {m.thumbnailUrl ? (
                    <img
                      src={m.thumbnailUrl}
                      alt={m.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span>图片处理中</span>
                  )}
                  <span className="material-picker-check">
                    {draft.findIndex((r) => r.id === m.id) >= 0
                      ? draft.findIndex((r) => r.id === m.id) + 1
                      : ''}
                  </span>
                </div>
                <strong>{m.name}</strong>
                <small>
                  {m.source === 'AIGC' ? 'AI 生成' : '上传'} · {m.width} × {m.height} ·{' '}
                  {storageSize(m.sizeBytes)}
                </small>
              </button>
            ))}
          </div>
        )}
        <Pagination
          current={page}
          pageSize={20}
          total={data?.total ?? 0}
          onChange={setPage}
          showSizeChanger={false}
          disabled={busy}
        />
        <div className="material-picker-selected">
          <strong>
            已选 {draft.length} / {maximum} 张
          </strong>
          {draft.map((r, i) => (
            <div
              key={r.id}
              draggable={!busy}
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
                <img src={r.previewUrl} alt={`已选素材 ${i + 1}`} referrerPolicy="no-referrer" />
              )}
              <Button
                size="small"
                disabled={i === 0 || busy}
                aria-label={`参考图 ${i + 1} 前移`}
                onClick={() => move(i, i - 1)}
              >
                ←
              </Button>
              <Button
                size="small"
                disabled={i === draft.length - 1 || busy}
                aria-label={`参考图 ${i + 1} 后移`}
                onClick={() => move(i, i + 1)}
              >
                →
              </Button>
              <Button
                size="small"
                disabled={busy}
                aria-label={`取消选择参考图 ${i + 1}`}
                onClick={() => setDraft(draft.filter((m) => m.id !== r.id))}
              >
                ×
              </Button>
            </div>
          ))}
        </div>
      </Modal>
    </>
  );
}
