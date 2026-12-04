import { useState } from 'react';
import {
  Alert,
  Button,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  ChannelDetail,
  ChannelView,
  ConnectionTestResult,
  PlatformModelKind,
  ModelProtocol,
  UpstreamModelView,
} from '../../../../../packages/contracts/src/channels';
import { defaultImageSizes } from '../../../../../packages/contracts/src/images';
import type { ImageInput } from '../../../../../packages/contracts/src/references';
import {
  isVideoProtocol,
  type VideoProfile,
} from '../../../../../packages/contracts/src/video-tools';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';
import { ImageSizeFields } from './ImageSizeFields';
import { ModelImportDialog } from './ModelImportDialog';
import { VideoProfileFields } from './VideoProfileFields';

interface ChannelFormState {
  name: string;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  enabled: boolean;
}

interface UpstreamModelFormState {
  upstreamId: string;
  protocol: ModelProtocol;
  imageInput: ImageInput;
  maxReferenceImages: number;
  imageSizes: string[];
  videoProfiles: VideoProfile[];
  enabled: boolean;
}

function capabilitiesFor(protocol: ModelProtocol): PlatformModelKind[] {
  if (protocol === 'chat_completions') return ['text'];
  if (protocol === 'images_generations') return ['image-generation'];
  if (isVideoProtocol(protocol)) return ['video-generation'];
  return [];
}

function protocolLabel(protocol: ModelProtocol): string {
  if (protocol === 'chat_completions') return '文本对话（chat_completions）';
  if (protocol === 'images_generations') return '图片生成（images_generations）';
  if (protocol === 'ark_video') return '视频生成 · 火山方舟';
  if (protocol === 'dashscope_video') return '视频生成 · 百炼万相 3';
  return '暂不配置';
}

export function ProviderWorkspace({
  channels,
  selectedChannelId,
  detail,
  loadingDetail,
  onSelectChannel,
  onDetailUpdated,
  onRefreshAll,
}: {
  channels: ChannelView[];
  selectedChannelId: string | null;
  detail: ChannelDetail | null;
  loadingDetail: boolean;
  onSelectChannel(id: string): void;
  onDetailUpdated(next: ChannelDetail): void;
  onRefreshAll(selectId?: string): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<ChannelDetail | null>(null);
  const [channelForm, setChannelForm] = useState<ChannelFormState>({
    name: '',
    baseUrl: '',
    apiKey: '',
    timeoutMs: 60000,
    enabled: false,
  });
  const [channelError, setChannelError] = useState('');

  const [importOpen, setImportOpen] = useState(false);
  const [testTarget, setTestTarget] = useState<UpstreamModelView | null>(null);
  const [testResult, setTestResult] = useState<{
    upstreamId: string;
    result: ConnectionTestResult;
  } | null>(null);
  const [testError, setTestError] = useState('');

  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<UpstreamModelView | null>(null);
  const [modelForm, setModelForm] = useState<UpstreamModelFormState>({
    upstreamId: '',
    protocol: 'chat_completions',
    imageInput: 'auto',
    maxReferenceImages: 9,
    imageSizes: [...defaultImageSizes],
    videoProfiles: [],
    enabled: false,
  });
  const [modelError, setModelError] = useState('');

  function openCreateChannel() {
    setEditingChannel(null);
    setChannelForm({ name: '', baseUrl: '', apiKey: '', timeoutMs: 60000, enabled: false });
    setChannelError('');
    setChannelModalOpen(true);
  }

  function openEditChannel(target: ChannelDetail) {
    setEditingChannel(target);
    setChannelForm({
      name: target.name,
      baseUrl: target.baseUrl,
      apiKey: '',
      timeoutMs: target.timeoutMs,
      enabled: target.enabled,
    });
    setChannelError('');
    setChannelModalOpen(true);
  }

  async function saveChannel() {
    setBusy(true);
    setChannelError('');
    try {
      if (editingChannel) {
        await api<ChannelView>(`/admin/channels/${editingChannel.id}`, 'PATCH', {
          configurationVersion: editingChannel.configurationVersion,
          name: channelForm.name.trim(),
          baseUrl: channelForm.baseUrl.trim(),
          ...(channelForm.apiKey.trim() ? { apiKey: channelForm.apiKey.trim() } : {}),
          timeoutMs: channelForm.timeoutMs,
          enabled: channelForm.enabled,
        });
        toast.success('渠道配置已保存，可点击拉取模型后选择添加。');
        setChannelModalOpen(false);
        await onRefreshAll(editingChannel.id);
      } else {
        const created = await api<ChannelView>('/admin/channels', 'POST', {
          name: channelForm.name.trim(),
          baseUrl: channelForm.baseUrl.trim(),
          apiKey: channelForm.apiKey.trim(),
          timeoutMs: channelForm.timeoutMs,
          enabled: channelForm.enabled,
        });
        toast.success('渠道配置已保存，可点击拉取模型后选择添加。');
        setChannelModalOpen(false);
        await onRefreshAll(created.id);
      }
    } catch (e) {
      setChannelError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function archiveChannel() {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/admin/channels/${detail.id}`, 'DELETE', {
        configurationVersion: detail.configurationVersion,
      });
      toast.success(`已归档渠道「${detail.name}」`);
      await onRefreshAll();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function syncModels() {
    if (!detail) return;
    setBusy(true);
    setTestResult(null);
    try {
      const next = await api<ChannelDetail>(`/admin/channels/${detail.id}/sync`, 'POST', {
        configurationVersion: detail.configurationVersion,
      });
      onDetailUpdated(next);
      toast.success(
        `拉取完成：共 ${next.syncPreview?.models.length ?? 0} 个模型，新增候选 ${next.syncPreview?.added.length ?? 0} 个`,
      );
      setImportOpen(true);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function applyAvailability() {
    if (!detail) return;
    setBusy(true);
    try {
      const next = await api<ChannelDetail>(
        `/admin/channels/${detail.id}/sync/availability`,
        'POST',
        { configurationVersion: detail.configurationVersion },
      );
      onDetailUpdated(next);
      toast.success('已同步上下游模型可用性差异');
      await onRefreshAll(detail.id);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  function openAddModel() {
    setEditingModel(null);
    setModelForm({
      upstreamId: '',
      protocol: 'chat_completions',
      imageInput: 'auto',
      maxReferenceImages: 9,
      imageSizes: [...defaultImageSizes],
      videoProfiles: [],
      enabled: false,
    });
    setModelError('');
    setModelModalOpen(true);
  }

  function openEditModel(model: UpstreamModelView) {
    setEditingModel(model);
    setModelForm({
      upstreamId: model.upstreamId,
      protocol: model.protocol,
      imageInput: model.imageInput,
      maxReferenceImages: model.maxReferenceImages || 9,
      imageSizes: model.imageSizes?.length ? [...model.imageSizes] : [...defaultImageSizes],
      videoProfiles: model.videoProfiles ?? [],
      enabled: model.enabled,
    });
    setModelError('');
    setModelModalOpen(true);
  }

  async function saveUpstreamModel() {
    if (!detail) return;
    setBusy(true);
    setModelError('');
    try {
      const capabilities = capabilitiesFor(modelForm.protocol);
      const imageInput: ImageInput =
        modelForm.protocol === 'unconfigured' || isVideoProtocol(modelForm.protocol)
          ? 'none'
          : modelForm.protocol === 'chat_completions' && modelForm.imageInput === 'multipart'
            ? 'auto'
            : modelForm.imageInput;
      const body = {
        configurationVersion: detail.configurationVersion,
        model: {
          upstreamId: modelForm.upstreamId.trim(),
          protocol: modelForm.protocol,
          capabilities,
          imageInput,
          maxReferenceImages: modelForm.maxReferenceImages,
          imageSizes: modelForm.imageSizes,
          defaultImageSize: 'auto' as const,
          ...(isVideoProtocol(modelForm.protocol)
            ? { videoProfiles: modelForm.videoProfiles }
            : {}),
          enabled: modelForm.protocol === 'unconfigured' ? false : modelForm.enabled,
        },
      };
      if (editingModel) {
        await api(`/admin/channels/${detail.id}/models/${editingModel.id}`, 'PATCH', body);
        toast.success('模型能力与状态已保存。');
      } else {
        await api(`/admin/channels/${detail.id}/models`, 'POST', body);
        toast.success('模型能力与状态已保存。');
      }
      setModelModalOpen(false);
      await onRefreshAll(detail.id);
    } catch (e) {
      setModelError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function runTest(model: UpstreamModelView) {
    if (!detail || busy) return;
    setTestTarget(model);
    setTestResult(null);
    setTestError('');
    setBusy(true);
    try {
      const result = await api<ConnectionTestResult>(`/admin/channels/${detail.id}/test`, 'POST', {
        providerModelId: model.id,
      });
      setTestResult({ upstreamId: model.upstreamId, result });
    } catch (e) {
      setTestError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const activeChannels = channels.filter((c) => !c.archivedAt);

  return (
    <div className="channel-layout">
      <section className="panel-surface channel-list" aria-label="渠道列表">
        <div className="section-heading">
          <div>
            <h2>渠道列表</h2>
            <p className="channel-count">{activeChannels.length} 个未归档渠道</p>
          </div>
          <Button
            type="primary"
            size="small"
            icon={<Icon name="plus" size={14} />}
            onClick={openCreateChannel}
          >
            新增渠道
          </Button>
        </div>

        <div className="channel-options">
          {activeChannels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className="channel-option"
              aria-pressed={selectedChannelId === ch.id}
              disabled={busy}
              onClick={() => onSelectChannel(ch.id)}
            >
              <div className="channel-option-title">
                <strong>{ch.name}</strong>
                <StatusBadge tone={ch.enabled ? 'success' : 'neutral'}>
                  {ch.enabled ? '启用' : '停用'}
                </StatusBadge>
              </div>
              <span className="channel-url">{ch.baseUrl}</span>
              <span className="channel-meta">
                {ch.modelCount} 个模型 · 版本 V{ch.configurationVersion}
              </span>
            </button>
          ))}
          {activeChannels.length === 0 && (
            <p className="settings-note">暂无渠道，请先点击「新增渠道」。</p>
          )}
        </div>
      </section>

      <section className="channel-detail" aria-label="渠道与上游模型详情">
        {!detail ? (
          <div className="panel-surface empty-state">
            <Empty
              description={loadingDetail ? '正在加载渠道详情…' : '请在左侧选择或新建一个模型渠道'}
            />
          </div>
        ) : (
          <Space direction="vertical" size={14} className="module-stack">
            <div className="panel-surface">
              <div className="section-heading" style={{ marginBottom: 8 }}>
                <div>
                  <h2>{detail.name}</h2>
                  <p className="channel-url">
                    {detail.baseUrl} · 超时 {detail.timeoutMs} ms ·{' '}
                    {detail.lastSyncedAt
                      ? `上次同步 ${formatBeijingTime(detail.lastSyncedAt)}`
                      : '尚未同步模型'}
                  </p>
                </div>
                <Space wrap size={8}>
                  <Button disabled={busy} onClick={() => openEditChannel(detail)}>
                    编辑渠道
                  </Button>
                  <Button
                    disabled={busy}
                    loading={busy}
                    icon={<Icon name="refresh" size={14} />}
                    onClick={() => void syncModels()}
                  >
                    拉取模型
                  </Button>
                  {detail.syncPreview && (
                    <Button disabled={busy} onClick={() => setImportOpen(true)}>
                      查看已拉取列表
                    </Button>
                  )}
                  <Button disabled={busy} onClick={openAddModel}>
                    手动添加模型
                  </Button>
                  <Button danger disabled={busy} onClick={() => void archiveChannel()}>
                    归档渠道
                  </Button>
                </Space>
              </div>

              {detail.syncPreview &&
                (detail.syncPreview.missing.length > 0 ||
                  detail.syncPreview.restored.length > 0) && (
                  <Alert
                    style={{ marginTop: 12 }}
                    type="warning"
                    showIcon
                    message={`发现上游可用性变化：${detail.syncPreview.missing.length} 个模型不再位于上游列表，${detail.syncPreview.restored.length} 个模型已恢复可用`}
                    action={
                      <Button size="small" disabled={busy} onClick={() => void applyAvailability()}>
                        应用可用性变更
                      </Button>
                    }
                  />
                )}
            </div>

            <div className="panel-surface list-panel">
              <Table<UpstreamModelView>
                rowKey="id"
                dataSource={detail.models}
                pagination={false}
                locale={{ emptyText: '当前渠道尚无模型，请点击上方「拉取模型」或「手动添加模型」' }}
                columns={[
                  {
                    title: '上游模型 ID',
                    dataIndex: 'upstreamId',
                    key: 'upstreamId',
                    render: (v: string, row) => (
                      <div>
                        <span className="code-text">{v}</span>
                        <div className="settings-note">
                          来源：{row.source === 'sync' ? '上游同步' : '手动添加'}
                        </div>
                      </div>
                    ),
                  },
                  {
                    title: '协议与能力',
                    key: 'protocol',
                    render: (_, row) => (
                      <div>
                        <div>{protocolLabel(row.protocol)}</div>
                        <span className="settings-note">
                          图片输入：{row.imageInput}
                          {row.imageInput !== 'none' ? ` · 最多 ${row.maxReferenceImages} 张` : ''}
                        </span>
                      </div>
                    ),
                  },
                  {
                    title: '状态',
                    key: 'status',
                    width: 150,
                    render: (_, row) => (
                      <Space size={6} wrap>
                        <StatusBadge tone={row.available ? 'success' : 'error'}>
                          {row.available ? '上游可用' : '上游缺失'}
                        </StatusBadge>
                        <StatusBadge tone={row.enabled ? 'success' : 'neutral'}>
                          {row.enabled ? '已启用' : '未启用'}
                        </StatusBadge>
                      </Space>
                    ),
                  },
                  {
                    title: '操作',
                    key: 'actions',
                    width: 210,
                    render: (_, row) => (
                      <Space size={8}>
                        <Button size="small" disabled={busy} onClick={() => openEditModel(row)}>
                          配置 {row.upstreamId}
                        </Button>
                        <Button
                          size="small"
                          disabled={
                            busy ||
                            !row.available ||
                            row.protocol === 'unconfigured' ||
                            isVideoProtocol(row.protocol)
                          }
                          onClick={() => void runTest(row)}
                        >
                          测试连接
                        </Button>
                      </Space>
                    ),
                  },
                ]}
              />
            </div>
          </Space>
        )}
      </section>

      <Modal
        title={editingChannel ? `编辑渠道 · ${editingChannel.name}` : '新增渠道'}
        open={channelModalOpen}
        onCancel={() => {
          if (!busy) setChannelModalOpen(false);
        }}
        onOk={() => void saveChannel()}
        okText="保存渠道"
        confirmLoading={busy}
        destroyOnHidden
      >
        {channelError && <Alert type="error" showIcon message={channelError} />}
        <Form layout="vertical" component="div" style={{ marginTop: 12 }}>
          <Form.Item label="渠道名称" required>
            <Input
              aria-label="渠道名称"
              placeholder="如 OpenAI 主渠道 / 中转主线路"
              value={channelForm.name}
              disabled={busy}
              onChange={(e) => setChannelForm((prev) => ({ ...prev, name: e.target.value }))}
            />
          </Form.Item>
          <Form.Item label="渠道 API 地址" required>
            <Input
              aria-label="渠道 API 地址"
              placeholder="https://api.openai.com"
              value={channelForm.baseUrl}
              disabled={busy}
              onChange={(e) => setChannelForm((prev) => ({ ...prev, baseUrl: e.target.value }))}
            />
          </Form.Item>
          <Form.Item
            label="API 密钥"
            required={!editingChannel}
            extra={
              editingChannel ? '留空表示保留当前加密存储的密钥不变' : '提交后将在服务端加密存储'
            }
          >
            <Input.Password
              aria-label="API 密钥"
              placeholder={editingChannel ? '留空保持不变' : 'sk-...'}
              value={channelForm.apiKey}
              disabled={busy}
              onChange={(e) => setChannelForm((prev) => ({ ...prev, apiKey: e.target.value }))}
            />
          </Form.Item>
          <Form.Item label="请求超时（毫秒）">
            <InputNumber
              aria-label="请求超时（毫秒）"
              min={1000}
              max={180000}
              precision={0}
              style={{ width: '100%' }}
              value={channelForm.timeoutMs}
              disabled={busy}
              onChange={(v) =>
                setChannelForm((prev) => ({
                  ...prev,
                  timeoutMs: typeof v === 'number' ? v : 60000,
                }))
              }
            />
          </Form.Item>
          <Form.Item label="启用渠道" style={{ marginBottom: 0 }}>
            <Switch
              aria-label="启用渠道"
              checked={channelForm.enabled}
              disabled={busy}
              onChange={(enabled) => setChannelForm((prev) => ({ ...prev, enabled }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="上游模型配置"
        open={modelModalOpen}
        width={680}
        onCancel={() => {
          if (!busy) setModelModalOpen(false);
        }}
        onOk={() => void saveUpstreamModel()}
        okText="保存模型配置"
        confirmLoading={busy}
        destroyOnHidden
      >
        {modelError && <Alert type="error" showIcon message={modelError} />}
        <Form layout="vertical" component="div" style={{ marginTop: 12 }}>
          <Form.Item label="上游模型标识" required>
            <Input
              aria-label="上游模型标识"
              placeholder="如 gpt-4o 或 gpt-image-1"
              value={modelForm.upstreamId}
              disabled={busy || Boolean(editingModel)}
              onChange={(e) => setModelForm((prev) => ({ ...prev, upstreamId: e.target.value }))}
            />
          </Form.Item>
          <Form.Item label="模型协议与能力" htmlFor="provider-model-protocol" required>
            <Select
              id="provider-model-protocol"
              value={modelForm.protocol}
              disabled={busy}
              options={[
                { value: 'unconfigured', label: '暂不配置' },
                { value: 'chat_completions', label: 'Chat Completions · 文本' },
                {
                  value: 'images_generations',
                  label: 'Images Generations · 图片生成',
                },
                { value: 'ark_video', label: '火山方舟 · 视频生成' },
                { value: 'dashscope_video', label: '百炼万相 3 · 视频生成' },
              ]}
              onChange={(protocol: ModelProtocol) =>
                setModelForm((prev) => ({
                  ...prev,
                  protocol,
                  enabled: protocol === 'unconfigured' ? false : prev.enabled,
                  imageInput:
                    protocol === 'unconfigured' || isVideoProtocol(protocol)
                      ? 'none'
                      : protocol === 'chat_completions' && prev.imageInput === 'multipart'
                        ? 'auto'
                        : prev.imageInput === 'none'
                          ? 'auto'
                          : prev.imageInput,
                }))
              }
            />
          </Form.Item>
          {modelForm.protocol !== 'unconfigured' && !isVideoProtocol(modelForm.protocol) && (
            <div className="form-grid">
              <Form.Item label="参考图传输方式" htmlFor="provider-model-image-input">
                <Select
                  id="provider-model-image-input"
                  value={modelForm.imageInput}
                  disabled={busy}
                  options={[
                    { value: 'none', label: '不开启图片输入' },
                    { value: 'auto', label: '自动：CDN URL / Base64（JSON）' },
                    { value: 'base64', label: 'Base64（JSON）' },
                    ...(modelForm.protocol === 'images_generations'
                      ? [{ value: 'multipart', label: '文件表单（仅图片编辑）' }]
                      : []),
                  ]}
                  onChange={(imageInput: ImageInput) =>
                    setModelForm((prev) => ({ ...prev, imageInput }))
                  }
                />
              </Form.Item>
              {modelForm.imageInput !== 'none' && (
                <Form.Item label="最多参考图数量">
                  <InputNumber
                    aria-label="最多参考图数量"
                    min={1}
                    max={30}
                    precision={0}
                    style={{ width: '100%' }}
                    value={modelForm.maxReferenceImages}
                    disabled={busy}
                    onChange={(v) =>
                      setModelForm((prev) => ({
                        ...prev,
                        maxReferenceImages: typeof v === 'number' ? v : 9,
                      }))
                    }
                  />
                </Form.Item>
              )}
            </div>
          )}
          {modelForm.protocol === 'images_generations' && (
            <Form.Item label="允许的输出比例（1K）">
              <ImageSizeFields
                sizes={modelForm.imageSizes}
                disabled={busy}
                onChange={(imageSizes) => setModelForm((prev) => ({ ...prev, imageSizes }))}
              />
            </Form.Item>
          )}
          {isVideoProtocol(modelForm.protocol) && (
            <Form.Item label="视频规格" required>
              <VideoProfileFields
                profiles={modelForm.videoProfiles}
                disabled={busy}
                onChange={(videoProfiles) =>
                  setModelForm((previous) => ({ ...previous, videoProfiles }))
                }
              />
            </Form.Item>
          )}
          <Form.Item label="启用上游模型" style={{ marginBottom: 0 }}>
            <Switch
              aria-label="启用上游模型"
              checked={modelForm.protocol !== 'unconfigured' && modelForm.enabled}
              disabled={
                busy ||
                modelForm.protocol === 'unconfigured' ||
                Boolean(editingModel && !editingModel.available)
              }
              onChange={(enabled) => setModelForm((prev) => ({ ...prev, enabled }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      {detail?.syncPreview && (
        <ModelImportDialog
          channelId={detail.id}
          configurationVersion={detail.configurationVersion}
          existingUpstreamIds={detail.models.map((m) => m.upstreamId)}
          preview={detail.syncPreview}
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onUpdated={onDetailUpdated}
        />
      )}

      <Modal
        title={`连接测试 · ${testTarget?.upstreamId ?? ''}`}
        open={Boolean(testTarget)}
        footer={null}
        closable={!busy}
        maskClosable={!busy}
        keyboard={!busy}
        onCancel={() => {
          if (!busy) setTestTarget(null);
        }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%', marginTop: 8 }}>
          <Alert
            type="warning"
            showIcon
            message="测试会调用真实上游，可能产生费用"
            description="文本使用流式响应，沿用模型默认思考设置及输出上限，思考可能需要较长时间；图片请求 1 张 1024×1024、low 质量。费用由渠道账户承担；此处只校验响应，不保存生成素材，不会自动重试。"
          />
          {testResult && (
            <Alert
              type={testResult.result.success ? 'success' : 'error'}
              showIcon
              message={`${testResult.result.message}（${testResult.result.elapsedMs} ms）`}
            />
          )}
          {testError && <Alert type="error" showIcon message={testError} />}
          <Button
            type="primary"
            loading={busy}
            disabled={busy || !testTarget}
            onClick={() => testTarget && void runTest(testTarget)}
          >
            重新测试
          </Button>
        </Space>
      </Modal>
    </div>
  );
}
