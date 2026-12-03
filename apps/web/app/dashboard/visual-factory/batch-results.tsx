'use client';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  VisualBatchView,
  VisualBatchSummary,
} from '../../../../../packages/contracts/src/visual-factory';
import { generationStatus } from '../../../../../packages/contracts/src/generation';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import { date, ErrorNotice } from '../../ui';
import { useDashboard } from '../shell';

export function RecentBatches({ compact, onOpen }: { compact: boolean; onOpen(id: string): void }) {
  const { isGuest } = useDashboard();
  const [rows, setRows] = useState<VisualBatchSummary[]>([]);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (isGuest) return;
    let live = true;
    void api<VisualBatchSummary[]>('/visual-factory/batches')
      .then((v) => {
        if (live) setRows(v);
      })
      .catch((e) => {
        if (live) setError(messageOf(e));
      });
    return () => {
      live = false;
    };
  }, [isGuest]);
  if (isGuest || (!rows.length && !error)) return null;
  const visibleRows = !compact && expanded ? rows : rows.slice(0, compact ? 3 : 6);
  return (
    <section className={compact ? 'vf-recent-batches-spaced' : undefined} aria-label="批量修图记录">
      {error && <ErrorNotice message={error} />}
      {!!rows.length && (
        <>
          <div className="vf-section-heading">
            <h2>最近批量修图</h2>
            {!compact && rows.length > 6 && (
              <button
                type="button"
                className="text-link"
                aria-expanded={expanded}
                aria-controls="vf-recent-batch-list"
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? '收起批次' : `查看全部批次（${rows.length}）`}
              </button>
            )}
          </div>
          <div className="vf-batch-list" id="vf-recent-batch-list">
            {visibleRows.map((batch) => (
              <button
                type="button"
                className="outline"
                key={batch.id}
                onClick={() => onOpen(batch.id)}
              >
                {batch.name} · {batch.itemCount} 张 · {date(batch.createdAt)}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function VisualBatchResults({ id, onBack }: { id: string; onBack(): void }) {
  const { refresh } = useDashboard();
  const [batch, setBatch] = useState<VisualBatchView>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    setBatch(undefined);
    async function load() {
      try {
        const row = await api<VisualBatchView>('/visual-factory/batches/' + id);
        if (!live) return;
        setBatch(row);
        setError('');
        if (row.items.some((i) => ['QUEUED', 'PENDING', 'RUNNING'].includes(i.status)))
          timer = setTimeout(load, 2500);
        else void refresh();
      } catch (e) {
        if (live) setError(messageOf(e));
      }
    }
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, retry, refresh]);
  const done = batch?.items.filter((i) => i.status === 'SUCCEEDED').length ?? 0;
  const failed = batch?.items.filter((i) => i.status === 'FAILED').length ?? 0;
  const charged = creditsString(
    batch?.items.reduce((sum, i) => sum + parseCredits(i.charged), 0n) ?? 0n,
  );
  return (
    <section className="vf-page">
      <button type="button" className="text-link" onClick={onBack}>
        ← 返回创作记录
      </button>
      <h1>{batch?.template.name ?? '批量修图'} · 批量结果</h1>
      <p className="muted">每张原图独立处理。关闭或刷新页面后仍会继续，可从创作记录重新打开。</p>
      {error && (
        <>
          <ErrorNotice message={error} />
          <button className="outline" onClick={() => setRetry((v) => v + 1)}>
            重新查询
          </button>
        </>
      )}
      {batch && (
        <>
          <p role="status">
            共 {batch.items.length} 张 · 成功 {done} 张 · 失败 {failed} 张 · 已结算 {charged} 积分
          </p>
          <div className="vf-batch-grid">
            {batch.items.map((item) => (
              <article className="panel vf-batch-item" key={item.id}>
                {item.thumbnailUrl ? (
                  <img src={item.thumbnailUrl} alt={'第 ' + (item.position + 1) + ' 张修图结果'} />
                ) : (
                  <div className="vf-batch-placeholder">
                    {item.status === 'QUEUED' ? '排队中' : generationStatus[item.status]}
                  </div>
                )}
                <strong>
                  第 {item.position + 1} 张 ·{' '}
                  {item.status === 'QUEUED' ? '排队中' : generationStatus[item.status]}
                </strong>
                {item.error && <p className="muted">{item.error}，未调用模型，不收积分。</p>}
                {item.creationId && (
                  <a
                    className="text-link"
                    href={'/dashboard/visual-factory?creation=' + item.creationId}
                  >
                    查看结果、下载或重试 →
                  </a>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
