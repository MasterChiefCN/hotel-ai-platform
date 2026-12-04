import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Select, Space, Spin } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type { GlobalGenerationSettings } from '../../../../../packages/contracts/src/generation';
import type { GenerationLimits } from '../../../../../packages/contracts/src/generation-limits';
import { videoToolIds, videoTools } from '../../../../../packages/contracts/src/video-tools';
import { toast } from '../../shared/toast';
import { GenerationLimitFields } from './GenerationLimitFields';

export function GlobalModelSettingsTab() {
  const [settings, setSettings] = useState<GlobalGenerationSettings>();
  const [textModelId, setTextModelId] = useState<string | null>(null);
  const [imageModelId, setImageModelId] = useState<string | null>(null);
  const [videoModelId, setVideoModelId] = useState<string | null>(null);
  const [limits, setLimits] = useState<GenerationLimits>();
  const [loading, setLoading] = useState(true);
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
    void load();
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
  const selectedVideo = videoModels.find((model) => model.id === videoModelId);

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
          选择平台默认调度的文本、图片和视频模型。三张图生视频卡共用这里选定的视频模型。
        </p>
        <Form layout="vertical" component="div">
          <div className="form-grid global-model-grid">
            <Form.Item label="全平台文本模型" htmlFor="global-text-model">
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
            <Form.Item label="全平台图片模型" htmlFor="global-image-model">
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
            <Form.Item label="全平台视频模型" htmlFor="global-video-model">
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
          </div>
        </Form>
        {selectedVideo && (
          <ul aria-label="所选视频模型支持的档位" className="settings-note">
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
          <Alert type="warning" showIcon message="原视频模型当前不可用，请更换或清空后保存。" />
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
