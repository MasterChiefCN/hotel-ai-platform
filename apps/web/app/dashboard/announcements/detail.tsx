'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { AnnouncementView } from '../../../../../packages/contracts/src/announcements';
import { ErrorNotice, Skeleton, date } from '../../ui';
import ArticleBody from '../announcement-body';

export default function AnnouncementDetail({ id }: { id: string }) {
  const [data, setData] = useState<AnnouncementView>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError('');
    api<AnnouncementView>('/announcements/' + encodeURIComponent(id))
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [id, revision]);
  return (
    <section className="announcements-page">
      <Link className="text-link" href="/dashboard/announcements">
        返回系统公告
      </Link>
      {error ? (
        <ErrorNotice message={error} retry={() => setRevision((v) => v + 1)} />
      ) : !data ? (
        <Skeleton label="正在加载公告详情" />
      ) : (
        <article className="panel announcement-article">
          <h1>{data.title}</h1>
          <p className="muted">{date(data.publishedAt ?? data.createdAt)} 发布</p>
          <ArticleBody id={data.id} content={data.content} body={data.body} />
        </article>
      )}
    </section>
  );
}
