'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, messageOf } from '../../../../../../packages/client/src';
import { displayCredits } from '../../../../../../packages/contracts/src/credits';
import { VIDEO_DISABLED } from '../../../../../../packages/contracts/src/billing';
import {
  videoShotCount,
  videoToolIds,
  videoTools,
  type VideoToolId,
  type VideoToolView,
} from '../../../../../../packages/contracts/src/video-tools';
import { ErrorNotice } from '../../../ui';
import { useDashboard } from '../../shell';
import { BoardHeader, CoverFrame, FactoryHeader, WallCardBody } from '../parts';
import {
  openVisualFactoryBoard,
  parseVideoJobId,
  videoWorkspaceHref,
  visualFactoryPath,
} from '../paths';
import VideoStudio from './video-studio';

export default function VideoWorkspace({ query }: { query: Pick<URLSearchParams, 'get'> }) {
  const { summary, refresh } = useDashboard();
  const videoEnabled = summary?.subscription?.features?.videoEnabled !== false;
  const toolId: VideoToolId | undefined = videoToolIds.find((id) => id === query.get('tool'));
  const initialMaterialId = toolId === 'prompt' ? (query.get('material') ?? undefined) : undefined;
  const [settings, setSettings] = useState<VideoToolView[]>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    api<VideoToolView[]>('/visual-factory/video-tools').then(
      (data) => {
        if (current) setSettings(data);
      },
      (cause: unknown) => {
        if (current) setError(messageOf(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [reload]);

  const tool = toolId && videoTools[toolId];
  const go = (href: string) => window.history.pushState(null, '', href);
  return (
    <section className="vf-page video-page">
      <FactoryHeader
        history={false}
        onStart={() => go(videoWorkspaceHref())}
        onHistory={() => go(visualFactoryPath + '?history=1')}
      />
      {tool ? (
        <div className="vf-board-header">
          <div className="vf-board-toolbar">
            <Link className="outline button vf-board-back" href={videoWorkspaceHref()}>
              ← 返回视频工具
            </Link>
          </div>
          <h2>{tool.name}</h2>
          <p className="muted video-tool-description">{tool.description}</p>
        </div>
      ) : (
        <BoardHeader
          board="video"
          onBack={() => openVisualFactoryBoard('')}
          onSelectBoard={(board) => {
            if (board !== 'video') openVisualFactoryBoard(board);
          }}
        />
      )}
      {error && (
        <ErrorNotice
          message={error}
          retry={() => {
            setError('');
            setReload((value) => value + 1);
          }}
        />
      )}
      {toolId ? (
        <VideoStudio
          key={`${toolId}:${initialMaterialId ?? ''}`}
          id={toolId}
          settings={settings?.find((item) => item.id === toolId)}
          settingsFailed={Boolean(error)}
          videoEnabled={videoEnabled}
          initialMaterialId={initialMaterialId}
          taskId={parseVideoJobId(query.get('job'))}
          onRefreshSettings={() => {
            setReload((value) => value + 1);
            void refresh();
          }}
        />
      ) : (
        <div className="vf-scene-grid vf-action-grid video-tool-grid">
          {videoToolIds.map((id) => {
            const option = videoTools[id];
            const setup = settings?.find((item) => item.id === id);
            const supported = setup?.options;
            const duration = supported?.some((value) => value.duration === option.defaultDuration)
              ? option.defaultDuration
              : (supported?.[0]?.duration ?? option.defaultDuration);
            const price = setup?.prices[duration];
            const status = !videoEnabled
              ? VIDEO_DISABLED
              : supported?.length === 0
                ? '当前模型不支持'
                : price
                  ? `${displayCredits(price)} 积分 / 条`
                  : settings
                    ? '待定价'
                    : undefined;
            const references =
              id === 'prompt'
                ? '需参考图'
                : `需 ${id === 'room' ? 1 : videoShotCount(duration)} 张参考图`;
            return (
              <Link
                className="vf-scene-card video-tool-card"
                key={id}
                href={videoWorkspaceHref({ tool: id })}
              >
                <span className="vf-card-media">
                  <CoverFrame sources={[option.cover]} />
                </span>
                <WallCardBody
                  title={option.name}
                  description={option.description}
                  detail={`${supported?.length ? '' : '默认 '}${duration} 秒`}
                  badges={[references]}
                  price={status}
                />
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
