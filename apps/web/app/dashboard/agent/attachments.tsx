'use client';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import { downloadMaterial } from '../../../../../packages/client/src/download';
import type { AgentRunAttachmentView } from '../../../../../packages/contracts/src/agent';
import type { AssetDownloadView } from '../../../../../packages/contracts/src/generation';
import Modal from '../../modal';
import { BrandMark, Icon } from '../../ui';

export function UserAttachments({
  attachments,
  onOpen,
}: {
  attachments: AgentRunAttachmentView[];
  onOpen: (items: AgentRunAttachmentView[], index: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!attachments.length) return null;

  const shouldCollapse = attachments.length > 4 && !expanded;
  const visible = shouldCollapse ? attachments.slice(0, 4) : attachments;
  const availableItems = attachments.filter((a) => a.available && a.thumbnailUrl);

  return (
    <div className="agent-user-refs-wrap">
      <div className="agent-user-refs" data-count={visible.length} aria-label="本轮附加参考图">
        {visible.map((att, idx) => {
          const isMoreTile = shouldCollapse && idx === 3;
          const remaining = attachments.length - 3;

          if (isMoreTile) {
            return (
              <button
                key={att.id + '-more-' + idx}
                type="button"
                className="agent-user-ref-card agent-user-ref-more"
                style={{ animationDelay: Math.min(idx * 45, 220) + 'ms' }}
                aria-label={`展开全部 ${attachments.length} 张参考图`}
                onClick={() => setExpanded(true)}
              >
                {att.available && att.thumbnailUrl ? (
                  <img src={att.thumbnailUrl} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <span className="agent-user-ref-more-bg" aria-hidden="true" />
                )}
                <span className="agent-ref-more-overlay">
                  +{remaining} 张
                  <br />
                  展开全部
                </span>
              </button>
            );
          }

          if (!att.available || !att.thumbnailUrl) {
            return (
              <div
                key={att.id + '-' + idx}
                className="agent-user-ref-deleted"
                style={{ animationDelay: Math.min(idx * 45, 220) + 'ms' }}
                title={att.name}
              >
                <BrandMark size={20} />
                <span>素材已删除</span>
              </div>
            );
          }

          return (
            <button
              key={att.id + '-' + idx}
              type="button"
              className="agent-user-ref-card"
              style={{ animationDelay: Math.min(idx * 45, 220) + 'ms' }}
              aria-label={'预览参考图：' + att.name}
              onClick={() => {
                const availIdx = availableItems.findIndex((a) => a.id === att.id);
                onOpen(availableItems, Math.max(0, availIdx));
              }}
            >
              <img src={att.thumbnailUrl} alt={att.name} referrerPolicy="no-referrer" />
              <span className="agent-ref-caption">{att.name}</span>
            </button>
          );
        })}
      </div>
      {expanded && attachments.length > 4 && (
        <button
          type="button"
          className="agent-user-refs-collapse"
          onClick={() => setExpanded(false)}
        >
          收起多余参考图
        </button>
      )}
    </div>
  );
}

export function AttachmentLightbox({
  items,
  index,
  onIndexChange,
  onClose,
}: {
  items: AgentRunAttachmentView[];
  index: number;
  onIndexChange: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const safeIndex = Math.max(0, Math.min(index, items.length - 1));
  const current = items[safeIndex];
  const cache = useRef<Map<string, string>>(new Map());
  const [fullUrls, setFullUrls] = useState<Record<string, string>>({});
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<{ id: string; message: string } | null>(null);

  useEffect(() => {
    if (!current) return;
    if (cache.current.has(current.id)) return;
    let cancelled = false;
    void api<AssetDownloadView>('/materials/' + encodeURIComponent(current.id) + '/download')
      .then((res) => {
        if (cancelled || !res.url) return;
        cache.current.set(current.id, res.url);
        setFullUrls((prev) => ({ ...prev, [current.id]: res.url }));
      })
      .catch(() => {
        /* Fallback silently to thumbnailUrl if full-res signing fails. */
      });
    return () => {
      cancelled = true;
    };
  }, [current]);

  useEffect(() => {
    if (items.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onIndexChange((safeIndex - 1 + items.length) % items.length);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onIndexChange((safeIndex + 1) % items.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length, safeIndex, onIndexChange]);

  if (!current) return null;
  const displaySrc = fullUrls[current.id] ?? current.thumbnailUrl ?? '';
  const error = downloadError?.id === current.id ? downloadError.message : '';

  return (
    <Modal title="参考图预览" className="agent-lightbox-modal" onClose={onClose}>
      <header className="agent-lightbox-head">
        <div className="agent-lightbox-meta">
          <h2 title={current.name}>{current.name}</h2>
          {current.width > 0 && current.height > 0 && (
            <span className="agent-lightbox-dims">
              {current.width} × {current.height} px
            </span>
          )}
        </div>
        <span className="agent-lightbox-counter">
          {safeIndex + 1} / {items.length}
        </span>
      </header>

      <div className="agent-lightbox-body">
        {displaySrc ? (
          <img
            key={current.id}
            src={displaySrc}
            alt={current.name}
            referrerPolicy="no-referrer"
            className="agent-lightbox-img"
          />
        ) : (
          <div className="agent-lightbox-fallback">
            <BrandMark size={48} />
            <p>原素材已删除或暂不可用</p>
          </div>
        )}
      </div>

      {error && (
        <p className="agent-lightbox-error" role="alert">
          {error}
        </p>
      )}

      <footer className="agent-lightbox-foot">
        <div className="agent-lightbox-nav">
          <button
            type="button"
            disabled={items.length <= 1}
            onClick={() => onIndexChange((safeIndex - 1 + items.length) % items.length)}
          >
            ← 上一张
          </button>
          <button
            type="button"
            disabled={items.length <= 1}
            onClick={() => onIndexChange((safeIndex + 1) % items.length)}
          >
            下一张 →
          </button>
        </div>
        <button
          type="button"
          className="agent-lightbox-download"
          disabled={downloading}
          onClick={() => {
            setDownloading(true);
            setDownloadError(null);
            void downloadMaterial(current.id, current.name)
              .catch((e) => setDownloadError({ id: current.id, message: messageOf(e) }))
              .finally(() => setDownloading(false));
          }}
        >
          <Icon name="down" size={14} />
          {downloading ? '正在下载…' : '下载原图'}
        </button>
      </footer>
    </Modal>
  );
}
