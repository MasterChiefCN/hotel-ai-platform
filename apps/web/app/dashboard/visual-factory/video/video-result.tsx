'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../../../../../../packages/client/src';
import { downloadMaterial } from '../../../../../../packages/client/src/download';
import { displayCredits } from '../../../../../../packages/contracts/src/credits';
import type { AssetDownloadView } from '../../../../../../packages/contracts/src/generation';
import { type VideoTaskView } from '../../../../../../packages/contracts/src/video-tools';
import DownloadImageButton from '../../../download-image-button';
import { date, ErrorNotice } from '../../../ui';
import { useDashboard } from '../../shell';
import { visualFactoryPath } from '../paths';
import { statusUnavailable, videoFailure } from './video-failures';

const statuses: Record<VideoTaskView['status'], string> = {
  PENDING: '排队中',
  RUNNING: '生成中',
  SAVING: '保存中',
  SUCCEEDED: '已完成',
  FAILED: '生成失败',
};

export function VideoResult({
  id,
  onBack,
  backLabel = '返回构图',
  embedded = false,
}: {
  id: string;
  onBack?(): void;
  backLabel?: string;
  embedded?: boolean;
}) {
  const { refresh } = useDashboard();
  const [task, setTask] = useState<VideoTaskView>();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<{ message: string; retryLabel?: string }>();
  const [retry, setRetry] = useState(0);
  const failure = task?.status === 'FAILED' ? videoFailure(task) : undefined;
  const unconfirmed = task?.errorCode === 'VIDEO_SUBMISSION_UNCONFIRMED';
  function refreshTask() {
    setError(undefined);
    setUrl('');
    setRetry((value) => value + 1);
  }
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      let current: VideoTaskView;
      try {
        current = await api<VideoTaskView>(
          `/video-jobs/${encodeURIComponent(id)}`,
          'GET',
          undefined,
          {
            timeoutMs: 15_000,
          },
        );
        if (current?.id !== id || !Object.hasOwn(statuses, current.status)) throw new Error();
      } catch (cause) {
        if (active)
          setError(
            cause instanceof ApiError && cause.status === 404
              ? { message: '视频任务不存在。' }
              : { message: statusUnavailable, retryLabel: '刷新任务状态' },
          );
        return;
      }
      if (!active) return;
      setTask(current);
      if (current.status === 'SUCCEEDED' && current.materialId) {
        try {
          const result = await api<AssetDownloadView>(`/materials/${current.materialId}/download`);
          if (active) {
            setUrl(result.url);
            void refresh();
          }
        } catch {
          if (active)
            setError({
              message: '暂时无法读取视频播放地址。',
              retryLabel: '重新读取播放地址',
            });
        }
      } else if (!['FAILED', 'SUCCEEDED'].includes(current.status)) {
        timer = setTimeout(() => void load(), 5000);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, refresh, retry]);

  return (
    <section
      className={embedded ? 'agent-video-result' : 'panel video-preview'}
      aria-label="视频结果"
    >
      <div className="video-preview-header">
        {embedded ? <h3>视频结果</h3> : <h2>视频结果</h2>}
        {unconfirmed && backLabel !== '返回创作记录' ? (
          <Link className="text-link" href={visualFactoryPath + '?history=1'}>
            查看创作记录
          </Link>
        ) : (
          onBack && (
            <button className="text-link" type="button" onClick={onBack}>
              {backLabel}
            </button>
          )
        )}
      </div>
      {error && <ErrorNotice {...error} retry={error.retryLabel ? refreshTask : undefined} />}
      {task?.checking && !error && (
        <ErrorNotice message={statusUnavailable} retry={refreshTask} retryLabel="刷新任务状态" />
      )}
      <div role="status">
        {(!error && !task?.checking) || task?.status === 'SUCCEEDED' ? (
          <strong>{failure?.title ?? (task ? statuses[task.status] : '正在读取任务…')}</strong>
        ) : null}
        {task && (
          <p className="muted video-note">
            {task.source === 'text' ? '文生视频 · ' : ''}
            {task.duration} 秒 · {task.ratio} · {date(task.createdAt)}
          </p>
        )}
        {failure && (
          <>
            <p className="video-note">{failure.message}</p>
            {failure.showTaskId && <p className="video-note">任务编号 {id}</p>}
            {task?.charged === '0.00' && <p className="video-note">本次未扣积分。</p>}
          </>
        )}
        {task?.status === 'SUCCEEDED' && (
          <p className="video-note">
            已扣 {displayCredits(task.charged)} 积分{!task.materialId && ' · 成片已不可用'}
          </p>
        )}
      </div>
      {url && task?.materialId && (
        <>
          <video
            className="video-player"
            controls
            playsInline
            preload="metadata"
            src={url}
            onError={() =>
              setError({
                message: '视频暂时无法播放，请重新读取播放地址。',
                retryLabel: '重新读取播放地址',
              })
            }
          />
          <div className="vf-result-actions">
            <DownloadImageButton
              className="outline button"
              label="下载 MP4"
              download={() => downloadMaterial(task.materialId!, '智宿AI视频', 'video')}
            />
            <Link className="text-link" href="/dashboard/materials">
              查看素材库
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
