import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Select, Space, Spin } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  ChannelDetail,
  PlatformModelView,
} from '../../../../../packages/contracts/src/channels';
import type { GlobalGenerationSettings } from '../../../../../packages/contracts/src/generation';
import type { GenerationLimits } from '../../../../../packages/contracts/src/generation-limits';
import { videoToolIds, videoTools } from '../../../../../packages/contracts/src/video-tools';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { toast } from '../../shared/toast';
import { GenerationLimitFields } from './GenerationLimitFields';
import { findPrimaryRoute } from './channel-helpers';

export function GlobalModelSettingsTab({
  channels = [],
  platformModels = [],
  globalSettings,
  onSaved,
}: {
  channels?: ChannelDetail[];
  platformModels?: PlatformModelView[];
  globalSettings?: GlobalGenerationSettings;
  onSaved?: (settings: GlobalGenerationSettings) => void;
}) {
  const [settings, setSettings] = useState<GlobalGenerationSettings | undefined>(globalSettings);
  const [textModelId, setTextModelId] = useState<string | null>(
    globalSettings?.textModelId ?? null,
  );
  const [imageModelId, setImageModelId] = useState<string | null>(
    globalSettings?.imageModelId ?? null,
  );
  const [videoModelId, setVideoModelId] = useState<string | null>(
    globalSettings?.videoModelId ?? null,
  );
  const [limits, setLimits] = useState<GenerationLimits | undefined>(globalSettings?.limits);
  const [loading, setLoading] = useState(!globalSettings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const data = await api<GlobalGenerationSettings>('/admin/generation-settings');
      setSettings(data);
      setTextModelId(data.textModelId);
      setImageModelId(data.imageModelId);
      setVideoModelId(data.videoModelId ?? null);
      setLimits(data.limits);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (globalSettings) {
      setSettings(globalSettings);
      setTextModelId(globalSettings.textModelId);
      setImageModelId(globalSettings.imageModelId);
      setVideoModelId(globalSettings.videoModelId ?? null);
      setLimits(globalSettings.limits);
      setLoading(false);
    }
  }, [globalSettings]);

  useEffect(() => {
    if (!globalSettings) {
      void load();
    }
  }, []);

  async function save() {
    if (!settings || !limits) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api<GlobalGenerationSettings>('/admin/generation-settings', 'PATCH', {
        revision: settings.revision,
        textModelId,
        imageModelId,
        videoModelId,
        limits,
      });
      setSettings(updated);
      setTextModelId(updated.textModelId);
      setImageModelId(updated.imageModelId);
      setVideoModelId(updated.videoModelId ?? null);
      setLimits(updated.limits);
      onSaved?.(updated);
      toast.success('模型与生成设置已保存，仅对新任务生效');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !settings) {
    return (
      <div className="module-loading">
        <Spin />
        <span>正在加载全平台模型配置…</span>
      </div>
    );
  }

  const textModels = (settings?.models ?? []).filter((m) => m.kind === 'text');
  const imageModels = (settings?.models ?? []).filter((m) => m.kind === 'image-generation');
  const videoModels = settings?.videoModels ?? [];

  const selectedText = textModels.find((m) => m.id === textModelId);
  const selectedImage = imageModels.find((m) => m.id === imageModelId);
  const selectedVideo = videoModels.find((model) => model.id === videoModelId);

  const textPlatform = textModelId ? platformModels.find((m) => m.id === textModelId) : undefined;
  const imagePlatform = imageModelId
    ? platformModels.find((m) => m.id === imageModelId)
    : undefined;
  const videoPlatform = videoModelId
    ? platformModels.find((m) => m.id === videoModelId)
    : undefined;

  const textPrimary = findPrimaryRoute(textPlatform, channels);
  const imagePrimary = findPrimaryRoute(imagePlatform, channels);
  const videoPrimary = findPrimaryRoute(videoPlatform, channels);

  return (
    <Space direction="vertical" size={16} className="module-stack">
      {error && <Alert type="error" showIcon message={error} />}

      <Card
        title="全平台默认执行模型"
        extra={
          <Button
            type="primary"
            loading={busy}
            disabled={busy || !settings}
            onClick={() => void save()}
          >
            保存设置
          </Button>
        }
      >
        <p className="settings-note" style={{ marginBottom: 14 }}>
          选择平台默认调度的文本、图片和视频模型，下方实时显示三模态调度就绪状态。三张图生视频卡共用这里选定的视频模型。
        </p>
        <Form layout="vertical" component="div">
          <div className="form-grid global-model-grid">
            <div className="global-slot-card">
              <Form.Item
                label="全平台文本模型"
                htmlFor="global-text-model"
                style={{ marginBottom: 10 }}
              >
                <Select
                  id="global-text-model"
                  allowClear
                  placeholder="未指定全平台文本模型"
                  value={textModelId ?? undefined}
                  disabled={busy}
                  options={textModels.map((m) => ({ value: m.id, label: m.name }))}
                  onChange={(v) => setTextModelId(v ?? null)}
                />
              </Form.Item>
              {selectedText ? (
                <div className="global-slot-checks">
                  {textPrimary && (
                    <span className="settings-note code-text">
                      {textPrimary.channel.name} → {textPrimary.model.upstreamId}
                    </span>
                  )}
                  <StatusBadge tone={selectedText.maxReferenceImages >= 1 ? 'success' : 'warning'}>
                    {selectedText.maxReferenceImages >= 1
                      ? `支持看图（≤${selectedText.maxReferenceImages} 张）`
                      : '未开启看图输入'}
                  </StatusBadge>
                  {selectedText.rates.kind === 'text' && (
                    <span className="settings-note">
                      入 {selectedText.rates.inputPerMillion} / 缓{' '}
                      {selectedText.rates.cachedInputPerMillion} / 出{' '}
                      {selectedText.rates.outputPerMillion}
                    </span>
                  )}
                </div>
              ) : (
                <span className="settings-note">未选择文本模型，对话、文案与助手将暂停服务</span>
              )}
            </div>

            <div className="global-slot-card">
              <Form.Item
                label="全平台图片模型"
                htmlFor="global-image-model"
                style={{ marginBottom: 10 }}
              >
                <Select
                  id="global-image-model"
                  allowClear
                  placeholder="未指定全平台图片模型"
                  value={imageModelId ?? undefined}
                  disabled={busy}
                  options={imageModels.map((m) => ({ value: m.id, label: m.name }))}
                  onChange={(v) => setImageModelId(v ?? null)}
                />
              </Form.Item>
              {selectedImage ? (
                <div className="global-slot-checks">
                  {imagePrimary && (
                    <span className="settings-note code-text">
                      {imagePrimary.channel.name} → {imagePrimary.model.upstreamId}
                    </span>
                  )}
                  <StatusBadge tone={selectedImage.maxReferenceImages >= 1 ? 'success' : 'warning'}>
                    参考图 ≤{selectedImage.maxReferenceImages} 张 ·{' '}
                    {selectedImage.imageSizes.length}
                    /10 比例
                  </StatusBadge>
                  {selectedImage.rates.kind === 'image-generation' && (
                    <span className="settings-note">
                      按张计费：{selectedImage.rates.creditsPerImage} 积分 / 张
                    </span>
                  )}
                </div>
              ) : (
                <span className="settings-note">未选择图片模型，创作模板生图将暂停服务</span>
              )}
            </div>

            <div className="global-slot-card">
              <Form.Item
                label="全平台视频模型"
                htmlFor="global-video-model"
                style={{ marginBottom: 10 }}
              >
                <Select
                  id="global-video-model"
                  allowClear
                  placeholder="未指定全平台视频模型"
                  value={videoModelId ?? undefined}
                  disabled={busy}
                  options={videoModels.map((model) => ({ value: model.id, label: model.name }))}
                  onChange={(value) => setVideoModelId(value ?? null)}
                />
              </Form.Item>
              {selectedVideo ? (
                <div className="global-slot-checks">
                  {videoPrimary && (
                    <span className="settings-note code-text">
                      {videoPrimary.channel.name} → {videoPrimary.model.upstreamId}
                    </span>
                  )}
                  <StatusBadge
                    tone={
                      selectedVideo.tools.room.length >= 2 &&
                      selectedVideo.tools.highlights.length >= 2
                        ? 'success'
                        : 'warning'
                    }
                  >
                    {selectedVideo.tools.room.length >= 2 &&
                    selectedVideo.tools.highlights.length >= 2
                      ? '三张图生视频卡均已覆盖'
                      : '部分视频卡档位未全覆盖'}
                  </StatusBadge>
                </div>
              ) : (
                <span className="settings-note">未选择视频模型，视频生成入口将暂停服务</span>
              )}
            </div>
          </div>
        </Form>

        {selectedVideo && (
          <ul
            aria-label="所选视频模型支持的档位"
            className="settings-note"
            style={{ marginTop: 14 }}
          >
            <li>
              文生视频 ·{' '}
              {selectedVideo.textOptions?.length
                ? selectedVideo.textOptions
                    .map(({ duration, ratio }) => `${duration} 秒 ${ratio}`)
                    .join('、')
                : '当前规格不可用'}
            </li>
            {videoToolIds.map((id) => {
              const options = selectedVideo.tools[id];
              return (
                <li key={id}>
                  {videoTools[id].name} ·{' '}
                  {options.length
                    ? options
                        .map(
                          ({ duration, ratio, maxImages }) =>
                            `${duration} 秒 ${ratio}（${id === 'prompt' && maxImages > 1 ? '≤ ' : ''}${maxImages} 张）`,
                        )
                        .join('、')
                    : '当前规格不可用'}
                </li>
              );
            })}
          </ul>
        )}
        {videoModelId && !selectedVideo && (
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            message="原视频模型当前不可用，请更换或清空后保存。"
          />
        )}
      </Card>

      {limits && (
        <Card title="上下文与内容长度限额">
          <p className="settings-note" style={{ marginBottom: 14 }}>
            关闭开关表示“无应用层限制”；开启后可设定精确阈值。修改保存后即时对新请求生效。
          </p>
          <GenerationLimitFields limits={limits} disabled={busy} onChange={setLimits} />
        </Card>
      )}
    </Space>
  );
}
