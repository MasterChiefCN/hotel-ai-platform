import { useEffect, useRef, useState } from 'react';
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import type { AnnouncementImageAttributes } from '../../../../../packages/contracts/src/announcements';

export const announcementAssetUrl = (id: string) =>
  '/api/v1/admin/announcements/assets/' + encodeURIComponent(id);

function ImageView({ node, selected, editor, updateAttributes }: NodeViewProps) {
  const attrs = node.attrs as AnnouncementImageAttributes;
  const [width, setWidth] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    setFailed(false);
    setRetry(0);
  }, [attrs.assetId]);

  const drag = useRef<{
    x: number;
    initial: number;
    available: number;
    factor: number;
    latest: number;
  } | null>(null);

  return (
    <NodeViewWrapper
      as="figure"
      className={'announcement-image-node' + (selected ? ' is-selected' : '')}
      contentEditable={false}
      data-drag-handle
      style={{
        width: (width ?? attrs.width) + '%',
        marginLeft: attrs.align === 'left' ? 0 : 'auto',
        marginRight: attrs.align === 'right' ? 0 : 'auto',
      }}
    >
      {failed ? (
        <div role="alert">
          图片加载失败。
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setRetry(retry + 1);
            }}
          >
            重新加载
          </button>
        </div>
      ) : (
        <img
          draggable={false}
          src={announcementAssetUrl(attrs.assetId) + '?retry=' + retry}
          alt={attrs.alt || attrs.caption || '正文图片'}
          onError={() => setFailed(true)}
        />
      )}
      {attrs.caption && <figcaption>{attrs.caption}</figcaption>}
      {selected && editor.isEditable && (
        <button
          type="button"
          className="announcement-image-resize"
          style={attrs.align === 'right' ? { left: 0, right: 'auto' } : undefined}
          aria-label="拖动调整图片宽度，方向键微调"
          onPointerDown={(event) => {
            if (!editor.isEditable) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              x: event.clientX,
              initial: attrs.width,
              available: editor.view.dom.clientWidth - 40,
              factor: attrs.align === 'center' ? 2 : attrs.align === 'right' ? -1 : 1,
              latest: attrs.width,
            };
            setWidth(attrs.width);
          }}
          onPointerMove={(event) => {
            const current = drag.current;
            if (
              !editor.isEditable ||
              !current ||
              !event.currentTarget.hasPointerCapture(event.pointerId)
            )
              return;
            current.latest = Math.max(
              10,
              Math.min(
                100,
                Math.round(
                  current.initial +
                    ((event.clientX - current.x) / current.available) * 100 * current.factor,
                ),
              ),
            );
            setWidth(current.latest);
          }}
          onPointerUp={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            event.currentTarget.releasePointerCapture(event.pointerId);
            if (editor.isEditable && drag.current) updateAttributes({ width: drag.current.latest });
            drag.current = null;
            setWidth(undefined);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setWidth(undefined);
          }}
          onKeyDown={(event) => {
            if (editor.isEditable && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
              event.preventDefault();
              updateAttributes({
                width: Math.max(
                  10,
                  Math.min(100, attrs.width + (event.key === 'ArrowRight' ? 5 : -5)),
                ),
              });
            }
          }}
        >
          ↔
        </button>
      )}
    </NodeViewWrapper>
  );
}

export const AnnouncementImage = Node.create({
  name: 'image',
  group: 'block',
  draggable: true,
  atom: true,
  addAttributes() {
    return {
      assetId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-announcement-asset'),
      },
      width: {
        default: 100,
        parseHTML: (element) => Number(element.getAttribute('data-width') ?? 100),
      },
      align: {
        default: 'center',
        parseHTML: (element) => element.getAttribute('data-align') ?? 'center',
      },
      caption: {
        default: '',
        parseHTML: (element) => element.querySelector('figcaption')?.textContent ?? '',
      },
      alt: {
        default: '',
        parseHTML: (element) => element.querySelector('img')?.getAttribute('alt') ?? '',
      },
    };
  },
  parseHTML() {
    return [{ tag: 'figure[data-announcement-asset]' }];
  },
  renderHTML({ node }) {
    const attrs = node.attrs as AnnouncementImageAttributes;
    return [
      'figure',
      {
        'data-announcement-asset': attrs.assetId,
        'data-width': attrs.width,
        'data-align': attrs.align,
      },
      ['img', { src: announcementAssetUrl(attrs.assetId), alt: attrs.alt }],
      ['figcaption', {}, attrs.caption],
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },
});
