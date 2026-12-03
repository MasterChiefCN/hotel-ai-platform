'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  ANNOUNCEMENT_PAGE_SIZES,
  otaInformationPlatforms,
  type AnnouncementDetailView,
  type AnnouncementPage,
  type AnnouncementPageSize,
  type AnnouncementView,
  type OtaInformationPlatform,
} from '../../../../../packages/contracts/src/announcements';
import { ErrorNotice, Icon, PageHeading, Skeleton, date } from '../../ui';
import ArticleBody from '../announcement-body';
import { estimateReadMinutes, isRecentAnnouncement } from '../announcements/helpers';
import { useDashboard } from '../shell';

const informationPath = '/dashboard/ota/information';
const publishedDay = (item: AnnouncementView) =>
  new Date(item.publishedAt ?? item.createdAt).toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Shanghai',
  });

const platformFilterOptions: { id: '' | OtaInformationPlatform; label: string }[] = [
  { id: '', label: '全部平台' },
  { id: 'ctrip', label: otaInformationPlatforms.ctrip },
  { id: 'meituan', label: otaInformationPlatforms.meituan },
  { id: 'feizhu', label: otaInformationPlatforms.feizhu },
  { id: 'douyin', label: otaInformationPlatforms.douyin },
  { id: 'all', label: otaInformationPlatforms.all },
];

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
            {isRecentAnnouncement(item) && <span className="ota-info-new">近 7 天新</span>}
            {item.title}
          </span>
          <Icon name="arrow" size={15} />
        </Link>
      ))}
    </div>
  );
}

function useInformation<T>(path: string) {
  const { isGuest, revision } = useDashboard();
  const effectivePath = isGuest && path.startsWith('/announcements') ? '/public' + path : path;
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError('');
    void api<T>(effectivePath)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [effectivePath, revision, reload]);
  return { data, error, retry: () => setReload((value) => value + 1) };
}

export function OtaInformationPreview() {
  const [platform, setPlatform] = useState<'' | OtaInformationPlatform>('');
  const params = new URLSearchParams({ channel: 'OTA' });
  if (platform) params.set('platform', platform);
  const { data, error, retry } = useInformation<AnnouncementPage>(
    '/announcements?' + params.toString(),
  );

  return (
    <section className="panel ota-information" aria-label="OTA平台信息">
      <div className="ota-information-heading">
        <h2>OTA平台信息</h2>
        <Link className="text-link" href={informationPath}>
          查看全部 <Icon name="arrow" size={15} />
        </Link>
      </div>
      <div className="ota-info-pills" role="group" aria-label="按平台筛选动态">
        {platformFilterOptions.map((opt) => (
          <button
            key={opt.id || 'all-platforms'}
            type="button"
            className="ota-filter-pill"
            aria-pressed={platform === opt.id}
            onClick={() => setPlatform(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {error ? (
        <ErrorNotice message={error} retry={retry} />
      ) : !data ? (
        <Skeleton label="正在加载OTA平台信息" />
      ) : data.items.length ? (
        <InformationRows items={data.items.slice(0, 5)} />
      ) : (
        <p className="ota-information-empty">
          {platform ? '该平台暂无有效动态。' : '暂无平台信息，平台动态与经营提醒将在这里发布。'}
        </p>
      )}
    </section>
  );
}

function InformationDetail({ id }: { id: string }) {
  const [fontSize, setFontSize] = useState<'std' | 'lg'>('std');
  const { data, error, retry } = useInformation<AnnouncementDetailView>(
    '/announcements/' + encodeURIComponent(id) + '?channel=OTA',
  );
  const prevItem = data?.adjacent?.prev;
  const nextItem = data?.adjacent?.next;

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
        <article
          className={`panel ota-information-article ${fontSize === 'lg' ? 'is-large-text' : ''}`}
        >
          <div className="ota-info-detail-top">
            <div className="ota-info-detail-badges">
              <span className="ota-information-platform">
                {otaInformationPlatforms[data.platform ?? 'all']}
              </span>
              {data.pinned && <span className="announcement-pin">置顶</span>}
              {isRecentAnnouncement(data) && <span className="ota-info-new">近 7 天新发布</span>}
            </div>
            <div className="ota-font-switch" role="group" aria-label="正文字号">
              <button
                type="button"
                aria-pressed={fontSize === 'std'}
                onClick={() => setFontSize('std')}
              >
                标准
              </button>
              <button
                type="button"
                aria-pressed={fontSize === 'lg'}
                onClick={() => setFontSize('lg')}
              >
                大号
              </button>
            </div>
          </div>
          <h1>{data.title}</h1>
          <div className="ota-information-meta">
            <span>{date(data.publishedAt ?? data.createdAt)} 发布</span>
            <span>约 {estimateReadMinutes(data.content)} 分钟阅读</span>
            {data.sourceName && <span>来源：{data.sourceName}</span>}
          </div>
          <ArticleBody id={data.id} content={data.content} body={data.body} />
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
          {(prevItem || nextItem) && (
            <nav className="ota-info-adjacent" aria-label="上下篇动态">
              {prevItem ? (
                <Link className="ota-adjacent-link" href={informationPath + '/' + prevItem.id}>
                  <span className="ota-adjacent-dir">← 上一篇</span>
                  <span className="ota-adjacent-title">{prevItem.title}</span>
                </Link>
              ) : (
                <span />
              )}
              {nextItem && (
                <Link
                  className="ota-adjacent-link is-next"
                  href={informationPath + '/' + nextItem.id}
                >
                  <span className="ota-adjacent-dir">下一篇 →</span>
                  <span className="ota-adjacent-title">{nextItem.title}</span>
                </Link>
              )}
            </nav>
          )}
        </article>
      )}
    </>
  );
}

function InformationList() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<AnnouncementPageSize>(10);
  const [platform, setPlatform] = useState<'' | OtaInformationPlatform>('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const next = searchInput.trim();
    if (next === searchQuery) return;
    const timer = setTimeout(() => {
      setSearchQuery(next);
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [searchInput, searchQuery]);

  const params = new URLSearchParams({
    channel: 'OTA',
    page: String(page),
    pageSize: String(pageSize),
  });
  if (platform) params.set('platform', platform);
  if (searchQuery) params.set('search', searchQuery);

  const { data, error, retry } = useInformation<AnnouncementPage>(
    '/announcements?' + params.toString(),
  );

  return (
    <>
      <Link className="text-link ota-information-back" href="/dashboard/ota">
        返回OTA工作台
      </Link>
      <PageHeading title="OTA平台信息" description="查看OTA平台动态、功能更新与酒店经营提醒。" />

      <div className="panel ota-info-toolbar">
        <div className="ota-info-pills" role="group" aria-label="平台筛选">
          {platformFilterOptions.map((opt) => (
            <button
              key={opt.id || 'all-platforms'}
              type="button"
              className="ota-filter-pill"
              aria-pressed={platform === opt.id}
              onClick={() => {
                setPlatform(opt.id);
                setPage(1);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="ota-info-search-controls">
          <div className="ota-search-box">
            <Icon name="search" size={15} />
            <input
              type="search"
              aria-label="搜索平台信息"
              placeholder="搜索标题或正文关键词…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                className="ota-search-clear"
                aria-label="清除搜索"
                onClick={() => {
                  setSearchInput('');
                  setSearchQuery('');
                  setPage(1);
                }}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
          <label className="ota-pagesize-select">
            <span>每页</span>
            <select
              aria-label="每页显示条数"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) as AnnouncementPageSize);
                setPage(1);
              }}
            >
              {ANNOUNCEMENT_PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} 条
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error ? (
        <ErrorNotice message={error} retry={retry} />
      ) : !data ? (
        <Skeleton label="正在加载OTA平台信息" />
      ) : (
        <section className="panel ota-information" aria-label="OTA平台信息列表">
          {data.items.length ? (
            <InformationRows items={data.items} />
          ) : (
            <div className="ota-info-empty-box">
              <p className="ota-information-empty">
                {platform || searchQuery ? '没有匹配的平台信息。' : '暂无平台信息'}
              </p>
              {(platform || searchQuery) && (
                <button
                  type="button"
                  className="secondary-button ota-compact-btn"
                  onClick={() => {
                    setPlatform('');
                    setSearchInput('');
                    setSearchQuery('');
                    setPage(1);
                  }}
                >
                  重置筛选
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {(page > 1 || (data && data.total > pageSize)) && (
        <div className="ota-pagination" aria-label="平台信息分页">
          <button
            type="button"
            className="text-button"
            disabled={page === 1 || !data}
            onClick={() => setPage((value) => value - 1)}
          >
            上一页
          </button>
          <span>
            第 {page} 页 · 共 {data?.total ?? 0} 条
          </span>
          <button
            type="button"
            className="text-button"
            disabled={!data || page * pageSize >= data.total}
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
