'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  otaInformationPlatforms,
  type AnnouncementPage,
  type AnnouncementView,
} from '../../../../../packages/contracts/src/announcements';
import { ErrorNotice, Icon, PageHeading, Skeleton, date } from '../../ui';
import { useDashboard } from '../shell';
import InformationBody from './information-body';

const informationPath = '/dashboard/ota/information';
const publishedDay = (item: AnnouncementView) =>
  new Date(item.publishedAt ?? item.createdAt).toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Shanghai',
  });

function InformationRows({ items }: { items: AnnouncementView[] }) {
  return (
    <div className="ota-information-list">
      {items.map((item) => (
        <Link className="ota-information-row" key={item.id} href={informationPath + '/' + item.id}>
          <time dateTime={item.publishedAt ?? item.createdAt}>{publishedDay(item)}</time>
          <span className="ota-information-platform">
            {otaInformationPlatforms[item.platform ?? 'all']}
          </span>
          <span className="ota-information-title">
            {item.pinned && <span className="announcement-pin">置顶</span>}
            {item.title}
          </span>
          <Icon name="arrow" size={15} />
        </Link>
      ))}
    </div>
  );
}

function useInformation<T>(path: string) {
  const { revision } = useDashboard();
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError('');
    void api<T>(path)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [path, revision, reload]);
  return { data, error, retry: () => setReload((value) => value + 1) };
}

export function OtaInformationPreview() {
  const { data, error, retry } = useInformation<AnnouncementPage>('/announcements?channel=OTA');
  return (
    <section className="panel ota-information" aria-label="OTA平台信息">
      <div className="ota-information-heading">
        <h2>OTA平台信息</h2>
        <Link className="text-link" href={informationPath}>
          查看全部 <Icon name="arrow" size={15} />
        </Link>
      </div>
      {error ? (
        <ErrorNotice message={error} retry={retry} />
      ) : !data ? (
        <Skeleton label="正在加载OTA平台信息" />
      ) : data.items.length ? (
        <InformationRows items={data.items.slice(0, 5)} />
      ) : (
        <p className="ota-information-empty">暂无平台信息，平台动态与经营提醒将在这里发布。</p>
      )}
    </section>
  );
}

function InformationDetail({ id }: { id: string }) {
  const { data, error, retry } = useInformation<AnnouncementView>(
    '/announcements/' + encodeURIComponent(id) + '?channel=OTA',
  );
  return (
    <>
      <Link className="text-link ota-information-back" href={informationPath}>
        返回平台信息
      </Link>
      {error ? (
        <ErrorNotice message={error} retry={retry} />
      ) : !data ? (
        <Skeleton label="正在加载平台信息详情" />
      ) : (
        <article className="panel ota-information-article">
          <span className="ota-information-platform">
            {otaInformationPlatforms[data.platform ?? 'all']}
          </span>
          <h1>{data.title}</h1>
          <div className="ota-information-meta">
            <span>{date(data.publishedAt ?? data.createdAt)} 发布</span>
            {data.sourceName && <span>来源：{data.sourceName}</span>}
          </div>
          <InformationBody id={data.id} content={data.content} body={data.body} />
          {data.sourceUrl && (
            <a
              className="text-link ota-information-source"
              href={data.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              查看原文 <Icon name="external" size={15} />
            </a>
          )}
        </article>
      )}
    </>
  );
}

function InformationList() {
  const [page, setPage] = useState(1);
  const { data, error, retry } = useInformation<AnnouncementPage>(
    '/announcements?channel=OTA&page=' + page,
  );
  return (
    <>
      <Link className="text-link ota-information-back" href="/dashboard/ota">
        返回OTA工作台
      </Link>
      <PageHeading title="OTA平台信息" description="查看OTA平台动态、功能更新与酒店经营提醒。" />
      {error ? (
        <ErrorNotice message={error} retry={retry} />
      ) : !data ? (
        <Skeleton label="正在加载OTA平台信息" />
      ) : (
        <section className="panel ota-information" aria-label="OTA平台信息列表">
          {data.items.length ? (
            <InformationRows items={data.items} />
          ) : (
            <p className="ota-information-empty">暂无平台信息</p>
          )}
        </section>
      )}
      {(page > 1 || (data && data.total > 10)) && (
        <div className="ota-pagination" aria-label="平台信息分页">
          <button
            className="text-button"
            disabled={page === 1 || !data}
            onClick={() => setPage((value) => value - 1)}
          >
            上一页
          </button>
          <span>第 {page} 页</span>
          <button
            className="text-button"
            disabled={!data || page * 10 >= data.total}
            onClick={() => setPage((value) => value + 1)}
          >
            下一页
          </button>
        </div>
      )}
    </>
  );
}

export default function OtaInformationPage({ id }: { id?: string }) {
  return (
    <section className="ota-page">
      {id ? <InformationDetail id={id} /> : <InformationList />}
    </section>
  );
}
