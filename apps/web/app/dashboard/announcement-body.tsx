'use client';
import { useEffect, useMemo, useState } from 'react';
import { AnnouncementBodyView } from '@hotel/announcement-ui';
import {
  announcementDocument,
  announcementImages,
  type AnnouncementBody,
} from '../../../../packages/contracts/src/announcements';
import Modal from '../modal';
import { Icon } from '../ui';
import { useDashboard } from './shell';

function imageSrc(announcementId: string, assetId: string, attempt: number, isGuest: boolean) {
  const prefix = isGuest ? '/api/v1/public/announcements/' : '/api/v1/announcements/';
  return (
    prefix +
    encodeURIComponent(announcementId) +
    '/images/' +
    encodeURIComponent(assetId) +
    '?retry=' +
    attempt
  );
}

function ArticleImageTile({
  src,
  caption,
  alt,
  onOpen,
}: {
  src: string;
  caption: string;
  alt: string;
  onOpen: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const url = `${src}?retry=${attempt}`;

  if (failed) {
    return (
      <div className="announcement-image-error" role="alert">
        <span>图片加载失败。</span>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          重新加载图片
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      className="announcement-image-button"
      aria-label={'放大图片：' + (caption || '正文图片')}
      onClick={onOpen}
    >
      <img
        src={url}
        alt={alt || caption || '正文图片'}
        loading="lazy"
        onError={() => setFailed(true)}
      />
      <span className="announcement-image-hint" aria-hidden="true">
        点击放大
      </span>
    </button>
  );
}

export default function ArticleBody({
  id,
  content,
  body,
  headingIdPrefix,
}: {
  id: string;
  content: string;
  body: AnnouncementBody | null;
  headingIdPrefix?: string;
}) {
  const { isGuest } = useDashboard();
  const images = useMemo(
    () => announcementImages(announcementDocument(body, content)),
    [body, content],
  );
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [zoom, setZoom] = useState(false);
  const [lightboxAttempt, setLightboxAttempt] = useState(0);
  const [lightboxFailed, setLightboxFailed] = useState(false);

  useEffect(() => {
    setActiveIndex(null);
    setZoom(false);
    setLightboxFailed(false);
  }, [id]);

  useEffect(() => {
    if (activeIndex === null || images.length <= 1) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setActiveIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
        setZoom(false);
        setLightboxFailed(false);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setActiveIndex((prev) => (prev !== null && prev < images.length - 1 ? prev + 1 : prev));
        setZoom(false);
        setLightboxFailed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, images.length]);

  function openImage(index: number) {
    setActiveIndex(index);
    setZoom(false);
    setLightboxFailed(false);
  }

  function stepImage(delta: number) {
    if (activeIndex === null) return;
    const next = activeIndex + delta;
    if (next < 0 || next >= images.length) return;
    setActiveIndex(next);
    setZoom(false);
    setLightboxFailed(false);
  }

  const activeImage = activeIndex !== null ? images[activeIndex] : undefined;

  return (
    <>
      <AnnouncementBodyView
        body={body}
        content={content}
        headingIdPrefix={headingIdPrefix}
        renderImage={(image, index) => (
          <ArticleImageTile
            key={`${image.assetId}-${index}`}
            src={
              (isGuest ? '/api/v1/public/announcements/' : '/api/v1/announcements/') +
              encodeURIComponent(id) +
              '/images/' +
              encodeURIComponent(image.assetId)
            }
            caption={image.caption}
            alt={image.alt}
            onOpen={() => openImage(index)}
          />
        )}
      />
      {activeIndex !== null && activeImage && (
        <Modal
          title="图片预览"
          className="announcement-image-modal"
          hideClose
          onClose={() => setActiveIndex(null)}
        >
          <div className="ann-lb-header">
            <div className="ann-lb-title">
              <h2>图片预览</h2>
              {images.length > 1 && (
                <span className="ann-lb-counter">
                  {activeIndex + 1} / {images.length}
                </span>
              )}
            </div>
            <div className="ann-lb-actions">
              <button
                type="button"
                className="ann-lb-btn"
                aria-pressed={zoom}
                onClick={() => setZoom((prev) => !prev)}
              >
                {zoom ? '适应窗口' : '放大查看'}
              </button>
              <button
                type="button"
                autoFocus
                className="ann-lb-close"
                aria-label="关闭窗口"
                onClick={() => setActiveIndex(null)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
          </div>

          <div
            className={'announcement-image-full' + (zoom ? ' zoom' : '')}
            tabIndex={0}
            aria-label="正文图片，可滚动查看"
          >
            {lightboxFailed ? (
              <div className="ann-lb-error" role="alert">
                <p>图片加载失败。</p>
                <button
                  type="button"
                  className="ann-lb-btn"
                  onClick={() => {
                    setLightboxFailed(false);
                    setLightboxAttempt((value) => value + 1);
                  }}
                >
                  重新加载图片
                </button>
              </div>
            ) : (
              <img
                src={imageSrc(id, activeImage.assetId, lightboxAttempt, isGuest)}
                alt={activeImage.alt || activeImage.caption || '正文图片'}
                onError={() => setLightboxFailed(true)}
              />
            )}
          </div>

          {(activeImage.caption || images.length > 1) && (
            <div className="ann-lb-footer">
              <p className="ann-lb-caption">{activeImage.caption}</p>
              {images.length > 1 && (
                <div className="ann-lb-nav">
                  <button
                    type="button"
                    className="ann-lb-btn"
                    disabled={activeIndex <= 0}
                    onClick={() => stepImage(-1)}
                  >
                    上一张
                  </button>
                  <button
                    type="button"
                    className="ann-lb-btn"
                    disabled={activeIndex >= images.length - 1}
                    onClick={() => stepImage(1)}
                  >
                    下一张
                  </button>
                </div>
              )}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
