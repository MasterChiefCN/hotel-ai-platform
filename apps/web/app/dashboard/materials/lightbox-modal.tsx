'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import { downloadMaterial } from '../../../../../packages/client/src/download';
import type { AssetDownloadView } from '../../../../../packages/contracts/src/generation';
import {
  MATERIAL_NAME_MAX,
  storageSize,
  type MaterialView,
} from '../../../../../packages/contracts/src/materials';
import DownloadImageButton from '../../download-image-button';
import Modal from '../../modal';
import { ErrorNotice, Icon, date } from '../../ui';
import { isLongMaterial, sourceLabel } from './asset-views';
import { MaterialFolderLocation } from './folders';

export default function LightboxModal({
  material,
  readyItems,
  busy,
  folderName,
  onSelect,
  onRenamed,
  onMove,
  onDelete,
  onClose,
}: {
  material: MaterialView;
  readyItems: MaterialView[];
  busy: boolean;
  folderName: string;
  onSelect(m: MaterialView): void;
  onRenamed(updated: MaterialView): void;
  onMove?(material: MaterialView): void;
  onDelete(m: MaterialView): void;
  onClose(): void;
}) {
  const [imageUrl, setImageUrl] = useState('');
  const [loadingUrl, setLoadingUrl] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(material.name);
  const [savingName, setSavingName] = useState(false);
  const [renameError, setRenameError] = useState('');

  const fetchOriginalUrl = useCallback(async (id: string) => {
    setLoadingUrl(true);
    setLoadError('');
    setImageUrl('');
    const result = await api<AssetDownloadView>(`/materials/${id}/download`);
    return result.url;
  }, []);

  useEffect(() => {
    setDraftName(material.name);
  }, [material.name]);

  useEffect(() => {
    let active = true;
    setZoom('fit');
    setEditing(false);
    setRenameError('');
    void fetchOriginalUrl(material.id)
      .then((url) => {
        if (active) {
          setImageUrl(url);
          setLoadingUrl(false);
        }
      })
      .catch((e) => {
        if (active) {
          setLoadError(messageOf(e));
          setLoadingUrl(false);
        }
      });
    return () => {
      active = false;
    };
  }, [material.id, fetchOriginalUrl]);

  const currentIndex = readyItems.findIndex((item) => item.id === material.id);
  const canStep = readyItems.length > 1;

  const step = useCallback(
    (delta: number) => {
      if (!canStep || currentIndex < 0) return;
      const next = readyItems[(currentIndex + delta + readyItems.length) % readyItems.length];
      if (next) onSelect(next);
    },
    [canStep, currentIndex, onSelect, readyItems],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'VIDEO') return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        step(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        step(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [step]);

  async function submitRename(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed || savingName) return;
    setSavingName(true);
    setRenameError('');
    try {
      const updated = await api<MaterialView>(`/materials/${material.id}`, 'PATCH', {
        name: trimmed,
      });
      setEditing(false);
      onRenamed(updated);
    } catch (e) {
      setRenameError(messageOf(e));
    } finally {
      setSavingName(false);
    }
  }

  const isLong = isLongMaterial(material);
  const isPng = material.contentType === 'image/png';
  const isVideo = material.contentType === 'video/mp4';
  const aspectRatio =
    material.width && material.height
      ? material.width >= material.height
        ? `${(material.width / material.height).toFixed(2)} : 1`
        : `1 : ${(material.height / material.width).toFixed(2)}`
      : '—';

  return (
    <Modal
      title="素材预览"
      className="mat-lightbox-modal"
      busy={busy || savingName}
      hideClose
      onClose={onClose}
    >
      <div className="mat-lb-stage">
        <div className="mat-lb-topbar">
          <span className="mat-tabular">
            {currentIndex >= 0 ? `${currentIndex + 1} / ${readyItems.length}` : '1 / 1'}
          </span>
          {!isVideo && (
            <div className="mat-lb-zoom" role="group" aria-label="缩放模式">
              <button
                type="button"
                className={'mat-lb-zoom-btn' + (zoom === 'fit' ? ' is-active' : '')}
                aria-pressed={zoom === 'fit'}
                onClick={() => setZoom('fit')}
              >
                适应窗口
              </button>
              <button
                type="button"
                className={'mat-lb-zoom-btn' + (zoom === 'actual' ? ' is-active' : '')}
                aria-pressed={zoom === 'actual'}
                onClick={() => setZoom('actual')}
              >
                {isLong ? '1:1 长图滚动' : '1:1 原寸'}
              </button>
            </div>
          )}
        </div>

        <div className={'mat-lb-viewport' + (zoom === 'actual' ? ' is-actual' : '')}>
          {loadingUrl ? (
            <div className="mat-lb-stage-status" role="status">
              <span>{isVideo ? '正在加载视频…' : '正在加载原图…'}</span>
            </div>
          ) : loadError ? (
            <div className="mat-lb-stage-status">
              <ErrorNotice
                message={loadError}
                retry={() => {
                  void fetchOriginalUrl(material.id)
                    .then((url) => {
                      setImageUrl(url);
                      setLoadingUrl(false);
                    })
                    .catch((e) => {
                      setLoadError(messageOf(e));
                      setLoadingUrl(false);
                    });
                }}
              />
            </div>
          ) : isVideo ? (
            <div className="mat-lb-frame">
              <video
                controls
                playsInline
                preload="metadata"
                src={imageUrl}
                onError={() => setLoadError('视频暂时无法播放，请重新读取播放地址。')}
              />
            </div>
          ) : (
            <div className={'mat-lb-frame' + (isPng ? ' mat-checker' : '')}>
              <img src={imageUrl} alt={material.name} referrerPolicy="no-referrer" />
            </div>
          )}
        </div>

        {canStep && (
          <>
            <button
              type="button"
              className="mat-lb-nav is-prev"
              aria-label="上一张"
              title="上一张 (←)"
              onClick={() => step(-1)}
            >
              ‹
            </button>
            <button
              type="button"
              className="mat-lb-nav is-next"
              aria-label="下一张"
              title="下一张 (→)"
              onClick={() => step(1)}
            >
              ›
            </button>
          </>
        )}
      </div>

      <aside className="mat-lb-inspector">
        <div className="mat-lb-insp-head">
          <span>素材详情与操作</span>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭窗口"
            disabled={busy || savingName}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>

        <div className="mat-lb-insp-body">
          <div>
            <span className="mat-lb-field-label">素材名称</span>
            {!editing ? (
              <div className="mat-lb-title-row">
                <h2 className="mat-lb-title">{material.name}</h2>
                <button
                  type="button"
                  className="mat-lb-rename-btn"
                  onClick={() => {
                    setDraftName(material.name);
                    setRenameError('');
                    setEditing(true);
                  }}
                >
                  <Icon name="edit" size={13} />
                  <span>重命名</span>
                </button>
              </div>
            ) : (
              <form className="mat-lb-rename-form" onSubmit={(e) => void submitRename(e)}>
                <input
                  aria-label="素材名称"
                  required
                  maxLength={MATERIAL_NAME_MAX}
                  autoFocus
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setEditing(false);
                      setRenameError('');
                    }
                  }}
                />
                {renameError && <ErrorNotice message={renameError} />}
                <div className="mat-lb-rename-actions">
                  <button
                    type="submit"
                    className="primary"
                    disabled={savingName || !draftName.trim()}
                  >
                    {savingName ? '保存中…' : '保存名称'}
                  </button>
                  <button
                    type="button"
                    className="outline"
                    disabled={savingName}
                    onClick={() => {
                      setEditing(false);
                      setRenameError('');
                    }}
                  >
                    取消
                  </button>
                </div>
              </form>
            )}
          </div>

          <MaterialFolderLocation
            name={folderName}
            busy={busy || savingName}
            onChange={onMove ? () => onMove(material) : undefined}
          />

          <dl className="mat-lb-meta">
            <div>
              <dt>来源分类</dt>
              <dd>{sourceLabel(material.source)}</dd>
            </div>
            <div>
              <dt>{isVideo ? '视频体积' : '原图体积'}</dt>
              <dd>{storageSize(material.sizeBytes)}</dd>
            </div>
            <div>
              <dt>像素分辨率</dt>
              <dd>
                {material.width && material.height
                  ? `${material.width} × ${material.height}`
                  : '待核对'}
              </dd>
            </div>
            <div>
              <dt>画幅比例</dt>
              <dd>{aspectRatio}</dd>
            </div>
            <div>
              <dt>文件格式</dt>
              <dd>{material.contentType.split('/').at(-1)?.toUpperCase()}</dd>
            </div>
            <div>
              <dt>创建时间</dt>
              <dd>{date(material.createdAt)}</dd>
            </div>
          </dl>

          {isLong && (
            <div className="mat-lb-long-tip">
              检测到详情页长图，点击左上角「1:1 长图滚动」可按原图宽度上下通览排版细节。
            </div>
          )}

          <div className="mat-lb-actions">
            <DownloadImageButton
              className="primary full-width"
              label={isVideo ? '下载 MP4' : '下载原图'}
              download={() =>
                downloadMaterial(material.id, material.name, isVideo ? 'video' : 'image')
              }
            />
            {!isVideo && (
              <Link
                className="outline button full-width"
                href={`/dashboard/visual-factory?material=${material.id}`}
              >
                用作参考图
              </Link>
            )}
          </div>
        </div>

        <div className="mat-lb-insp-foot">
          <span>不可恢复，无回收站</span>
          <button
            type="button"
            className="mat-danger-ghost"
            disabled={busy || savingName}
            onClick={() => onDelete(material)}
          >
            永久删除
          </button>
        </div>
      </aside>
    </Modal>
  );
}
