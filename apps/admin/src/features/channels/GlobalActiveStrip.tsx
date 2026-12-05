import { Button } from 'antd';
import type {
  ChannelDetail,
  PlatformModelView,
} from '../../../../../packages/contracts/src/channels';
import type { GlobalGenerationSettings } from '../../../../../packages/contracts/src/generation';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { findPrimaryRoute, summarizeVideoCoverage } from './channel-helpers';

export function GlobalActiveStrip({
  settings,
  models,
  channels,
  onConfigureUpstream,
  onSwitchToGlobalTab,
}: {
  settings: GlobalGenerationSettings | undefined;
  models: PlatformModelView[];
  channels: ChannelDetail[];
  onConfigureUpstream(channelId: string, modelId: string): void;
  onSwitchToGlobalTab(): void;
}) {
  const slots = [
    {
      key: 'text',
      label: '全平台文本模型',
      modelId: settings?.textModelId ?? null,
      fallbackNote: '文案、助手规划与 OTA 分析共用',
    },
    {
      key: 'image',
      label: '全平台图片模型',
      modelId: settings?.imageModelId ?? null,
      fallbackNote: '创作模板与助手配图改图共用',
    },
    {
      key: 'video',
      label: '全平台视频模型',
      modelId: settings?.videoModelId ?? null,
      fallbackNote: '文生视频与三张图生视频卡共用',
    },
  ] as const;

  return (
    <section className="global-active-strip" aria-label="当前线上生效调度">
      {slots.map((slot) => {
        const platform = slot.modelId ? models.find((m) => m.id === slot.modelId) : undefined;
        const primary = findPrimaryRoute(platform, channels);
        const usable = Boolean(platform && platform.enabled && primary?.route.usable);

        let badges: { text: string; tone: 'success' | 'warning' | 'neutral' }[] = [];
        if (platform && primary) {
          if (slot.key === 'text') {
            const visionOk = primary.model.imageInput !== 'none';
            const rates = platform.creditRates?.kind === 'text' ? platform.creditRates : null;
            badges = [
              {
                text: rates
                  ? `入 ${rates.inputPerMillion} / 出 ${rates.outputPerMillion}`
                  : '未定价',
                tone: rates ? 'neutral' : 'warning',
              },
              {
                text: visionOk ? `看图 ≤${primary.model.maxReferenceImages} 张` : '未开看图',
                tone: visionOk ? 'success' : 'warning',
              },
            ];
          } else if (slot.key === 'image') {
            const rates =
              platform.creditRates?.kind === 'image-generation' &&
              platform.creditRates.schemaVersion === 2
                ? platform.creditRates
                : null;
            badges = [
              {
                text: rates ? `${rates.creditsPerImage} 积分/张` : '未设按张单价',
                tone: rates ? 'neutral' : 'warning',
              },
              {
                text: `${primary.model.imageSizes.length}/10 比例 · 参考 ≤${primary.model.maxReferenceImages} 张`,
                tone: primary.model.imageInput !== 'none' ? 'success' : 'warning',
              },
            ];
          } else {
            const cov = summarizeVideoCoverage(primary.model.videoProfiles ?? []);
            badges = [
              {
                text: `文生${cov.text.length ? '✓' : '·'}`,
                tone: cov.text.length ? 'success' : 'neutral',
              },
              {
                text: `全能${cov.prompt.length ? '✓' : '缺'}`,
                tone: cov.prompt.length ? 'success' : 'warning',
              },
              {
                text: `房型${cov.roomComplete ? '✓' : '缺'}`,
                tone: cov.roomComplete ? 'success' : 'warning',
              },
              {
                text: `亮点${cov.highlightsComplete ? '✓' : '缺'}`,
                tone: cov.highlightsComplete ? 'success' : 'warning',
              },
            ];
          }
        }

        return (
          <div key={slot.key} className="panel-surface global-active-card">
            <div className="global-active-card-head">
              <div className="global-active-card-title">
                <StatusBadge tone={usable ? 'success' : 'warning'}>{slot.label}</StatusBadge>
                <strong>{platform ? platform.name : '未配置'}</strong>
              </div>
              <div className="global-active-card-actions">
                {primary && (
                  <Button
                    size="small"
                    onClick={() => onConfigureUpstream(primary.channel.id, primary.model.id)}
                  >
                    配置上游
                  </Button>
                )}
                <Button size="small" onClick={onSwitchToGlobalTab}>
                  切换
                </Button>
              </div>
            </div>
            <div className="channel-url code-text">
              {primary
                ? `${primary.channel.name} → ${primary.model.upstreamId}`
                : slot.fallbackNote}
            </div>
            {badges.length > 0 && (
              <div className="global-active-badges">
                {badges.map((badge) => (
                  <StatusBadge key={badge.text} tone={badge.tone}>
                    {badge.text}
                  </StatusBadge>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
