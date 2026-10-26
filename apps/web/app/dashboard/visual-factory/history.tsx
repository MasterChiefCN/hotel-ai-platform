'use client';
import { useEffect, useState } from 'react';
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
      {loading ? (
        <Skeleton label="正在加载创作记录" />
      ) : tab === 'works' ? (
        <div className="vf-work-grid">
          {!data?.items.length && <p className="muted">暂无创作记录，选择上方场景开始创作。</p>}
          {(compact ? data?.items.slice(0, 3) : data?.items)?.map((w) => (
            <button className="vf-work-card" key={w.id} onClick={() => onOpen(w.id)}>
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
              <button className="text-link" onClick={() => onLegacy(r.id)}>
                打开创作
              </button>
            </div>
          ))}
        </div>
      )}
      {!compact && (
        <div className="pagination">
          <button
            className="outline"
            disabled={page === 1 || loading}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </button>
          <span>第 {page} 页</span>
          <button
            className="outline"
            disabled={
              loading ||
              page * (tab === 'works' ? 12 : 10) >=
                (tab === 'works' ? (data?.total ?? 0) : (legacy?.total ?? 0))
            }
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </button>
        </div>
      )}
    </section>
  );
}
