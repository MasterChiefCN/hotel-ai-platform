'use client';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  visualScenes,
  type VisualCreationPage,
} from '../../../../../packages/contracts/src/visual-factory';
import {
  generationStatus,
  type GenerationView,
} from '../../../../../packages/contracts/src/generation';
import { ErrorNotice, Skeleton, date } from '../../ui';
export default function VisualHistory({
  onOpen,
  onLegacy,
  compact = false,
  refresh = 0,
}: {
  onOpen(id: string): void;
  onLegacy(id: string): void;
  compact?: boolean;
  refresh?: number;
}) {
  const [data, setData] = useState<VisualCreationPage>(),
    [legacy, setLegacy] = useState<{ items: GenerationView[]; total: number }>();
  const [page, setPage] = useState(1),
    [scene, setScene] = useState(''),
    [status, setStatus] = useState(''),
    [tab, setTab] = useState('works'),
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
  async function remove(id: string) {
    if (deleteLock.current) return;
    deleteLock.current = true;
    setDeleting(id);
    setError('');
    setNotice('');
    try {
      const result = await api<{ message: string }>(
        '/visual-factory/' + (tab === 'legacy' ? 'legacy/' : 'creations/') + id,
        'DELETE',
      );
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
    let alive = true;
    setLoading(true);
    setError('');
    const path =
      tab === 'legacy'
        ? '/visual-factory/legacy?page=' + page
        : '/visual-factory/creations?' +
          new URLSearchParams({
            page: String(page),
            ...(scene ? { scene } : {}),
            ...(status ? { status } : {}),
          });
    void api<VisualCreationPage & { items: GenerationView[] }>(path)
      .then((v) => {
        if (alive) {
          if (!v.items.length && page > 1) {
            setPage((p) => p - 1);
            return;
          }
          if (tab === 'legacy') setLegacy(v);
          else setData(v);
        }
      })
      .catch((e) => {
        if (alive) setError(messageOf(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [page, scene, status, tab, refresh, retry]);
  return (
    <section className="vf-history" aria-label="创作记录">
      <div className="vf-section-heading">
        <h2>{compact ? '最近创作' : '创作记录'}</h2>
      </div>
      {!compact && (
        <>
          <div className="tabs">
            <button
              className={tab === 'works' ? 'active' : ''}
              onClick={() => {
                setTab('works');
                setPage(1);
              }}
            >
              我的创作
            </button>
            <button
              className={tab === 'legacy' ? 'active' : ''}
              onClick={() => {
                setTab('legacy');
                setPage(1);
              }}
            >
              历史图片请求
            </button>
          </div>
          {tab === 'works' && (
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
                  {visualScenes.map((s) => (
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
        </>
      )}
      {error && <ErrorNotice message={error} retry={() => setRetry((v) => v + 1)} />}
      {notice && <p role="status">{notice}</p>}
      {loading ? (
        <Skeleton label="正在加载创作记录" />
      ) : tab === 'works' ? (
        <div className="vf-work-grid">
          {!data?.items.length && <p className="muted">暂无创作记录，选择上方场景开始创作。</p>}
          {(compact ? data?.items.slice(0, 3) : data?.items)?.map((w) => (
            <article className="vf-work-item" key={w.id} aria-label={w.title}>
              <button className="vf-work-card" onClick={() => onOpen(w.id)}>
                {w.thumbnailUrl ? (
                  <img src={w.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                ) : (
                  <span className="vf-work-placeholder" aria-hidden>
                    ▧
                  </span>
                )}
                <span>
                  <strong>{w.title}</strong>
                  <small>
                    {visualScenes.find((s) => s.id === w.scene)?.name} · {w.versionCount} 个版本
                  </small>
                  <small>{date(w.updatedAt)}</small>
                  <span className={'vf-status vf-status-' + w.status}>
                    {generationStatus[w.status]}
                  </span>
                </span>
              </button>
              <div className="vf-work-actions">
                <button
                  className="text-link vf-delete"
                  disabled={!!deleting}
                  aria-label={'删除创作：' + w.title}
                  onClick={() => void remove(w.id)}
                >
                  {deleting === w.id ? '正在删除…' : '删除记录'}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="panel">
          {!legacy?.items.length && <p>暂无历史图片请求</p>}
          {legacy?.items.map((r) => (
            <div className="generation-history-row" key={r.id}>
              <div>
                <strong>{r.modelName}</strong>
                <small>
                  {date(r.createdAt)} · {generationStatus[r.status]}
                </small>
              </div>
              <div className="vf-legacy-actions">
                <button className="text-link" disabled={!!deleting} onClick={() => onLegacy(r.id)}>
                  打开创作
                </button>
                <button
                  className="text-link vf-delete"
                  disabled={!!deleting}
                  aria-label={'删除历史图片请求：' + r.modelName}
                  onClick={() => void remove(r.id)}
                >
                  {deleting === r.id ? '正在删除…' : '删除记录'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!compact && (
        <nav className="vf-history-pagination" aria-label="创作记录分页">
          <button
            className="outline"
            disabled={page === 1 || loading || !!deleting}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </button>
          <span aria-live="polite">第 {page} 页</span>
          <button
            className="outline"
            disabled={
              loading ||
              !!deleting ||
              page * (tab === 'works' ? 12 : 10) >=
                (tab === 'works' ? (data?.total ?? 0) : (legacy?.total ?? 0))
            }
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </button>
        </nav>
      )}
      <p className="muted vf-history-note">
        删除记录后，图片仍保留在素材库中；正在执行的任务会继续完成。
      </p>
    </section>
  );
}
