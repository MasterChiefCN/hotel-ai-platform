'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnnouncementAdjacentItem,
  AnnouncementDetailView,
} from '../../../../../packages/contracts/src/announcements';
import { date, Icon } from '../../ui';
import ArticleBody from '../announcement-body';
import {
  announcementMediaMeta,
  estimateReadMinutes,
  extractHeadings,
  formatDeadline,
  highlightParts,
  isRecentAnnouncement,
} from './helpers';

export function HighlightText({ text, query }: { text: string; query?: string }) {
  const parts = useMemo(() => highlightParts(text, query ?? ''), [text, query]);
  return (
    <>
      {parts.map((part, index) =>
        part.match ? (
          <mark key={index} className="ann-mark">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

export default function AnnouncementReader({
  item,
  mode,
  searchQuery = '',
  backQuery = '',
  prevItem,
  nextItem,
  onSelectItem,
}: {
  item: AnnouncementDetailView;
  mode: 'split' | 'standalone';
  searchQuery?: string;
  backQuery?: string;
  prevItem?: AnnouncementAdjacentItem | null;
  nextItem?: AnnouncementAdjacentItem | null;
  onSelectItem?: (id: string) => void;
}) {
  const [fontSize, setFontSize] = useState<'std' | 'lg'>('std');
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const headingPrefix = `ann-h-${item.id}`;
  const headings = useMemo(
    () => extractHeadings(item.body, item.content, headingPrefix),
    [item.body, item.content, headingPrefix],
  );
  const media = useMemo(() => announcementMediaMeta(item), [item]);
  const deadline = formatDeadline(item.endsAt);
  const recent = isRecentAnnouncement(item);
  const minutes = estimateReadMinutes(item.content);
  const publishedText = date(item.publishedAt ?? item.createdAt);
  const standaloneHref = `/dashboard/announcements/${encodeURIComponent(item.id)}${backQuery}`;

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  async function copyLink() {
    const url = window.location.origin + '/dashboard/announcements/' + encodeURIComponent(item.id);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts; fail quietly.
    }
  }

  function renderAdjacentLink(target: AnnouncementAdjacentItem, direction: 'prev' | 'next') {
    const label = direction === 'prev' ? '← 上一篇' : '下一篇 →';
    const className = `ann-adjacent-card ${direction === 'next' ? 'is-next' : ''}`;
    const href = `/dashboard/announcements/${encodeURIComponent(target.id)}${backQuery}`;
    if (mode === 'split' && onSelectItem) {
      return (
        <button type="button" className={className} onClick={() => onSelectItem(target.id)}>
          <span className="ann-adjacent-dir">{label}</span>
          <span className="ann-adjacent-title">
            {target.pinned && <span className="ann-pin-inline">置顶</span>}
            {target.title}
          </span>
        </button>
      );
    }
    return (
      <Link href={href} className={className}>
        <span className="ann-adjacent-dir">{label}</span>
        <span className="ann-adjacent-title">
          {target.pinned && <span className="ann-pin-inline">置顶</span>}
          {target.title}
        </span>
      </Link>
    );
  }

  return (
    <div className={`ann-reader-shell ${mode === 'split' ? 'is-split' : 'is-standalone'}`}>
      <div className="ann-reader-bar">
        <div className="ann-reader-badges">
          {item.pinned && <span className="ann-badge is-pin">置顶</span>}
          {recent && <span className="ann-badge is-recent">近 7 天新发布</span>}
          {deadline && <span className="ann-badge is-deadline">{deadline}</span>}
        </div>
        <div className="ann-reader-tools">
          <div className="ann-font-switch" role="group" aria-label="正文字号">
            <button
              type="button"
              aria-pressed={fontSize === 'std'}
              className={fontSize === 'std' ? 'is-active' : ''}
              onClick={() => setFontSize('std')}
            >
              标准
            </button>
            <button
              type="button"
              aria-pressed={fontSize === 'lg'}
              className={fontSize === 'lg' ? 'is-active' : ''}
              onClick={() => setFontSize('lg')}
            >
              大号
            </button>
          </div>
          <button type="button" className="ann-tool-btn" onClick={() => void copyLink()}>
            <Icon name="copy" size={14} />
            <span>{copied ? '已复制' : '复制链接'}</span>
          </button>
          {mode === 'split' && (
            <Link className="ann-tool-btn is-link" href={standaloneHref}>
              <span>独立页阅读</span>
              <Icon name="external" size={14} />
            </Link>
          )}
        </div>
      </div>

      <article
        className={
          (mode === 'standalone'
            ? 'panel announcement-article ann-article-card'
            : 'ann-split-article') + (fontSize === 'lg' ? ' is-large' : '')
        }
      >
        {mode === 'standalone' ? (
          <h1>
            <HighlightText text={item.title} query={searchQuery} />
          </h1>
        ) : (
          <div className="ann-split-title" role="heading" aria-level={2}>
            <HighlightText text={item.title} query={searchQuery} />
          </div>
        )}

        <div className="ann-article-meta">
          <span>{publishedText} 发布</span>
          <span>约 {minutes} 分钟阅读</span>
          {media.count > 0 && <span>含 {media.count} 张配图</span>}
        </div>

        {headings.length >= 2 && (
          <nav className="ann-toc" aria-label="公告目录">
            <div className="ann-toc-label">目录大纲</div>
            <div className="ann-toc-list">
              {headings.map((heading) => (
                <button
                  key={heading.id}
                  type="button"
                  className={`ann-toc-chip ${heading.level === 3 ? 'is-sub' : ''}`}
                  onClick={() =>
                    document
                      .getElementById(heading.id)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                >
                  {heading.text}
                </button>
              ))}
            </div>
          </nav>
        )}

        <div className="ann-article-body-wrap">
          <ArticleBody
            id={item.id}
            content={item.content}
            body={item.body}
            headingIdPrefix={headingPrefix}
          />
        </div>
      </article>

      {(prevItem || nextItem) && (
        <nav className="ann-adjacent-grid" aria-label="相邻公告导航">
          {prevItem ? renderAdjacentLink(prevItem, 'prev') : <div />}
          {nextItem ? renderAdjacentLink(nextItem, 'next') : <div />}
        </nav>
      )}
    </div>
  );
}
