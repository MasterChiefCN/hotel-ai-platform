'use client';
import { useState } from 'react';
import type { AnnouncementBlock } from '../../../../../packages/contracts/src/announcements';
import Modal from '../../modal';

function ArticleImage({ src, caption }: { src: string; caption: string }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const url = src + '?retry=' + attempt;
  return (
    <figure>
      {failed ? (
        <div role="alert">
          图片加载失败。
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setFailed(false);
              setAttempt(attempt + 1);
            }}
          >
            重新加载图片
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="ota-article-image"
          aria-label={'放大图片：' + (caption || '正文图片')}
          onClick={() => {
            setZoom(false);
            setOpen(true);
          }}
        >
          <img
            src={url}
            alt={caption || '正文图片'}
            loading="lazy"
            onError={() => setFailed(true)}
          />
        </button>
      )}
      {caption && <figcaption>{caption}</figcaption>}
      {open && (
        <Modal title="图片预览" className="ota-example-modal" onClose={() => setOpen(false)}>
          <h2>图片预览</h2>
          <button
            type="button"
            className="text-button"
            aria-pressed={zoom}
            onClick={() => setZoom(!zoom)}
          >
            {zoom ? '适应窗口' : '放大查看'}
          </button>
          <div
            className={'ota-example-image' + (zoom ? ' zoom' : '')}
            tabIndex={0}
            aria-label="正文图片，可滚动查看"
          >
            <img src={url} alt={caption || '正文图片'} />
          </div>
          {caption && <p>{caption}</p>}
        </Modal>
      )}
    </figure>
  );
}

export default function InformationBody({
  id,
  content,
  body,
}: {
  id: string;
  content: string;
  body: AnnouncementBlock[] | null;
}) {
  return (
    <div className="ota-information-content">
      {(body ?? [{ type: 'text', text: content }]).map((block, index) =>
        block.type === 'text' ? (
          <p key={index}>{block.text}</p>
        ) : (
          <ArticleImage
            key={block.assetId + ':' + index}
            src={
              '/api/v1/announcements/' +
              encodeURIComponent(id) +
              '/images/' +
              encodeURIComponent(block.assetId)
            }
            caption={block.caption}
          />
        ),
      )}
    </div>
  );
}
