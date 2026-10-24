'use client';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { AnnouncementPage } from '../../../../../packages/contracts/src/announcements';
import { ErrorNotice, PageHeading, Skeleton } from '../../ui';
import { AnnouncementItem } from '../announcement-preview';

export default function AnnouncementsPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AnnouncementPage>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    api<AnnouncementPage>(`/announcements?page=${page}`)
      .then((value) => {
        if (active) {
          setData(value);
          setError('');
        }
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, revision]);
  return (
    <section className="announcements-page">
      <PageHeading title="系统公告" description="查看平台当前发布的通知。" />
      {error && <ErrorNotice message={error} retry={() => setRevision((v) => v + 1)} />}
      {loading && <Skeleton label="正在加载系统公告" />}
      {!loading && data && (
        <div className="panel">
          {data.items.length ? (
            <div className="announcement-list">
              {data.items.map((item) => (
                <AnnouncementItem key={item.id} item={item} />
              ))}
            </div>
          ) : (
            <p className="muted">暂无公告</p>
          )}
          {data.total > 10 && (
            <div className="announcement-pagination">
              <button
                className="text-button"
                disabled={page === 1}
                onClick={() => setPage((v) => v - 1)}
              >
                上一页
              </button>
              <span>第 {page} 页</span>
              <button
                className="text-button"
                disabled={page * 10 >= data.total}
                onClick={() => setPage((v) => v + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
