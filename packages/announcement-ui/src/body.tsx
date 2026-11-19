import { Fragment, type ReactNode } from 'react';
import {
  announcementDocument,
  type AnnouncementBody,
  type AnnouncementImageAttributes,
  type AnnouncementNode,
} from '../../contracts/src/announcements';

export function AnnouncementBodyView({
  body,
  content = '',
  headingIdPrefix,
  renderImage,
}: {
  body: AnnouncementBody | null;
  content?: string;
  headingIdPrefix?: string;
  renderImage: (image: AnnouncementImageAttributes, index: number) => ReactNode;
}) {
  let imageIndex = 0;
  let headingIndex = 0;
  function render(node: AnnouncementNode, key: number): ReactNode {
    if (node.type === 'text') {
      let result: ReactNode = node.text;
      for (const mark of node.marks ?? []) {
        if (mark.type === 'bold') result = <strong>{result}</strong>;
        if (mark.type === 'italic') result = <em>{result}</em>;
        if (mark.type === 'underline') result = <u>{result}</u>;
        if (mark.type === 'strike') result = <s>{result}</s>;
        if (mark.type === 'textStyle')
          result = <span style={{ color: mark.attrs.color }}>{result}</span>;
        if (mark.type === 'link')
          result = (
            <a
              href={mark.attrs.href}
              title={mark.attrs.title ?? undefined}
              target="_blank"
              rel="noopener noreferrer nofollow"
            >
              {result}
            </a>
          );
      }
      return <Fragment key={key}>{result}</Fragment>;
    }
    if (node.type === 'hardBreak') return <br key={key} />;
    if (node.type === 'image') {
      const currentImageIndex = imageIndex++;
      return (
        <figure
          key={key}
          className="announcement-rich-image"
          style={{
            width: node.attrs.width + '%',
            marginLeft: node.attrs.align === 'left' ? 0 : 'auto',
            marginRight: node.attrs.align === 'right' ? 0 : 'auto',
          }}
        >
          {renderImage(node.attrs, currentImageIndex)}
          {node.attrs.caption && <figcaption>{node.attrs.caption}</figcaption>}
        </figure>
      );
    }
    const children = node.content?.map(render);
    if (node.type === 'paragraph')
      return (
        <p key={key} style={{ textAlign: node.attrs?.textAlign ?? undefined }}>
          {children ?? <br />}
        </p>
      );
    if (node.type === 'heading') {
      const headingId = headingIdPrefix ? `${headingIdPrefix}-${headingIndex++}` : undefined;
      return node.attrs.level === 2 ? (
        <h2 key={key} id={headingId} style={{ textAlign: node.attrs.textAlign ?? undefined }}>
          {children}
        </h2>
      ) : (
        <h3 key={key} id={headingId} style={{ textAlign: node.attrs.textAlign ?? undefined }}>
          {children}
        </h3>
      );
    }
    if (node.type === 'bulletList') return <ul key={key}>{children}</ul>;
    if (node.type === 'orderedList')
      return (
        <ol key={key} start={node.attrs?.start}>
          {children}
        </ol>
      );
    if (node.type === 'listItem') return <li key={key}>{children}</li>;
    return <blockquote key={key}>{children}</blockquote>;
  }
  return (
    <div className="announcement-rich-body">
      {announcementDocument(body, content).doc.content.map(render)}
    </div>
  );
}
