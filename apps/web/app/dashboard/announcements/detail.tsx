'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import type { AnnouncementDetailView } from '../../../../../packages/contracts/src/announcements';
import { ErrorNotice, Icon } from '../../ui';
import { useDashboard } from '../shell';
import AnnouncementReader from './announcement-reader';
import { buildBackQuery, parseAnnouncementQuery } from './helpers';

export default function AnnouncementDetail({ id }: { id: string }) {
  const { isGuest } = useDashboard();
  const [data, setData] = useState<AnnouncementDetailView>();
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [backQuery, setBackQuery] = useState('');

  useEffect(() => {
    const parsed = parseAnnouncementQuery(window.location.search);
    setBackQuery(
      buildBackQuery({
        page: parsed.page,
        pageSize: parsed.pageSize,
        q: parsed.q,
        filter: parsed.filter,
      }),
    );
  }, []);

  useEffect(() => {
    let active = true;
    setData(undefined);
    setError(null);
    const endpoint = isGuest ? '/public/announcements/' : '/announcements/';
    api<AnnouncementDetailView>(endpoint + encodeURIComponent(id))
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause) => {
        if (!active) return;
        setError({
          status: cause instanceof ApiError ? cause.status : undefined,
          message: messageOf(cause),
        });
      });
    return () => {
      active = false;
    };
  }, [id, revision, isGuest]);

  const backHref = `/dashboard/announcements${backQuery}`;

  return (
    <section className="ann-detail-page">
      <div className="ann-detail-top">
        <Link className="ann-back-link" href={backHref}>
          <Icon name="arrow" size={15} className="ann-back-arrow" />
          <span>返回系统公告</span>
        </Link>
      </div>

      {error?.status === 404 ? (
        <div className="panel ann-notfound-card">
          <div className="ann-notfound-icon" aria-hidden="true">
            <Icon name="info" size={24} />
          </div>
          <h1>该公告已撤下或不在展示时间范围内</h1>
          <p>管理员可能已调整发布状态或展示起止时间，已失效内容及附件无法继续读取。</p>
          <Link className="button small-button" href={backHref}>
            返回系统公告
          </Link>
        </div>
      ) : error ? (
        <ErrorNotice message={error.message} retry={() => setRevision((v) => v + 1)} />
      ) : !data ? (
        <div className="panel ann-detail-skeleton" role="status" aria-label="正在加载公告详情">
          <div className="ann-skel-line is-short" />
          <div className="ann-skel-line is-title" />
          <div className="ann-skel-block" />
          <div className="ann-skel-line is-full" />
          <div className="ann-skel-line is-full" />
          <span className="sr-only">正在加载公告详情</span>
        </div>
      ) : (
        <AnnouncementReader
          item={data}
          mode="standalone"
          backQuery={backQuery}
          prevItem={data.adjacent?.prev}
          nextItem={data.adjacent?.next}
        />
      )}
    </section>
  );
}
