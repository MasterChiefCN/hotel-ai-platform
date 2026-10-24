'use client';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import {
  uploadReference,
  type SelectedReference,
} from '../../../../packages/client/src/references';
import type { ReferenceView } from '../../../../packages/contracts/src/references';
import type { AssetDownloadView } from '../../../../packages/contracts/src/generation';

export default function ReferencePicker({
  value,
  onChange,
  maximum,
  disabled,
  onBusyChange,
}: {
  value: SelectedReference[];
  onChange: (value: SelectedReference[]) => void;
  maximum: number;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [library, setLibrary] = useState<ReferenceView[]>([]);
  const [uploading, setUploading] = useState(false);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState('');
  const blobs = useRef<string[]>([]);
  const mounted = useRef(true);
  const locked = useRef(false);
  const frozen = disabled || uploading;
  async function reload() {
    setLibrary(await api<ReferenceView[]>('/generations/references'));
  }
  useEffect(() => {
    mounted.current = true;
    void reload().catch((e) => setError(messageOf(e)));
    return () => {
      mounted.current = false;
      for (const url of blobs.current) URL.revokeObjectURL(url);
    };
  }, []);
  async function upload(files: FileList | File[]) {
    if (frozen || locked.current) return;
    if (value.length + files.length > maximum) {
      setError(`此模型最多支持 ${maximum} 张参考图`);
      return;
    }
    locked.current = true;
    setUploading(true);
    onBusyChange(true);
    setError('');
    const next = [...value];
    try {
      for (const file of Array.from(files)) {
        setPercent(0);
        const ref = await uploadReference(file, setPercent);
        if (!mounted.current) return;
        const previewUrl = URL.createObjectURL(file);
        blobs.current.push(previewUrl);
        next.push({ ...ref, previewUrl });
        onChange([...next]);
      }
      await reload();
    } catch (e) {
      if (mounted.current) setError(messageOf(e));
    } finally {
      locked.current = false;
      if (mounted.current) setUploading(false);
      onBusyChange(false);
    }
  }
  async function add(ref: ReferenceView) {
    if (frozen || value.length >= maximum || value.some((r) => r.id === ref.id)) return;
    setError('');
    try {
      const download = await api<AssetDownloadView>(`/generations/references/${ref.id}/download`);
      if (mounted.current) onChange([...value, { ...ref, previewUrl: download.url }]);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <fieldset className="reference-picker" disabled={frozen}>
      <legend>参考图（可选）</legend>
      <p className="settings-note">
        JPEG、PNG、WebP，单张最多 10 MiB，最多 {maximum} 张。未提交保留 24
        小时，使用后按平台保留期保存。
      </p>
      <div
        className="reference-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
        }}
      >
        <label>
          选择或拖入参考图
          <input
            type="file"
            aria-label="上传参考图"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={frozen || value.length >= maximum}
            onChange={(e) => {
              if (e.target.files?.length) void upload(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {uploading && <p role="status">正在上传参考图 {percent}%</p>}
      {error && <p role="alert">{error}</p>}
      <div className="reference-thumbnails">
        {value.map((ref, index) => (
          <figure key={ref.id}>
            <img src={ref.previewUrl} alt={`参考图 ${index + 1}`} referrerPolicy="no-referrer" />
            <figcaption>
              {ref.width} × {ref.height}
            </figcaption>
            <button
              type="button"
              className="text-link"
              disabled={frozen}
              aria-label={`移除参考图 ${index + 1}`}
              onClick={() => onChange(value.filter((r) => r.id !== ref.id))}
            >
              移除
            </button>
          </figure>
        ))}
      </div>
      <details>
        <summary>已上传参考图</summary>
        {!library.length && <p>暂无参考图</p>}
        {library.map((ref) => (
          <div className="reference-library-row" key={ref.id}>
            <span>
              {ref.width} × {ref.height} ·{' '}
              {ref.available
                ? `保留至 ${new Date(ref.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}`
                : '已过期或正在清理'}
              {ref.cleanupError && ' · 清理待重试'}
            </span>
            <button
              type="button"
              className="text-link"
              disabled={
                frozen ||
                !ref.available ||
                value.length >= maximum ||
                value.some((r) => r.id === ref.id)
              }
              onClick={() => void add(ref)}
            >
              添加
            </button>
            <button
              type="button"
              className="text-link"
              disabled={frozen}
              aria-label={`删除参考图 ${ref.id}`}
              onClick={() => {
                if (
                  !window.confirm(
                    '删除此参考图？历史请求会保留，图片将不可再次使用。公开 CDN 缓存可能延迟失效。',
                  )
                )
                  return;
                void api(`/generations/references/${ref.id}`, 'DELETE')
                  .then(async () => {
                    onChange(value.filter((r) => r.id !== ref.id));
                    await reload();
                  })
                  .catch((e) => setError(messageOf(e)));
              }}
            >
              删除
            </button>
          </div>
        ))}
      </details>
    </fieldset>
  );
}
