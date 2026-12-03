'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  ANNOUNCEMENT_PAGE_SIZES,
  type AnnouncementDetailView,
  type AnnouncementFilter,
  type AnnouncementPage,
  type AnnouncementPageSize,
  type AnnouncementView,
} from '../../../../../packages/contracts/src/announcements';
import { BrandMark, ErrorNotice, Icon } from '../../ui';
import { useDashboard } from '../shell';
import AnnouncementReader, { HighlightText } from './announcement-reader';
import {
  announcementImageUrl,
  announcementMediaMeta,
  buildAnnouncementQuery,
  buildBackQuery,
  estimateReadMinutes,
  formatDeadline,
  formatShortDate,
  isRecentAnnouncement,
  normalizeSnippet,
  parseAnnouncementQuery,
} from './helpers';

const FILTER_OPTIONS: { key: AnnouncementFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pinned', label: '置顶重要' },
  { key: 'images', label: '含配图' },
];

export default function AnnouncementsWorkspace() {
  const { isGuest } = useDashboard();
  const [hydrated, setHydrated] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<AnnouncementPageSize>(10);
  const [filter, setFilter] = useState<AnnouncementFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [data, setData] = useState<AnnouncementPage>();
  const [activeDetail, setActiveDetail] = useState<AnnouncementDetailView>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, true>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const listSeq = useRef(0);
  const detailSeq = useRef(0);

  // Hydrate initial state from URL once after mount and listen for browser Back/Forward.
  useEffect(() => {
    const syncFromLocation = () => {
      const parsed = parseAnnouncementQuery(window.location.search);
      setPage(parsed.page);
      setPageSize(parsed.pageSize);
      setSearchInput(parsed.q);
      setCommittedQuery(parsed.q);
      setFilter(parsed.filter);
      setSelectedId(parsed.id);
    };
    syncFromLocation();
    setHydrated(true);

    const media = window.matchMedia('(min-width: 1120px)');
    const updateMedia = () => setIsDesktop(media.matches);
    updateMedia();
    media.addEventListener('change', updateMedia);
    window.addEventListener('popstate', syncFromLocation);
    return () => {
      media.removeEventListener('change', updateMedia);
      window.removeEventListener('popstate', syncFromLocation);
    };
  }, []);

  // Debounce search input updates into committed query.
  useEffect(() => {
    if (!hydrated) return;
    if (searchInput.trim() === committedQuery) return;
    const timer = setTimeout(() => {
      setCommittedQuery(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [hydrated, searchInput, committedQuery]);

  // Keep URL query synchronized so returning from standalone details restores list state.
  useEffect(() => {
    if (!hydrated) return;
    const nextSearch = buildAnnouncementQuery({
      page,
      pageSize,
      q: committedQuery,
      filter,
      id: isDesktop ? selectedId : '',
    });
    if (window.location.search !== nextSearch) {
      window.history.replaceState(null, '', nextSearch || window.location.pathname);
    }
  }, [hydrated, page, pageSize, committedQuery, filter, isDesktop, selectedId]);

  const reload = useCallback(async () => {
    const token = ++listSeq.current;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      filter,
      ...(committedQuery ? { search: committedQuery } : {}),
    });
    try {
      const endpoint = isGuest ? '/public/announcements' : '/announcements';
      const result = await api<AnnouncementPage>(`${endpoint}?${params.toString()}`);
      if (token !== listSeq.current) return;
      if (!result.items.length && page > 1) {
        setPage((prev) => Math.max(1, prev - 1));
        return;
      }
      setData(result);
      setError('');
      setSelectedId((prev) => {
        if (prev && result.items.some((item) => item.id === prev)) return prev;
        return result.items[0]?.id ?? '';
      });
    } catch (cause) {
      if (token === listSeq.current) setError(messageOf(cause));
    } finally {
      if (token === listSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [page, pageSize, filter, committedQuery, isGuest]);

  useEffect(() => {
    if (!hydrated) return;
    void reload();
  }, [hydrated, reload, revision]);

  // Fetch active detail metadata (including server adjacent navigation) on desktop split pane.
  useEffect(() => {
    if (!hydrated || !isDesktop || !selectedId) {
      setActiveDetail(undefined);
      setDetailLoading(false);
      return;
    }
    const token = ++detailSeq.current;
    setDetailLoading(true);
    const detailEndpoint = isGuest ? '/public/announcements/' : '/announcements/';
    api<AnnouncementDetailView>(`${detailEndpoint}${encodeURIComponent(selectedId)}`)
      .then((detail) => {
        if (token === detailSeq.current) setActiveDetail(detail);
      })
      .catch((cause) => {
        if (token !== detailSeq.current) return;
        if (cause instanceof ApiError && cause.status === 404) {
          setRevision((v) => v + 1);
        }
      })
      .finally(() => {
        if (token === detailSeq.current) setDetailLoading(false);
      });
  }, [hydrated, isDesktop, selectedId, revision, isGuest]);

  const backQuery = useMemo(
    () => buildBackQuery({ page, pageSize, q: committedQuery, filter }),
    [page, pageSize, committedQuery, filter],
  );

  const selectedListItem = useMemo(
    () => data?.items.find((item) => item.id === selectedId) ?? data?.items[0],
    [data, selectedId],
  );

  const readerItem: AnnouncementDetailView | undefined = useMemo(() => {
    if (activeDetail && activeDetail.id === selectedId) return activeDetail;
    if (selectedListItem) return selectedListItem;
    return undefined;
  }, [activeDetail, selectedId, selectedListItem]);

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));
  const totalAll = data?.totalAll ?? data?.total ?? 0;
  const counts: Record<AnnouncementFilter, number> = {
    all: totalAll,
    pinned: data?.pinnedCount ?? 0,
    images: data?.withImagesCount ?? 0,
  };

  function handleRefresh() {
    if (loading || refreshing) return;
    setRefreshing(true);
    setRevision((v) => v + 1);
  }

  function clearFilters() {
    setSearchInput('');
    setCommittedQuery('');
    setFilter('all');
    setPage(1);
  }

  function handleCardClick(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (
      !isDesktop ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    setSelectedId(id);
  }

  function renderCard(item: AnnouncementView) {
    const active = isDesktop && (selectedListItem?.id === item.id || selectedId === item.id);
    const media = announcementMediaMeta(item);
    const recent = isRecentAnnouncement(item);
    const deadline = formatDeadline(item.endsAt);
    const minutes = estimateReadMinutes(item.content);
    const href = `/dashboard/announcements/${encodeURIComponent(item.id)}${backQuery}`;
    const showThumb = Boolean(media.firstAssetId) && !brokenThumbs[item.id];

    return (
      <article key={item.id} className={`ann-card ${active ? 'is-active' : ''}`}>
        <Link
          href={href}
          className="ann-card-link"
          aria-current={active ? 'true' : undefined}
          onClick={(event) => handleCardClick(event, item.id)}
        >
          <div className="ann-card-main">
            {(item.pinned || recent || deadline) && (
              <div className="ann-card-badges">
                {item.pinned && <span className="ann-badge is-pin">置顶</span>}
                {recent && <span className="ann-badge is-recent">近 7 天新发布</span>}
                {deadline && <span className="ann-badge is-deadline">{deadline}</span>}
              </div>
            )}
            <h3 className="ann-card-title">
              <HighlightText text={item.title} query={committedQuery} />
            </h3>
            <p className="ann-card-snippet">
              <HighlightText text={normalizeSnippet(item.content, 130)} query={committedQuery} />
            </p>
            <div className="ann-card-meta">
              <span>{formatShortDate(item.publishedAt ?? item.createdAt)}</span>
              <span>约 {minutes} 分钟</span>
              {media.count > 0 && <span>含 {media.count} 图</span>}
              <span className="ann-card-cta">{isDesktop && active ? '正在阅读' : '查看全文'}</span>
            </div>
          </div>
          {showThumb && media.firstAssetId && (
            <div className="ann-card-thumb" aria-hidden="true">
              <img
                src={announcementImageUrl(item.id, media.firstAssetId, isGuest)}
                alt=""
                loading="lazy"
                onError={() => setBrokenThumbs((prev) => ({ ...prev, [item.id]: true }))}
              />
            </div>
          )}
        </Link>
      </article>
    );
  }

  return (
    <section className="ann-page">
      <header className="ann-header">
        <div className="ann-header-title">
          <div className="ann-title-row">
            <h1>系统公告</h1>
            {data && <span className="ann-total-pill">{totalAll} 条有效公告</span>}
          </div>
          <p>及时了解平台功能升级、运营指南与系统维护通知。</p>
        </div>
        <button
          type="button"
          className="ann-refresh-btn"
          aria-label="刷新公告"
          title="刷新公告"
          disabled={loading || refreshing}
          onClick={handleRefresh}
        >
          <Icon name="refresh" size={16} className={refreshing ? 'ann-spin' : ''} />
          <span>刷新</span>
        </button>
      </header>

      <div className="ann-toolbar">
        <div className="ann-filter-tabs" role="tablist" aria-label="公告筛选">
          {FILTER_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              role="tab"
              aria-label={option.label}
              aria-selected={filter === option.key}
              className={`ann-filter-tab ${filter === option.key ? 'is-active' : ''}`}
              onClick={() => {
                setFilter(option.key);
                setPage(1);
              }}
            >
              <span>{option.label}</span>
              {data && (
                <span className="ann-tab-count" aria-hidden="true">
                  {counts[option.key]}
                </span>
              )}
            </button>
          ))}
        </div>

        <form
          className="ann-search-form"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setCommittedQuery(searchInput.trim());
            setPage(1);
          }}
        >
          <Icon name="search" size={16} className="ann-search-icon" />
          <input
            type="search"
            className="ann-search-input"
            aria-label="搜索系统公告"
            placeholder="搜索公告标题或正文内容"
            maxLength={100}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {searchInput && (
            <button
              type="button"
              className="ann-search-clear"
              aria-label="清除搜索"
              onClick={() => {
                setSearchInput('');
                setCommittedQuery('');
                setPage(1);
              }}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </form>
      </div>

      {error && <ErrorNotice message={error} retry={handleRefresh} />}

      {loading ? (
        <div className="ann-skeleton-wrap" role="status" aria-label="正在加载系统公告">
          <div className="ann-skeleton-list">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="ann-skeleton-card">
                <div className="ann-skel-line is-short" />
                <div className="ann-skel-line is-title" />
                <div className="ann-skel-line is-full" />
              </div>
            ))}
          </div>
          <div className="ann-skeleton-reader" aria-hidden="true">
            <div className="ann-skel-line is-title" />
            <div className="ann-skel-line is-short" />
            <div className="ann-skel-block" />
            <div className="ann-skel-line is-full" />
            <div className="ann-skel-line is-full" />
          </div>
          <span className="sr-only">正在加载系统公告</span>
        </div>
      ) : data && !data.items.length ? (
        <div className="panel ann-empty-panel">
          <BrandMark size={40} className="ann-empty-mark" />
          <h2>{committedQuery || filter !== 'all' ? '没有找到匹配的公告' : '暂无公告'}</h2>
          <p>
            {committedQuery || filter !== 'all'
              ? '请尝试调整搜索关键词或切换筛选分类后重新查看。'
              : '平台通知、版本升级与系统维护信息发布后将在这里展示。'}
          </p>
          {committedQuery || filter !== 'all' ? (
            <button type="button" className="button small-button" onClick={clearFilters}>
              清空搜索与筛选
            </button>
          ) : (
            <button type="button" className="button outline small-button" onClick={handleRefresh}>
              刷新查看
            </button>
          )}
        </div>
      ) : (
        data && (
          <div className="ann-split">
            <div className="ann-directory-col">
              <div className="ann-directory-list">{data.items.map(renderCard)}</div>
              <div className="ann-pagination" aria-label="公告分页">
                <span className="ann-page-summary">
                  共 {data.total} 条 · 第 {page} / {totalPages} 页
                </span>
                <div className="ann-page-controls">
                  <select
                    aria-label="每页显示条数"
                    className="ann-page-size"
                    value={pageSize}
                    onChange={(event) => {
                      const nextSize = Number(event.target.value) === 20 ? 20 : 10;
                      setPageSize(nextSize);
                      setPage(1);
                    }}
                  >
                    {ANNOUNCEMENT_PAGE_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size} 条/页
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ann-page-btn"
                    disabled={page <= 1}
                    onClick={() => setPage((v) => Math.max(1, v - 1))}
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    className="ann-page-btn"
                    disabled={page >= totalPages}
                    onClick={() => setPage((v) => v + 1)}
                  >
                    下一页
                  </button>
                </div>
              </div>
            </div>

            {isDesktop && (
              <div className="ann-reader-col">
                {readerItem ? (
                  <AnnouncementReader
                    item={readerItem}
                    mode="split"
                    searchQuery={committedQuery}
                    backQuery={backQuery}
                    prevItem={readerItem.adjacent?.prev}
                    nextItem={readerItem.adjacent?.next}
                    onSelectItem={(targetId) => setSelectedId(targetId)}
                  />
                ) : detailLoading ? (
                  <div
                    className="panel ann-reader-loading"
                    role="status"
                    aria-label="正在加载公告详情"
                  >
                    <div className="ann-skel-line is-title" />
                    <div className="ann-skel-block" />
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )
      )}
    </section>
  );
}
