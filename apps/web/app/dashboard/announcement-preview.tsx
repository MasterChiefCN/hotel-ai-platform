'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import type {
  AnnouncementPage,
  AnnouncementView,
} from '../../../../packages/contracts/src/announcements';
import { date, ErrorNotice, Icon, Skeleton } from '../ui';
import { isRecentAnnouncement } from './announcements/helpers';
import { useDashboard } from './shell';

export function AnnouncementItem({ item }: { item: AnnouncementView }) {
  const normalized = item.content.replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  const snippet = chars.slice(0, 120).join('') + (chars.length > 120 ? '…' : '');
  const href = '/dashboard/announcements/' + encodeURIComponent(item.id);
  const recent = isRecentAnnouncement(item);
  return (
    <article className="announcement-item">
      <h3>
        {item.pinned && <span className="announcement-pin">置顶</span>}
        {recent && <span className="announcement-recent">近 7 天新</span>}
        <Link href={href}>{item.title}</Link>
      </h3>
      <p>{snippet}</p>
      <div className="announcement-item-foot">
        <small>{date(item.publishedAt ?? item.createdAt)} 发布</small>
        <Link className="text-link" href={href}>
          查看全文
        </Link>
      </div>
    </article>
  );
}

export default function AnnouncementPreview({ showMoreLink = true }: { showMoreLink?: boolean }) {
  const { revision, isGuest } = useDashboard();
  const [data, setData] = useState<AnnouncementPage>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    api<AnnouncementPage>(isGuest ? '/public/announcements' : '/announcements')
      .then((result) => {
        if (active) {
          setData(result);
          setError('');
        }
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [revision, refresh, isGuest]);
  if (error) return <ErrorNotice message={error} retry={() => setRefresh((v) => v + 1)} />;
  if (!data) return <Skeleton label="正在加载系统公告" />;
  if (!data.items.length)
    return (
      <div className="empty-state">
        <Icon name="document" size={32} />
        <h3>暂无公告</h3>
        <p>平台通知将在这里显示。</p>
      </div>
    );
  return (
    <div className="announcement-preview">
      <div className="announcement-list">
        {data.items.slice(0, 3).map((item) => (
          <AnnouncementItem key={item.id} item={item} />
        ))}
      </div>
      {showMoreLink && data.total > 3 && (
        <Link href="/dashboard/announcements" className="text-link announcement-more">
          查看全部公告 <Icon name="arrow" size={16} />
        </Link>
      )}
    </div>
  );
}
