'use client';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  visualHistoryPageSize,
  visualScenes,
  visualVideoScene,
  type VisualHistoryItem,
  type VisualHistoryPage,
} from '../../../../../packages/contracts/src/visual-factory';
import { generationStatus } from '../../../../../packages/contracts/src/generation';
import { BrandMark, ErrorNotice, Icon, Skeleton, date } from '../../ui';
import { useDashboard } from '../shell';
import { VideoResult } from './video/video-result';

export default function VisualHistory({
  onOpen,
  onOpenVideo,
  onBackFromVideo,
  videoJobId,
  initialScene = '',
  onViewAll,
  compact = false,
  refresh = 0,
}: {
  onOpen(id: string): void;
  onOpenVideo(id: string): void;
  onBackFromVideo(): void;
  videoJobId?: string;
  initialScene?: string;
  onViewAll?(): void;
  compact?: boolean;
  refresh?: number;
}) {
  const { isGuest, requireAuth } = useDashboard();
  const [data, setData] = useState<VisualHistoryPage>();
  const [page, setPage] = useState(1),
    [scene, setScene] = useState(initialScene),
    [status, setStatus] = useState(''),
    [error, setError] = useState('');
  const [loading, setLoading] = useState(false),
    [retry, setRetry] = useState(0);
  const [deleting, setDeleting] = useState(''),
    [notice, setNotice] = useState('');
  const deleteLock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function remove(item: VisualHistoryItem) {
    if (deleteLock.current) return;
    deleteLock.current = true;
    setDeleting(item.id);
    setError('');
    setNotice('');
    try {
      const path =
        item.scene === visualVideoScene.id ? '/video-jobs/' : '/visual-factory/creations/';
      const result = await api<{ message: string }>(path + item.id, 'DELETE');
      if (alive.current) {
        setNotice(result.message);
        setRetry((v) => v + 1);
      }
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    } finally {
      deleteLock.current = false;
      if (alive.current) setDeleting('');
    }
  }
  useEffect(() => {
    if (isGuest) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    setError('');
    const path =
      '/visual-factory/history?' +
      new URLSearchParams({
        page: String(page),
        ...(scene ? { scene } : {}),
        ...(status ? { status } : {}),
      });
    async function load() {
      try {
        const next = await api<VisualHistoryPage>(path);
        if (!alive) return;
        if (!next.items.length && page > 1) {
          setPage((p) => p - 1);
          return;
        }
        setData(next);
        if (
          next.items.some(
            (item) =>
              item.scene === visualVideoScene.id &&
              (item.thumbnailPending || item.status === 'PENDING' || item.status === 'RUNNING'),
          )
        )
          timer = setTimeout(() => void load(), 4000);
      } catch (e) {
        if (alive) setError(messageOf(e));
      } finally {
        if (alive) setLoading(false);
      }
    }
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [isGuest, page, scene, status, refresh, retry]);
  if (isGuest) {
    if (compact) return null;
    return (
      <section className="vf-history" aria-label="创作记录">
        <div className="panel empty-state">
          <Icon name="image" size={28} />
          <h3>登录后查看个人视觉创作记录与多版本历史</h3>
          <p className="muted">登录后可查看图片作品、精修版本和生成的视频。</p>
          <button
            type="button"
            className="button"
            onClick={() =>
              requireAuth({
                actionLabel: '查看个人视觉创作记录',
                returnTo: '/dashboard/visual-factory?history=1',
              })
            }
          >
            登录解锁创作记录
          </button>
        </div>
      </section>
    );
  }
  if (videoJobId) {
    return (
      <VideoResult
        key={videoJobId}
        id={videoJobId}
        onBack={onBackFromVideo}
        backLabel="返回创作记录"
      />
    );
  }
  return (
    <section className="vf-history" aria-label="创作记录">
      <div className="vf-section-heading">
        <div>
          <h2>{compact ? '最近创作' : '创作记录'}</h2>
        </div>
        {compact && onViewAll && !!data?.total && (
          <button type="button" className="text-link vf-history-more" onClick={onViewAll}>
            查看全部（{data.total}） →
          </button>
        )}
        {!compact && data && <span className="vf-history-count">共 {data.total} 项作品</span>}
      </div>
      {!compact && (
        <div className="vf-history-filters">
          <label>
            创作场景
            <select
              value={scene}
              onChange={(e) => {
                setScene(e.target.value);
                setPage(1);
              }}
            >
              <option value="">全部场景</option>
              {[...visualScenes, visualVideoScene].map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            任务状态
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">全部状态</option>
              {Object.entries(generationStatus).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {error && <ErrorNotice message={error} retry={() => setRetry((v) => v + 1)} />}
      {notice && (
        <p className="vf-history-notice" role="status">
          {notice}
        </p>
      )}
      {loading ? (
        <Skeleton label="正在加载创作记录" />
      ) : (
        <div className={'vf-work-grid' + (compact ? ' vf-work-grid-compact' : '')}>
          {!data?.items.length && (
            <p className="muted vf-history-empty">暂无创作记录，选择上方场景开始创作。</p>
          )}
          {(compact ? data?.items.slice(0, 4) : data?.items)?.map((w) => (
            <article className="vf-work-item" key={w.id} aria-label={w.title}>
              <button
                type="button"
                className="vf-work-card"
                onClick={() => (w.scene === visualVideoScene.id ? onOpenVideo(w.id) : onOpen(w.id))}
              >
                {w.thumbnailUrl ? (
                  <img src={w.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                ) : (
                  <span className="vf-work-placeholder" aria-hidden>
                    <BrandMark />
                  </span>
                )}
                <span className="vf-work-body">
                  <strong>{w.title}</strong>
                  <small>
                    {w.scene === visualVideoScene.id
                      ? `${visualVideoScene.name} · ${w.duration} 秒 · ${w.ratio}`
                      : `${visualScenes.find((s) => s.id === w.scene)?.name} · ${w.versionCount} 个版本`}
                  </small>
                  <span className="vf-work-meta-row">
                    <small>{date(w.updatedAt)}</small>
                    <span className={'vf-status vf-status-' + w.status}>
                      {generationStatus[w.status]}
                    </span>
                  </span>
                </span>
              </button>
              <div className="vf-work-actions">
                <button
                  type="button"
                  className="text-link vf-delete"
                  disabled={!!deleting}
                  aria-label={'删除创作：' + w.title}
                  onClick={() => void remove(w)}
                >
                  {deleting === w.id ? '正在删除…' : '删除记录'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      {!compact && (
        <nav className="vf-history-pagination" aria-label="创作记录分页">
          <button
            type="button"
            className="outline"
            disabled={page === 1 || loading || !!deleting}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </button>
          <span aria-live="polite">第 {page} 页</span>
          <button
            type="button"
            className="outline"
            disabled={loading || !!deleting || page * visualHistoryPageSize >= (data?.total ?? 0)}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </button>
        </nav>
      )}
    </section>
  );
}
