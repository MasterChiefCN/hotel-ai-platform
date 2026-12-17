'use client';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { VisualBatchView } from '../../../../../packages/contracts/src/visual-factory';
import { generationStatus } from '../../../../../packages/contracts/src/generation';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import { ErrorNotice } from '../../ui';
import { useDashboard } from '../shell';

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
      <p className="muted">
        关闭或刷新页面后仍会继续处理。完成的图片可在「最近创作」和「创作记录」中逐张查看。
      </p>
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
