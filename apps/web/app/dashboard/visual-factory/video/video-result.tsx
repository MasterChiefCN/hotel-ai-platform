'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../../packages/client/src';
import { downloadMaterial } from '../../../../../../packages/client/src/download';
import { displayCredits } from '../../../../../../packages/contracts/src/credits';
import type { AssetDownloadView } from '../../../../../../packages/contracts/src/generation';
import { type VideoTaskView } from '../../../../../../packages/contracts/src/video-tools';
import DownloadImageButton from '../../../download-image-button';
import { date, ErrorNotice } from '../../../ui';
import { useDashboard } from '../../shell';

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
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const current = await api<VideoTaskView>(`/video-jobs/${encodeURIComponent(id)}`);
        if (!active) return;
        setTask(current);
        if (current.status === 'SUCCEEDED' && current.materialId) {
          const result = await api<AssetDownloadView>(`/materials/${current.materialId}/download`);
          if (active) {
            setUrl(result.url);
            void refresh();
          }
        } else if (!['FAILED', 'SUCCEEDED'].includes(current.status))
          timer = setTimeout(() => void load(), 5000);
      } catch (failure) {
        if (active) setError(messageOf(failure));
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
        {onBack && (
          <button className="text-link" type="button" onClick={onBack}>
            {backLabel}
          </button>
        )}
      </div>
      {error && (
        <ErrorNotice
          message={error}
          retry={() => {
            setError('');
            setUrl('');
            setRetry((value) => value + 1);
          }}
        />
      )}
      <div role="status">
        <strong>{task ? statuses[task.status] : '正在读取任务…'}</strong>
        {task && (
          <p className="muted video-note">
            {task.source === 'text' ? '文生视频 · ' : ''}
            {task.duration} 秒 · {task.ratio} · {date(task.createdAt)}
          </p>
        )}
        {task?.status === 'FAILED' && (
          <p className="video-note">
            本次未扣积分。
            {task.errorCode === 'VIDEO_SUBMISSION_UNCONFIRMED'
              ? '上游是否接单待核对。'
              : embedded
                ? '可以重新整理方案。'
                : '可以返回设置后重新生成。'}
          </p>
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
            onError={() => setError('视频暂时无法播放，请重新读取播放地址。')}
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
