'use client';
import { useState } from 'react';
import { AnnouncementBodyView } from '@hotel/announcement-ui';
import type { AnnouncementBody } from '../../../../packages/contracts/src/announcements';
import Modal from '../modal';

function ArticleImage({ src, caption, alt }: { src: string; caption: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const url = src + '?retry=' + attempt;
  return (
    <>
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
          className="announcement-image-button"
          aria-label={'放大图片：' + (caption || '正文图片')}
          onClick={() => {
            setZoom(false);
            setOpen(true);
          }}
        >
          <img
            src={url}
            alt={alt || caption || '正文图片'}
            loading="lazy"
            onError={() => setFailed(true)}
          />
        </button>
      )}
      {open && (
        <Modal title="图片预览" className="announcement-image-modal" onClose={() => setOpen(false)}>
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
            className={'announcement-image-full' + (zoom ? ' zoom' : '')}
            tabIndex={0}
            aria-label="正文图片，可滚动查看"
          >
            <img src={url} alt={alt || caption || '正文图片'} />
          </div>
          {caption && <p>{caption}</p>}
        </Modal>
      )}
    </>
  );
}

export default function ArticleBody({
  id,
  content,
  body,
}: {
  id: string;
  content: string;
  body: AnnouncementBody | null;
}) {
  return (
    <AnnouncementBodyView
      body={body}
      content={content}
      renderImage={(image) => (
        <ArticleImage
          key={image.assetId}
          src={
            '/api/v1/announcements/' +
            encodeURIComponent(id) +
            '/images/' +
            encodeURIComponent(image.assetId)
          }
          caption={image.caption}
          alt={image.alt}
        />
      )}
    />
  );
}
