import { useCallback, useEffect, useMemo, useState } from 'react';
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
  CreditRates,
  ModelProtocol,
  PlatformModelKind,
  PlatformModelView,
  UpstreamModelView,
} from '../../../../../packages/contracts/src/channels';
import type { GlobalGenerationSettings } from '../../../../../packages/contracts/src/generation';
import { defaultImageSizes } from '../../../../../packages/contracts/src/images';
import type { ImageInput } from '../../../../../packages/contracts/src/references';
import {
  isVideoProtocol,
  type VideoProfile,
} from '../../../../../packages/contracts/src/video-tools';
import { FilterBar } from '../../design-system/components/FilterBar';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';
import { ImageSizeFields } from './ImageSizeFields';
import { ModelImportDialog } from './ModelImportDialog';
import { VideoProfileFields } from './VideoProfileFields';
import {
  estimateTextCredits,
  findBoundPlatforms,
  protocolKind,
  suggestPlatformName,
  suggestPlatformSlug,
  summarizeVideoCoverage,
  type UpstreamFilterKind,
} from './channel-helpers';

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

interface QuickPublishState {
  enabled: boolean;
  name: string;
  slug: string;
  creditsPerImage: string;
  inputPerMillion: string;
  cachedInputPerMillion: string;
  outputPerMillion: string;
  setGlobal: boolean;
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

function protocolTone(protocol: ModelProtocol): 'success' | 'warning' | 'neutral' {
  if (protocol === 'unconfigured') return 'warning';
  return 'neutral';
}

export function ProviderWorkspace({
  channels,
  allDetails,
  platformModels,
  selectedChannelId,
  detail,
  loadingDetail,
  pendingOpenModelId,
  onClearPendingOpenModel,
  onSelectChannel,
  onDetailUpdated,
  onRefreshAll,
}: {
  channels: ChannelView[];
  allDetails: ChannelDetail[];
  platformModels: PlatformModelView[];
  selectedChannelId: string | null;
  detail: ChannelDetail | null;
  loadingDetail: boolean;
  pendingOpenModelId?: string | null;
  onClearPendingOpenModel?: () => void;
  onSelectChannel(id: string): void;
  onDetailUpdated(next: ChannelDetail): void;
  onRefreshAll(selectId?: string): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [channelSearch, setChannelSearch] = useState('');
  const [upstreamFilter, setUpstreamFilter] = useState<UpstreamFilterKind>('ALL');
  const [upstreamSearch, setUpstreamSearch] = useState('');
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>([]);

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

  const [modelDrawerOpen, setModelDrawerOpen] = useState(false);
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
  const [quickPublish, setQuickPublish] = useState<QuickPublishState>({
    enabled: false,
    name: '',
    slug: '',
    creditsPerImage: '12.00',
    inputPerMillion: '10.00',
    cachedInputPerMillion: '2.50',
    outputPerMillion: '30.00',
    setGlobal: false,
  });
  const [modelError, setModelError] = useState('');

  const activeChannels = useMemo(() => channels.filter((c) => !c.archivedAt), [channels]);

  const filteredChannels = useMemo(() => {
    const term = channelSearch.trim().toLowerCase();
    if (!term) return activeChannels;
    return activeChannels.filter((ch) => `${ch.name} ${ch.baseUrl}`.toLowerCase().includes(term));
  }, [activeChannels, channelSearch]);

  const channelSummaryMap = useMemo(() => {
    const map = new Map<
      string,
      { text: number; image: number; video: number; unconfigured: number; hasDiff: boolean }
    >();
    for (const item of allDetails) {
      map.set(item.id, {
        text: item.models.filter((m) => m.protocol === 'chat_completions').length,
        image: item.models.filter((m) => m.protocol === 'images_generations').length,
        video: item.models.filter((m) => isVideoProtocol(m.protocol)).length,
        unconfigured: item.models.filter((m) => m.protocol === 'unconfigured').length,
        hasDiff: Boolean(
          item.syncPreview &&
          (item.syncPreview.added.length > 0 ||
            item.syncPreview.missing.length > 0 ||
            item.syncPreview.restored.length > 0),
        ),
      });
    }
    return map;
  }, [allDetails]);

  const detailModels = detail?.models ?? [];
  const filteredModels = useMemo(() => {
    const term = upstreamSearch.trim().toLowerCase();
    return detailModels.filter((m) => {
      if (upstreamFilter !== 'ALL' && protocolKind(m.protocol) !== upstreamFilter) return false;
      if (term && !m.upstreamId.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [detailModels, upstreamFilter, upstreamSearch]);

  const upstreamCounts = useMemo(
    () => ({
      ALL: detailModels.length,
      text: detailModels.filter((m) => m.protocol === 'chat_completions').length,
      'image-generation': detailModels.filter((m) => m.protocol === 'images_generations').length,
      'video-generation': detailModels.filter((m) => isVideoProtocol(m.protocol)).length,
      unconfigured: detailModels.filter((m) => m.protocol === 'unconfigured').length,
    }),
    [detailModels],
  );

  const openEditModel = useCallback(
    (model: UpstreamModelView, enableQuickPublish = false) => {
      setEditingModel(model);
      setModelForm({
        upstreamId: model.upstreamId,
        protocol: model.protocol,
        imageInput: model.imageInput,
        maxReferenceImages: model.maxReferenceImages || 9,
        imageSizes: model.imageSizes?.length ? [...model.imageSizes] : [...defaultImageSizes],
        videoProfiles: model.videoProfiles ?? [],
        enabled:
          enableQuickPublish && model.available && Boolean(detail?.enabled) ? true : model.enabled,
      });
      setQuickPublish({
        enabled: enableQuickPublish,
        name: suggestPlatformName(model.upstreamId),
        slug: suggestPlatformSlug(model.upstreamId),
        creditsPerImage: '12.00',
        inputPerMillion: '10.00',
        cachedInputPerMillion: '2.50',
        outputPerMillion: '30.00',
        setGlobal: false,
      });
      setModelError('');
      setModelDrawerOpen(true);
    },
    [detail?.enabled],
  );

  useEffect(() => {
    if (!pendingOpenModelId || !detail) return;
    const target = detail.models.find((m) => m.id === pendingOpenModelId);
    if (!target) return;
    onClearPendingOpenModel?.();
    openEditModel(target, false);
  }, [pendingOpenModelId, detail, onClearPendingOpenModel, openEditModel]);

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
      setSelectedModelIds([]);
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
    setQuickPublish({
      enabled: false,
      name: '',
      slug: '',
      creditsPerImage: '12.00',
      inputPerMillion: '10.00',
      cachedInputPerMillion: '2.50',
      outputPerMillion: '30.00',
      setGlobal: false,
    });
    setModelError('');
    setModelDrawerOpen(true);
  }

  function buildSaveBody(form: UpstreamModelFormState) {
    const capabilities = capabilitiesFor(form.protocol);
    const imageInput: ImageInput =
      form.protocol === 'unconfigured' || isVideoProtocol(form.protocol)
        ? 'none'
        : form.protocol === 'chat_completions' && form.imageInput === 'multipart'
          ? 'auto'
          : form.imageInput;
    return {
      upstreamId: form.upstreamId.trim(),
      protocol: form.protocol,
      capabilities,
      imageInput,
      maxReferenceImages: form.maxReferenceImages,
      imageSizes: form.imageSizes,
      defaultImageSize: 'auto' as const,
      ...(isVideoProtocol(form.protocol) ? { videoProfiles: form.videoProfiles } : {}),
      enabled: form.protocol === 'unconfigured' ? false : form.enabled,
    };
  }

  async function saveUpstreamModel() {
    if (!detail) return;
    setBusy(true);
    setModelError('');
    try {
      const modelPayload = buildSaveBody(modelForm);
      const body = {
        configurationVersion: detail.configurationVersion,
        model: modelPayload,
      };
      const saved = editingModel
        ? await api<UpstreamModelView>(
            `/admin/channels/${detail.id}/models/${editingModel.id}`,
            'PATCH',
            body,
          )
        : await api<UpstreamModelView>(`/admin/channels/${detail.id}/models`, 'POST', body);

      // Update editingModel immediately so if quick-publish fails on slug/price, retry uses PATCH.
      setEditingModel(saved);

      const boundCount = findBoundPlatforms(saved.id, platformModels).length;
      const shouldPublish =
        quickPublish.enabled && modelForm.protocol !== 'unconfigured' && boundCount === 0;

      if (!shouldPublish) {
        toast.success('模型能力与状态已保存。');
        setModelDrawerOpen(false);
        await onRefreshAll(detail.id);
        return;
      }

      const kind = protocolKind(modelForm.protocol);
      if (kind === 'unconfigured') {
        toast.success('模型能力与状态已保存。');
        setModelDrawerOpen(false);
        await onRefreshAll(detail.id);
        return;
      }

      try {
        const createdPlatform = await api<{ id: string }>('/admin/models', 'POST', {
          slug: quickPublish.slug.trim(),
          name: quickPublish.name.trim(),
          kind,
        });
        const canEnableRoute = detail.enabled && saved.available && saved.enabled;
        await api(`/admin/models/${createdPlatform.id}/routes`, 'POST', {
          providerModelId: saved.id,
          priority: 100,
          enabled: canEnableRoute,
        });

        if (kind !== 'video-generation') {
          const creditRates: CreditRates =
            kind === 'image-generation'
              ? {
                  schemaVersion: 2,
                  kind: 'image-generation',
                  creditsPerImage: quickPublish.creditsPerImage.trim(),
                }
              : {
                  schemaVersion: 1,
                  kind: 'text',
                  inputPerMillion: quickPublish.inputPerMillion.trim(),
                  cachedInputPerMillion: quickPublish.cachedInputPerMillion.trim(),
                  outputPerMillion: quickPublish.outputPerMillion.trim(),
                };
          await api(`/admin/models/${createdPlatform.id}/price`, 'PATCH', { creditRates });
        }

        if (canEnableRoute) {
          await api(`/admin/models/${createdPlatform.id}`, 'PATCH', { enabled: true });
        }

        if (quickPublish.setGlobal && canEnableRoute) {
          const currentGlobal = await api<GlobalGenerationSettings>('/admin/generation-settings');
          await api('/admin/generation-settings', 'PATCH', {
            revision: currentGlobal.revision,
            textModelId: kind === 'text' ? createdPlatform.id : currentGlobal.textModelId,
            imageModelId:
              kind === 'image-generation' ? createdPlatform.id : currentGlobal.imageModelId,
            videoModelId:
              kind === 'video-generation'
                ? createdPlatform.id
                : (currentGlobal.videoModelId ?? null),
            limits: currentGlobal.limits,
          });
        }

        toast.success(
          canEnableRoute
            ? `已保存并发布平台模型「${quickPublish.name.trim()}」${quickPublish.setGlobal ? '且设为全平台默认' : ''}`
            : `已保存并创建平台模型「${quickPublish.name.trim()}」（当前渠道或上游未启用，路由暂未激活）`,
        );
        setModelDrawerOpen(false);
        await onRefreshAll(detail.id);
      } catch (publishErr) {
        await onRefreshAll(detail.id);
        setModelError(
          `上游模型已保存，但一键发布未完成：${messageOf(publishErr)}（可关闭后在「平台模型与价格」继续调整）`,
        );
      }
    } catch (e) {
      setModelError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleUpstreamEnabledInline(row: UpstreamModelView, nextEnabled: boolean) {
    if (!detail || busy || row.protocol === 'unconfigured') return;
    setBusy(true);
    try {
      await api(`/admin/channels/${detail.id}/models/${row.id}`, 'PATCH', {
        configurationVersion: detail.configurationVersion,
        model: buildSaveBody({
          upstreamId: row.upstreamId,
          protocol: row.protocol,
          imageInput: row.imageInput,
          maxReferenceImages: row.maxReferenceImages || 9,
          imageSizes: row.imageSizes?.length ? row.imageSizes : [...defaultImageSizes],
          videoProfiles: row.videoProfiles ?? [],
          enabled: nextEnabled,
        }),
      });
      toast.success(`${row.upstreamId} 已${nextEnabled ? '启用' : '停用'}`);
      await onRefreshAll(detail.id);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function runBatchConfig(action: 'text' | 'image' | 'disable') {
    if (!detail || selectedModelIds.length === 0 || busy) return;
    setBusy(true);
    let version = detail.configurationVersion;
    let updatedCount = 0;
    let skippedBound = 0;
    let skippedUnconfigured = 0;

    try {
      for (const id of selectedModelIds) {
        const row = detail.models.find((m) => m.id === id);
        if (!row) continue;
        const boundCount = findBoundPlatforms(row.id, platformModels).length;

        let nextForm: UpstreamModelFormState;
        if (action === 'disable') {
          if (row.protocol === 'unconfigured') {
            skippedUnconfigured++;
            continue;
          }
          nextForm = {
            upstreamId: row.upstreamId,
            protocol: row.protocol,
            imageInput: row.imageInput,
            maxReferenceImages: row.maxReferenceImages || 9,
            imageSizes: row.imageSizes?.length ? row.imageSizes : [...defaultImageSizes],
            videoProfiles: row.videoProfiles ?? [],
            enabled: false,
          };
        } else if (action === 'text') {
          if (boundCount > 0 && row.protocol !== 'chat_completions') {
            skippedBound++;
            continue;
          }
          nextForm = {
            upstreamId: row.upstreamId,
            protocol: 'chat_completions',
            imageInput:
              row.imageInput === 'multipart'
                ? 'auto'
                : row.imageInput === 'none'
                  ? 'auto'
                  : row.imageInput,
            maxReferenceImages: Math.min(30, Math.max(1, row.maxReferenceImages || 9)),
            imageSizes: [...defaultImageSizes],
            videoProfiles: [],
            enabled: row.available,
          };
        } else {
          if (boundCount > 0 && row.protocol !== 'images_generations') {
            skippedBound++;
            continue;
          }
          nextForm = {
            upstreamId: row.upstreamId,
            protocol: 'images_generations',
            imageInput: row.imageInput === 'none' ? 'auto' : row.imageInput,
            maxReferenceImages: Math.min(30, Math.max(1, row.maxReferenceImages || 9)),
            imageSizes: [...defaultImageSizes],
            videoProfiles: [],
            enabled: row.available,
          };
        }

        await api(`/admin/channels/${detail.id}/models/${row.id}`, 'PATCH', {
          configurationVersion: version,
          model: buildSaveBody(nextForm),
        });
        version += 1;
        updatedCount += 1;
      }

      const notes: string[] = [`已批量更新 ${updatedCount} 个模型`];
      if (skippedBound > 0) notes.push(`跳过 ${skippedBound} 个已绑定不同能力路由的模型`);
      if (skippedUnconfigured > 0) notes.push(`跳过 ${skippedUnconfigured} 个未配置模型`);
      toast.success(notes.join('；'));
      setSelectedModelIds([]);
      await onRefreshAll(detail.id);
    } catch (e) {
      toast.error(`批量处理中断（已更新 ${updatedCount} 个）：${messageOf(e)}`);
      await onRefreshAll(detail.id);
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

  const editingBoundCount = editingModel
    ? findBoundPlatforms(editingModel.id, platformModels).length
    : 0;
  const protocolLocked = Boolean(editingModel && editingBoundCount > 0);
  const canShowQuickPublish =
    modelForm.protocol !== 'unconfigured' && (!editingModel || editingBoundCount === 0);

  const textCopyEstimate = useMemo(
    () =>
      estimateTextCredits(
        {
          inputPerMillion: quickPublish.inputPerMillion,
          cachedInputPerMillion: quickPublish.cachedInputPerMillion,
          outputPerMillion: quickPublish.outputPerMillion,
        },
        2000,
        0,
        1000,
      ),
    [
      quickPublish.inputPerMillion,
      quickPublish.cachedInputPerMillion,
      quickPublish.outputPerMillion,
    ],
  );
  const textOtaEstimate = useMemo(
    () =>
      estimateTextCredits(
        {
          inputPerMillion: quickPublish.inputPerMillion,
          cachedInputPerMillion: quickPublish.cachedInputPerMillion,
          outputPerMillion: quickPublish.outputPerMillion,
        },
        15000,
        7500,
        3000,
      ),
    [
      quickPublish.inputPerMillion,
      quickPublish.cachedInputPerMillion,
      quickPublish.outputPerMillion,
    ],
  );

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

        <Input
          aria-label="搜索渠道"
          placeholder="搜索渠道名称或域名…"
          prefix={<Icon name="search" size={14} />}
          allowClear
          size="small"
          style={{ marginBottom: 10 }}
          value={channelSearch}
          onChange={(e) => setChannelSearch(e.target.value)}
        />

        <div className="channel-options">
          {filteredChannels.map((ch) => {
            const counts = channelSummaryMap.get(ch.id);
            return (
              <button
                key={ch.id}
                type="button"
                className="channel-option"
                aria-pressed={selectedChannelId === ch.id}
                disabled={busy}
                onClick={() => {
                  setSelectedModelIds([]);
                  setUpstreamFilter('ALL');
                  onSelectChannel(ch.id);
                }}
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
                {counts && (
                  <div className="channel-mini-counts">
                    {counts.text > 0 && <span>文 {counts.text}</span>}
                    {counts.image > 0 && <span>图 {counts.image}</span>}
                    {counts.video > 0 && <span>视 {counts.video}</span>}
                    {counts.unconfigured > 0 && (
                      <span className="is-warn">待配 {counts.unconfigured}</span>
                    )}
                    {counts.hasDiff && <span className="is-accent">待确认同步</span>}
                  </div>
                )}
              </button>
            );
          })}
          {filteredChannels.length === 0 && (
            <p className="settings-note">
              {activeChannels.length === 0
                ? '暂无渠道，请先点击「新增渠道」。'
                : '没有匹配的渠道。'}
            </p>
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
                  <div className="channel-detail-title">
                    <h2>{detail.name}</h2>
                    <StatusBadge tone={detail.enabled ? 'success' : 'neutral'}>
                      {detail.enabled ? '渠道已启用' : '渠道未启用'}
                    </StatusBadge>
                  </div>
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
                  <Button type="primary" disabled={busy} onClick={openAddModel}>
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
              <FilterBar
                title="上游模型工作台"
                count={filteredModels.length}
                pills={[
                  { key: 'ALL', label: '全部', count: upstreamCounts.ALL },
                  { key: 'text', label: '文本', count: upstreamCounts.text },
                  {
                    key: 'image-generation',
                    label: '图片',
                    count: upstreamCounts['image-generation'],
                  },
                  {
                    key: 'video-generation',
                    label: '视频',
                    count: upstreamCounts['video-generation'],
                  },
                  { key: 'unconfigured', label: '待配置', count: upstreamCounts.unconfigured },
                ]}
                activePill={upstreamFilter}
                onPillChange={(next) => setUpstreamFilter(next as UpstreamFilterKind)}
                controls={
                  <Input
                    aria-label="搜索上游模型"
                    placeholder="按上游模型 ID 筛选…"
                    prefix={<Icon name="search" size={14} />}
                    allowClear
                    style={{ width: 220 }}
                    value={upstreamSearch}
                    onChange={(e) => setUpstreamSearch(e.target.value)}
                  />
                }
              />

              {selectedModelIds.length > 0 && (
                <div className="channel-batch-bar">
                  <div className="channel-batch-info">
                    <strong>已选 {selectedModelIds.length} 个模型</strong>
                    <span className="settings-note">
                      纯前端顺序保存，自动跳过已绑定不同能力路由的模型
                    </span>
                  </div>
                  <Space size={6} wrap>
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => void runBatchConfig('text')}
                    >
                      批量设为文本（看图≤9）并启用
                    </Button>
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => void runBatchConfig('image')}
                    >
                      批量设为图片（全10比例）并启用
                    </Button>
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => void runBatchConfig('disable')}
                    >
                      批量停用
                    </Button>
                    <Button size="small" disabled={busy} onClick={() => setSelectedModelIds([])}>
                      取消选择
                    </Button>
                  </Space>
                </div>
              )}

              <Table<UpstreamModelView>
                rowKey="id"
                dataSource={filteredModels}
                pagination={false}
                rowSelection={{
                  selectedRowKeys: selectedModelIds,
                  onChange: (keys) => setSelectedModelIds(keys.map(String)),
                  getCheckboxProps: () => ({ disabled: busy }),
                }}
                locale={{
                  emptyText:
                    detail.models.length === 0
                      ? '当前渠道尚无模型，请点击上方「拉取模型」或「手动添加模型」'
                      : '当前筛选条件下无匹配模型',
                }}
                columns={[
                  {
                    title: '上游模型 ID',
                    dataIndex: 'upstreamId',
                    key: 'upstreamId',
                    render: (v: string, row) => (
                      <div>
                        <span className="code-text">{v}</span>
                        <div className="settings-note">
                          {row.source === 'sync' ? '上游同步' : '手动添加'} ·{' '}
                          {row.available ? '上游可用' : '上游缺失'}
                        </div>
                      </div>
                    ),
                  },
                  {
                    title: '协议与能力摘要',
                    key: 'protocol',
                    render: (_, row) => {
                      if (row.protocol === 'unconfigured') {
                        return (
                          <div>
                            <StatusBadge tone="warning">待配置</StatusBadge>
                            <div className="settings-note" style={{ marginTop: 4 }}>
                              请点击右侧「配置」或勾选批量配置
                            </div>
                          </div>
                        );
                      }
                      if (isVideoProtocol(row.protocol)) {
                        const profiles = row.videoProfiles ?? [];
                        const cov = summarizeVideoCoverage(profiles);
                        const modesCnt = new Set(profiles.map((p) => p.mode)).size;
                        return (
                          <div>
                            <div>{protocolLabel(row.protocol)}</div>
                            <div className="channel-video-chips">
                              <span className="settings-note">
                                {modesCnt} 模式 · {profiles.length} 规格
                              </span>
                              <StatusBadge tone={cov.text.length ? 'success' : 'neutral'}>
                                文生{cov.text.length ? '✓' : '·'}
                              </StatusBadge>
                              <StatusBadge tone={cov.prompt.length ? 'success' : 'warning'}>
                                全能{cov.prompt.length ? '✓' : '·'}
                              </StatusBadge>
                              <StatusBadge tone={cov.roomComplete ? 'success' : 'warning'}>
                                房型{cov.roomComplete ? '✓' : '·'}
                              </StatusBadge>
                              <StatusBadge tone={cov.highlightsComplete ? 'success' : 'warning'}>
                                亮点{cov.highlightsComplete ? '✓' : '·'}
                              </StatusBadge>
                            </div>
                          </div>
                        );
                      }
                      if (row.protocol === 'images_generations') {
                        return (
                          <div>
                            <div>{protocolLabel(row.protocol)}</div>
                            <span className="settings-note">
                              {row.imageSizes.length}/10 种 1K 比例 · 参考图 {row.imageInput}
                              {row.imageInput !== 'none' ? `（≤${row.maxReferenceImages} 张）` : ''}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <div>
                          <div>{protocolLabel(row.protocol)}</div>
                          <span className="settings-note">
                            图片输入：{row.imageInput}
                            {row.imageInput !== 'none'
                              ? ` · 最多 ${row.maxReferenceImages} 张`
                              : '（未开看图，不可作为全平台文本模型）'}
                          </span>
                        </div>
                      );
                    },
                  },
                  {
                    title: '平台模型绑定',
                    key: 'bound',
                    width: 170,
                    render: (_, row) => {
                      const bound = findBoundPlatforms(row.id, platformModels);
                      if (bound.length === 0) {
                        return <span className="settings-note">未绑定平台模型</span>;
                      }
                      return (
                        <Space size={4} wrap>
                          {bound.map((pm) => (
                            <StatusBadge key={pm.id} tone={pm.enabled ? 'success' : 'neutral'}>
                              {pm.name}
                            </StatusBadge>
                          ))}
                        </Space>
                      );
                    },
                  },
                  {
                    title: '启用',
                    key: 'enabled',
                    width: 90,
                    render: (_, row) => (
                      <Switch
                        size="small"
                        aria-label={`启用上游模型 ${row.upstreamId}`}
                        checked={row.enabled}
                        disabled={busy || row.protocol === 'unconfigured' || !row.available}
                        onChange={(checked) => void toggleUpstreamEnabledInline(row, checked)}
                      />
                    ),
                  },
                  {
                    title: '操作',
                    key: 'actions',
                    width: 240,
                    render: (_, row) => {
                      const bound = findBoundPlatforms(row.id, platformModels);
                      const canQuickPublish = row.protocol !== 'unconfigured' && bound.length === 0;
                      return (
                        <Space size={6} wrap>
                          <Button
                            size="small"
                            aria-label={`配置 ${row.upstreamId}`}
                            disabled={busy}
                            onClick={() => openEditModel(row, false)}
                          >
                            配置
                          </Button>
                          {canQuickPublish && (
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() => openEditModel(row, true)}
                            >
                              一键发布
                            </Button>
                          )}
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
                      );
                    },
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

      <WorkDrawer
        title="上游模型配置"
        open={modelDrawerOpen}
        width={780}
        busy={busy}
        onClose={() => {
          if (!busy) setModelDrawerOpen(false);
        }}
        extra={
          modelForm.upstreamId ? (
            <StatusBadge tone={protocolTone(modelForm.protocol)}>
              {protocolLabel(modelForm.protocol)}
            </StatusBadge>
          ) : undefined
        }
        footer={
          <div className="upstream-drawer-footer">
            <span className="settings-note">
              {isVideoProtocol(modelForm.protocol)
                ? `已配置 ${modelForm.videoProfiles.length} 项视频规格（上限 54）`
                : modelForm.protocol === 'images_generations'
                  ? `已选 ${modelForm.imageSizes.length} 种 1K 比例`
                  : '保存即刻更新当前配置'}
            </span>
            <Space size={8}>
              <Button disabled={busy} onClick={() => setModelDrawerOpen(false)}>
                取消
              </Button>
              <Button
                type="primary"
                loading={busy}
                disabled={busy}
                onClick={() => void saveUpstreamModel()}
              >
                {canShowQuickPublish && quickPublish.enabled ? '保存并一键发布' : '保存模型配置'}
              </Button>
            </Space>
          </div>
        }
      >
        {modelError && (
          <Alert type="error" showIcon message={modelError} style={{ marginBottom: 14 }} />
        )}
        <Form layout="vertical" component="div">
          <div className="form-grid">
            <Form.Item label="上游模型标识" required>
              <Input
                aria-label="上游模型标识"
                placeholder="如 gpt-4o 或 doubao-seedance-2-5-flash-261115"
                value={modelForm.upstreamId}
                disabled={busy || Boolean(editingModel)}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setModelForm((prev) => ({ ...prev, upstreamId: nextId }));
                  if (!editingModel && quickPublish.enabled) {
                    setQuickPublish((prev) => ({
                      ...prev,
                      name: suggestPlatformName(nextId),
                      slug: suggestPlatformSlug(nextId),
                    }));
                  }
                }}
              />
            </Form.Item>
            <Form.Item
              label="模型协议与能力"
              htmlFor="provider-model-protocol"
              required
              extra={protocolLocked ? '当前模型已绑定平台路由，请先解除路由再修改协议' : undefined}
            >
              <Select
                id="provider-model-protocol"
                value={modelForm.protocol}
                disabled={busy || protocolLocked}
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
          </div>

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
                  <Space direction="vertical" size={6} style={{ width: '100%' }}>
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
                    <Space size={4} wrap>
                      {[1, 5, 9, 15, 30].map((preset) => (
                        <Button
                          key={preset}
                          size="small"
                          type={modelForm.maxReferenceImages === preset ? 'primary' : 'default'}
                          disabled={busy}
                          onClick={() =>
                            setModelForm((prev) => ({ ...prev, maxReferenceImages: preset }))
                          }
                        >
                          {preset} 张
                        </Button>
                      ))}
                    </Space>
                  </Space>
                </Form.Item>
              )}
            </div>
          )}

          {modelForm.protocol === 'chat_completions' && (
            <div
              className="panel-surface"
              style={{ marginBottom: 14, background: 'var(--canvas)' }}
            >
              <div className="section-heading" style={{ marginBottom: 4 }}>
                <div>
                  <strong style={{ fontSize: 13 }}>全平台文本模型就绪检查</strong>
                  <p className="settings-note" style={{ marginTop: 4 }}>
                    {modelForm.imageInput !== 'none'
                      ? `已开启看图输入（最多 ${modelForm.maxReferenceImages} 张），满足 OTA 截图分析与助手读图要求；工具调用能力请通过真实环境核实。`
                      : '当前未开启图片输入：可作备用文本模型，但无法选为全平台文本模型。'}
                  </p>
                </div>
                {editingModel && (
                  <Button
                    size="small"
                    disabled={busy || !editingModel.available}
                    onClick={() => void runTest(editingModel)}
                  >
                    立即测试连接
                  </Button>
                )}
              </div>
            </div>
          )}

          {modelForm.protocol === 'images_generations' && (
            <>
              {modelForm.imageInput === 'none' && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="未开启参考图输入：全平台图片模型必须支持参考图（≥1 张）且满足创作模板最低参考图要求。"
                />
              )}
              <Form.Item label="允许的输出比例（1K）">
                <ImageSizeFields
                  sizes={modelForm.imageSizes}
                  disabled={busy}
                  onChange={(imageSizes) => setModelForm((prev) => ({ ...prev, imageSizes }))}
                />
              </Form.Item>
            </>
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

          <Form.Item label="启用上游模型" style={{ marginBottom: canShowQuickPublish ? 16 : 0 }}>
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

          {canShowQuickPublish && (
            <div className={`quick-publish-box${quickPublish.enabled ? ' is-active' : ''}`}>
              <div className="quick-publish-head">
                <div>
                  <strong>同时发布为平台模型（纯前端顺序编排）</strong>
                  <p className="settings-note" style={{ marginTop: 2 }}>
                    保存后自动创建平台模型、绑定当前路由、设置积分单价并启用
                  </p>
                </div>
                <Switch
                  aria-label="同时发布为平台模型"
                  checked={quickPublish.enabled}
                  disabled={busy}
                  onChange={(enabled) =>
                    setQuickPublish((prev) => ({
                      ...prev,
                      enabled,
                      name: prev.name || suggestPlatformName(modelForm.upstreamId),
                      slug: prev.slug || suggestPlatformSlug(modelForm.upstreamId),
                    }))
                  }
                />
              </div>

              {quickPublish.enabled && (
                <div className="quick-publish-body">
                  {(!detail?.enabled || !modelForm.enabled) && (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message="当前渠道或上游模型尚未启用：将自动创建平台模型并绑定待激活路由，启用渠道与上游模型后即可激活。"
                    />
                  )}
                  <div className="form-grid">
                    <Form.Item label="发布平台模型名称" required>
                      <Input
                        aria-label="发布平台模型名称"
                        placeholder="如 酒店全案主模型"
                        value={quickPublish.name}
                        disabled={busy}
                        onChange={(e) =>
                          setQuickPublish((prev) => ({ ...prev, name: e.target.value }))
                        }
                      />
                    </Form.Item>
                    <Form.Item
                      label="发布平台调用标识"
                      required
                      extra="小写字母开头，含数字和短横线"
                    >
                      <Input
                        aria-label="发布平台调用标识"
                        placeholder="如 hotel-writer-pro"
                        value={quickPublish.slug}
                        disabled={busy}
                        onChange={(e) =>
                          setQuickPublish((prev) => ({ ...prev, slug: e.target.value }))
                        }
                      />
                    </Form.Item>
                  </div>

                  {modelForm.protocol === 'images_generations' && (
                    <Form.Item label="发布每张图片积分（文生图与参考图同价，0 表示免费）">
                      <Input
                        aria-label="发布每张图片积分"
                        value={quickPublish.creditsPerImage}
                        disabled={busy}
                        onChange={(e) =>
                          setQuickPublish((prev) => ({
                            ...prev,
                            creditsPerImage: e.target.value,
                          }))
                        }
                      />
                    </Form.Item>
                  )}

                  {modelForm.protocol === 'chat_completions' && (
                    <div style={{ marginBottom: 12 }}>
                      <div className="price-form-grid">
                        <Form.Item label="输入 / 百万 Token">
                          <Input
                            aria-label="发布输入 Token 积分"
                            value={quickPublish.inputPerMillion}
                            disabled={busy}
                            onChange={(e) =>
                              setQuickPublish((prev) => ({
                                ...prev,
                                inputPerMillion: e.target.value,
                              }))
                            }
                          />
                        </Form.Item>
                        <Form.Item label="缓存输入 / 百万 Token">
                          <Input
                            aria-label="发布缓存输入 Token 积分"
                            value={quickPublish.cachedInputPerMillion}
                            disabled={busy}
                            onChange={(e) =>
                              setQuickPublish((prev) => ({
                                ...prev,
                                cachedInputPerMillion: e.target.value,
                              }))
                            }
                          />
                        </Form.Item>
                        <Form.Item label="输出 / 百万 Token">
                          <Input
                            aria-label="发布输出 Token 积分"
                            value={quickPublish.outputPerMillion}
                            disabled={busy}
                            onChange={(e) =>
                              setQuickPublish((prev) => ({
                                ...prev,
                                outputPerMillion: e.target.value,
                              }))
                            }
                          />
                        </Form.Item>
                      </div>
                      <div className="price-estimate-card">
                        <div className="price-estimate-row">
                          <span>携程文案试算（2K 输入 / 1K 输出）：</span>
                          <strong className="tabular-nums">
                            {textCopyEstimate ? `${textCopyEstimate} 积分` : '费率格式无效'}
                          </strong>
                        </div>
                        <div className="price-estimate-row">
                          <span>OTA 差评分析试算（15K 输入 50% 缓存 / 3K 输出）：</span>
                          <strong className="tabular-nums">
                            {textOtaEstimate ? `${textOtaEstimate} 积分` : '费率格式无效'}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {isVideoProtocol(modelForm.protocol) && (
                    <p className="settings-note" style={{ marginBottom: 10 }}>
                      视频积分在「创作模板 → 视频生成」按动作卡片与时长单独设置，此处发布即就绪。
                    </p>
                  )}

                  <div className="quick-publish-global-row">
                    <span>发布后同时设为「全平台默认模型」</span>
                    <Switch
                      aria-label="发布后设为全平台默认"
                      checked={quickPublish.setGlobal}
                      disabled={busy || !detail?.enabled || !modelForm.enabled}
                      onChange={(setGlobal) => setQuickPublish((prev) => ({ ...prev, setGlobal }))}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </Form>
      </WorkDrawer>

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
