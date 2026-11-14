import { TextLimitFields, ImageLimitFields, AdvancedLimitFields } from './generation-limit-fields';
import {
  generationLimitsSchema,
  type GenerationLimits,
} from '../../../packages/contracts/src/generation-limits';
import { REFERENCE_MAX_FILES } from '../../../packages/contracts/src/references';
import { useEffect, useState } from 'react';
import { creditInputRule } from '../../../packages/client/src/credit-input';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Typography,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import { Icon, PageHeading, SectionHeading, StatusTag } from './ui';
import { ModelImportDialog } from './model-import';
import { ImageSizeFields } from './image-size-fields';
import GenerationReconciliation from './generation-reconciliation';
import type { GlobalGenerationSettings } from '../../../packages/contracts/src/generation';
import { defaultImageSizes } from '../../../packages/contracts/src/images';
import type {
  ChannelDetail,
  ChannelView,
  ConnectionTestResult,
  CreditRates,
  ModelKind,
  PlatformModelView,
  UpstreamModelView,
} from '../../../packages/contracts/src/channels';

const kindOptions = [
  { value: 'text', label: '文本生成' },
  { value: 'image-generation', label: '图片生成' },
];
const protocolOptions = [
  { value: 'unconfigured', label: '待配置' },
  { value: 'chat_completions', label: 'Chat Completions · 文本' },
  { value: 'images_generations', label: 'Images · 图片生成' },
];
type ChannelForm = {
  name: string;
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  enabled: boolean;
};
type ModelForm = {
  upstreamId: string;
  protocol: UpstreamModelView['protocol'];
  enabled: boolean;
  imageInput: UpstreamModelView['imageInput'];
  maxReferenceImages: number;
  imageSizes: string[];
  defaultImageSize: string;
};
type PriceForm = {
  inputPerMillion: string;
  cachedInputPerMillion: string;
  outputPerMillion: string;
  creditsPerImage: string;
  effectiveAt?: string;
};
const priceSummary = (r: CreditRates) =>
  r.kind === 'text'
    ? `每百万 Token：输入 ${r.inputPerMillion}，缓存输入 ${r.cachedInputPerMillion}，输出 ${r.outputPerMillion} 积分`
    : r.schemaVersion === 2
      ? `${r.creditsPerImage} 积分/张`
      : '旧规格价格 · ' +
        r.images
          .map(
            (x) =>
              `${x.size} / ${x.quality}：文生图 ${x.credits}${x.editCredits !== undefined ? `，参考图 ${x.editCredits}` : ''} 积分/张`,
          )
          .join('；');

export default function Channels() {
  const [generation, setGeneration] = useState<GlobalGenerationSettings>();
  const [generationForm] = Form.useForm<{
    textModelId: string | null;
    imageModelId: string | null;
    limits: GenerationLimits;
  }>();
  const [channels, setChannels] = useState<ChannelView[]>([]);
  const [models, setModels] = useState<PlatformModelView[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [detail, setDetail] = useState<ChannelDetail>();
  const [platformId, setPlatformId] = useState<string>();
  const [platformTab, setPlatformTab] = useState('routes');
  const [routeChannel, setRouteChannel] = useState<ChannelDetail>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [channelModal, setChannelModal] = useState<'create' | ChannelView>();
  const [modelModal, setModelModal] = useState<'create' | UpstreamModelView>();
  const [importChannel, setImportChannel] = useState<ChannelDetail>();
  const [platformModal, setPlatformModal] = useState(false);
  const [testTarget, setTestTarget] = useState<UpstreamModelView>();
  const [testResult, setTestResult] = useState<ConnectionTestResult>();
  const [channelForm] = Form.useForm<ChannelForm>();
  const [modelForm] = Form.useForm<ModelForm>();
  const modelProtocol = Form.useWatch('protocol', modelForm);
  const [platformForm] = Form.useForm<{ slug: string; name: string; kind: ModelKind }>();
  const [routeForm] = Form.useForm<{
    providerModelId: string;
    priority: number;
    enabled: boolean;
  }>();
  const [priceForm] = Form.useForm<PriceForm>();
  const platform = models.find((m) => m.id === platformId);
  async function reload(id = selectedId) {
    const [nextChannels, nextModels, nextGeneration] = await Promise.all([
      api<ChannelView[]>('/admin/channels'),
      api<PlatformModelView[]>('/admin/models'),
      api<GlobalGenerationSettings>('/admin/generation-settings'),
    ]);
    setGeneration(nextGeneration);
    generationForm.setFieldsValue(nextGeneration);
    setChannels(nextChannels);
    setModels(nextModels);
    const channelId = id ?? nextChannels[0]?.id;
    setSelectedId(channelId);
    setDetail(channelId ? await api<ChannelDetail>(`/admin/channels/${channelId}`) : undefined);
  }
  useEffect(() => {
    void reload().catch((e) => setError(messageOf(e)));
  }, []);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function testConnection(target: UpstreamModelView) {
    if (!detail || busy) return;
    setTestTarget(target);
    setTestResult(undefined);
    await run(async () => {
      setTestResult(
        await api<ConnectionTestResult>(`/admin/channels/${detail.id}/test`, 'POST', {
          providerModelId: target.id,
        }),
      );
    });
  }
  async function selectChannel(id: string) {
    setSelectedId(id);
    setDetail(undefined);
    await run(async () => {
      setDetail(await api<ChannelDetail>(`/admin/channels/${id}`));
    });
  }
  function editChannel(value: 'create' | ChannelView) {
    channelForm.resetFields();
    channelForm.setFieldsValue(
      value === 'create'
        ? { timeoutMs: 60000, enabled: false }
        : {
            name: value.name,
            baseUrl: value.baseUrl,
            timeoutMs: value.timeoutMs,
            enabled: value.enabled,
          },
    );
    setChannelModal(value);
  }
  function editModel(value: 'create' | UpstreamModelView) {
    modelForm.resetFields();
    modelForm.setFieldsValue(
      value === 'create'
        ? {
            protocol: 'chat_completions',
            enabled: false,
            imageInput: 'none',
            maxReferenceImages: 9,
            imageSizes: defaultImageSizes,
            defaultImageSize: 'auto',
          }
        : value,
    );
    setModelModal(value);
  }
  const saveChannel = (values: ChannelForm) =>
    run(async () => {
      const editing = channelModal !== 'create' ? channelModal : undefined;
      const result = await api<ChannelView>(
        editing ? `/admin/channels/${editing.id}` : '/admin/channels',
        editing ? 'PATCH' : 'POST',
        {
          ...values,
          ...(values.apiKey ? {} : { apiKey: undefined }),
          ...(editing ? { configurationVersion: editing.configurationVersion } : {}),
        },
      );
      setChannelModal(undefined);
      channelForm.resetFields();
      setSelectedId(result.id);
      await reload(result.id);
      setNotice('渠道配置已保存，可点击拉取模型后选择添加。');
    });
  const saveModel = (values: ModelForm) =>
    run(async () => {
      if (!detail) return;
      const editing = modelModal !== 'create' ? modelModal : undefined;
      const capabilities =
        values.protocol === 'unconfigured'
          ? []
          : [values.protocol === 'chat_completions' ? 'text' : 'image-generation'];
      await api(
        `/admin/channels/${detail.id}/models${editing ? `/${editing.id}` : ''}`,
        editing ? 'PATCH' : 'POST',
        {
          configurationVersion: detail.configurationVersion,
          model: { ...values, capabilities },
        },
      );
      setModelModal(undefined);
      modelForm.resetFields();
      await reload();
      setNotice('模型能力与状态已保存。');
    });
  function choosePlatform(id: string) {
    setPlatformId(id);
    setPlatformTab('routes');
    setError('');
    setNotice('');
    routeForm.resetFields();
    setRouteChannel(undefined);
    priceForm.resetFields();
    const latest = models.find((m) => m.id === id)?.prices[0]?.creditRates;
    priceForm.setFieldsValue(
      latest?.kind === 'text'
        ? latest
        : {
            creditsPerImage:
              latest?.kind === 'image-generation' && latest.schemaVersion === 2
                ? latest.creditsPerImage
                : undefined,
          },
    );
  }
  const savePrice = (values: PriceForm) =>
    run(async () => {
      if (!platform) return;
      const creditRates: CreditRates =
        platform.kind === 'text'
          ? {
              schemaVersion: 1,
              kind: 'text',
              inputPerMillion: values.inputPerMillion,
              cachedInputPerMillion: values.cachedInputPerMillion,
              outputPerMillion: values.outputPerMillion,
            }
          : {
              schemaVersion: 2,
              kind: 'image-generation',
              creditsPerImage: values.creditsPerImage,
            };
      await api(`/admin/models/${platform.id}/prices`, 'POST', {
        creditRates,
        effectiveAt: values.effectiveAt
          ? new Date(values.effectiveAt).toISOString()
          : new Date().toISOString(),
      });
      await reload();
      setNotice('新的价格版本已追加，历史版本保持不变。');
    });
  const channelContent = (
    <div className="channel-layout">
      <section className="panel-surface channel-list" aria-label="渠道列表">
        <SectionHeading
          title="渠道列表"
          actions={
            <Button
              type="text"
              aria-label="刷新渠道"
              icon={<Icon name="refresh" size={17} />}
              disabled={busy}
              onClick={() => void run(async () => reload())}
            />
          }
        />
        <p className="settings-note channel-count">共 {channels.length} 个渠道</p>
        <div className="channel-options">
          {channels.map((p) => (
            <button
              type="button"
              className="channel-option"
              key={p.id}
              aria-label={`管理 ${p.name}`}
              aria-pressed={selectedId === p.id}
              disabled={busy}
              onClick={() => void selectChannel(p.id)}
            >
              <span className="channel-option-title">
                <strong>{p.name}</strong>
                <StatusTag tone={!p.archivedAt && p.enabled ? 'success' : 'neutral'}>
                  {p.archivedAt ? '已归档' : p.enabled ? '已启用' : '已停用'}
                </StatusTag>
              </span>
              <span className="channel-url">{p.baseUrl}</span>
              <span className="channel-meta">
                {p.modelCount} 个模型 ·{' '}
                {p.hasApiKey ? `密钥已加密 v${p.encryptionKeyVersion}` : '密钥未配置'}
              </span>
            </button>
          ))}
          {channels.length === 0 && <div className="empty-state">暂无渠道，请先新增渠道。</div>}
        </div>
      </section>
      {detail && (
        <Card
          className="channel-detail"
          title={`${detail.name} · 上游模型`}
          extra={
            !detail.archivedAt && (
              <Space wrap>
                <Button type="link" disabled={busy} onClick={() => editChannel(detail)}>
                  编辑渠道
                </Button>
                <Button
                  danger
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(`/admin/channels/${detail.id}`, 'DELETE', {
                        configurationVersion: detail.configurationVersion,
                      });
                      await reload();
                      setNotice('渠道已归档。');
                    })
                  }
                >
                  归档渠道
                </Button>
              </Space>
            )
          }
        >
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Descriptions
              size="small"
              column={{ xs: 1, sm: 2, md: 2, lg: 2, xl: 2, xxl: 2 }}
              items={[
                { key: 'url', label: 'API 地址', children: detail.baseUrl },
                {
                  key: 'secret',
                  label: 'API 密钥',
                  children: detail.hasApiKey ? '已加密保存' : '未配置',
                },
                {
                  key: 'synced',
                  label: '上次添加或状态更新',
                  children: detail.lastSyncedAt
                    ? new Date(detail.lastSyncedAt).toLocaleString('zh-CN', {
                        timeZone: 'Asia/Shanghai',
                        hour12: false,
                      })
                    : '尚未同步',
                },
              ]}
            />
            {!detail.archivedAt && (
              <Space wrap>
                <Button
                  loading={busy}
                  onClick={() =>
                    void run(async () => {
                      const next = await api<ChannelDetail>(
                        `/admin/channels/${detail.id}/sync`,
                        'POST',
                        { configurationVersion: detail.configurationVersion },
                      );
                      setDetail(next);
                      setImportChannel(next);
                    })
                  }
                >
                  拉取模型
                </Button>
                {detail.syncPreview && (
                  <Button disabled={busy} onClick={() => setImportChannel(detail)}>
                    查看已拉取列表
                  </Button>
                )}
                <Button disabled={busy} onClick={() => editModel('create')}>
                  手动添加模型
                </Button>
              </Space>
            )}
            {detail.syncPreview &&
              (detail.syncPreview.missing.length > 0 || detail.syncPreview.restored.length > 0) && (
                <Card size="small" title="已有模型的可用性变化">
                  <Typography.Paragraph>
                    上游未返回 {detail.syncPreview.missing.length} 个，重新出现{' '}
                    {detail.syncPreview.restored.length}{' '}
                    个。更新可用状态将停用上游未返回的同步模型及其路由；
                    重新出现的模型仅恢复可用性，不自动启用。此操作不添加新模型，手动别名及历史保留。
                  </Typography.Paragraph>
                  <Typography.Paragraph style={{ maxHeight: 160, overflow: 'auto' }}>
                    上游未返回：{detail.syncPreview.missing.join('、') || '无'}
                    <br />
                    重新出现：{detail.syncPreview.restored.join('、') || '无'}
                  </Typography.Paragraph>
                  <Button
                    type="primary"
                    loading={busy}
                    onClick={() =>
                      void run(async () => {
                        setDetail(
                          await api<ChannelDetail>(
                            `/admin/channels/${detail.id}/sync/availability`,
                            'POST',
                            { configurationVersion: detail.configurationVersion },
                          ),
                        );
                        await reload();
                        setNotice('已有模型的可用状态已更新。');
                      })
                    }
                  >
                    更新已有模型可用状态
                  </Button>
                </Card>
              )}
            <Table
              rowKey="id"
              dataSource={detail.models}
              pagination={{ pageSize: 10, showSizeChanger: true }}
              scroll={{ x: 700 }}
              columns={[
                { title: '上游模型标识', dataIndex: 'upstreamId' },
                {
                  title: '协议与能力',
                  render: (_, m: UpstreamModelView) =>
                    protocolOptions.find((p) => p.value === m.protocol)?.label ?? m.protocol,
                },
                {
                  title: '来源',
                  render: (_, m: UpstreamModelView) => (m.source === 'manual' ? '手动' : '同步'),
                },
                {
                  title: '状态',
                  render: (_, m: UpstreamModelView) => (
                    <StatusTag tone={m.available && m.enabled ? 'success' : 'neutral'}>
                      {!m.available ? '上游已移除' : m.enabled ? '已启用' : '已禁用'}
                    </StatusTag>
                  ),
                },
                {
                  title: '操作',
                  width: 160,
                  render: (_, m: UpstreamModelView) =>
                    !detail.archivedAt && (
                      <Space wrap>
                        <Button
                          aria-label={`配置 ${m.upstreamId}`}
                          disabled={busy}
                          onClick={() => editModel(m)}
                        >
                          配置
                        </Button>
                        <Button
                          disabled={busy || !m.available || m.protocol === 'unconfigured'}
                          onClick={() => void testConnection(m)}
                        >
                          测试连接
                        </Button>
                      </Space>
                    ),
                },
              ]}
            />
            <p className="settings-note">连接测试将调用真实上游并消耗渠道额度。</p>
          </Space>
        </Card>
      )}
      {!detail && (
        <div className="panel-surface channel-detail empty-state">
          {selectedId ? '正在加载渠道详情…' : '选择或新增渠道，查看上游模型与同步结果。'}
        </div>
      )}
    </div>
  );
  const platformContent = (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Alert
        type="info"
        message="平台模型名称独立于上游模型"
        description="点击对应模型的“路由与价格”，配置可用渠道及已生效价格后再启用，然后在“全平台模型”中统一指定文本和图片模型。"
      />
      <Button
        type="primary"
        icon={<Icon name="plus" size={17} />}
        disabled={busy}
        onClick={() => {
          platformForm.resetFields();
          setPlatformModal(true);
        }}
      >
        新增平台模型
      </Button>
      <Table
        rowKey="id"
        dataSource={models}
        scroll={{ x: 680 }}
        pagination={{ pageSize: 10 }}
        columns={[
          { title: '名称', dataIndex: 'name' },
          { title: '调用标识', dataIndex: 'slug' },
          {
            title: '能力',
            render: (_, m: PlatformModelView) => (m.kind === 'text' ? '文本生成' : '图片生成'),
          },
          {
            title: '状态',
            render: (_, m: PlatformModelView) => (
              <Switch
                aria-label={`启用平台模型 ${m.name}`}
                checked={m.enabled}
                disabled={busy}
                onChange={(enabled) =>
                  void run(async () => {
                    await api(`/admin/models/${m.id}`, 'PATCH', { enabled });
                    await reload();
                  })
                }
              />
            ),
          },
          {
            title: '操作',
            width: 220,
            render: (_, m: PlatformModelView) => (
              <Button
                aria-label={`路由与价格 ${m.name}`}
                disabled={busy}
                onClick={() => choosePlatform(m.id)}
              >
                路由与价格
              </Button>
            ),
          },
        ]}
      />
    </Space>
  );
  return (
    <>
      {importChannel && (
        <ModelImportDialog
          key={`${importChannel.id}:${importChannel.configurationVersion}`}
          channel={importChannel}
          onCancel={() => setImportChannel(undefined)}
          onAdded={(next, count) => {
            setImportChannel(undefined);
            setDetail(next);
            void run(async () => {
              await reload(next.id);
              setNotice(`已添加 ${count} 个模型，请配置能力后启用。`);
            });
          }}
        />
      )}
      <PageHeading
        title="渠道与模型"
        description="连接模型渠道，管理上游目录、路由与积分价格，处理超时请求。"
        actions={
          <Button
            type="primary"
            icon={<Icon name="plus" size={17} />}
            disabled={busy}
            onClick={() => editChannel('create')}
          >
            新增渠道
          </Button>
        }
      />
      {error && !platform && (
        <Alert
          type="error"
          showIcon
          message={error}
          closable
          onClose={() => setError('')}
          style={{ marginBottom: 16 }}
        />
      )}
      {notice && !platform && (
        <Alert type="success" message={notice} style={{ marginBottom: 16 }} />
      )}
      <Tabs
        className="module-tabs"
        defaultActiveKey="channels"
        items={[
          {
            key: 'generation',
            label: '全平台模型',
            children: (
              <Card title="模型与生成设置">
                <p>
                  全部文本分析、文案和助手规划共用一个文本模型，全部生图与改图共用一个图片模型。文本模型须支持工具调用及图片输入，图片模型须支持参考图；保存不会调用付费接口。
                </p>
                <Form
                  form={generationForm}
                  layout="vertical"
                  disabled={busy || !generation}
                  onFinish={(values) =>
                    void run(async () => {
                      if (!generation) return;
                      const parsed = generationLimitsSchema.safeParse({
                        ...generation.limits,
                        ...values.limits,
                      });
                      if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
                      const result = await api<GlobalGenerationSettings>(
                        '/admin/generation-settings',
                        'PATCH',
                        {
                          revision: generation.revision,
                          textModelId: values.textModelId ?? null,
                          imageModelId: values.imageModelId ?? null,
                          limits: parsed.data,
                        },
                      );
                      setGeneration(result);
                      generationForm.setFieldsValue(result);
                      setNotice('模型与生成设置已保存，仅对新任务生效');
                    })
                  }
                >
                  <Form.Item name="textModelId" label="全平台文本模型">
                    <Select
                      allowClear
                      placeholder="请选择已配置的文本模型"
                      options={generation?.models
                        .filter((m) => m.kind === 'text')
                        .map((m) => ({ value: m.id, label: m.name }))}
                    />
                  </Form.Item>
                  <TextLimitFields />
                  <Form.Item name="imageModelId" label="全平台图片模型">
                    <Select
                      allowClear
                      placeholder="请选择已配置的图片模型"
                      options={generation?.models
                        .filter((m) => m.kind === 'image-generation')
                        .map((m) => ({ value: m.id, label: m.name }))}
                    />
                  </Form.Item>
                  <ImageLimitFields />
                  <AdvancedLimitFields />
                  <p className="muted">
                    不限制：平台不设对应业务上限，上游按实际能力执行。所有数值支持管理员调整。
                  </p>
                  <p className="muted">清空某项会暂停对应的新任务；已提交任务保留原模型和价格。</p>
                  <Button type="primary" htmlType="submit" loading={busy}>
                    保存设置
                  </Button>
                </Form>
              </Card>
            ),
          },
          { key: 'channels', label: '渠道与上游模型', children: channelContent },
          { key: 'models', label: '平台模型与价格', children: platformContent },
          { key: 'reconciliation', label: '超时核对', children: <GenerationReconciliation /> },
        ]}
      />
      {platform && (
        <Modal
          title={`路由与价格 · ${platform.name}`}
          open
          width={1040}
          className="model-settings-modal"
          footer={
            <Button disabled={busy} onClick={() => setPlatformId(undefined)}>
              完成
            </Button>
          }
          closable={!busy}
          maskClosable={!busy}
          keyboard={!busy}
          onCancel={() => {
            if (!busy) setPlatformId(undefined);
          }}
        >
          <p className="dialog-description">
            {platform.slug} · {platform.kind === 'text' ? '文本生成' : '图片生成'}
            ，为当前模型配置渠道和积分价格。
          </p>
          {error && <Alert type="error" showIcon message={error} />}
          {notice && <Alert type="success" showIcon message={notice} />}
          <Tabs
            className="module-tabs"
            activeKey={platformTab}
            onChange={setPlatformTab}
            items={[
              {
                key: 'routes',
                label: '渠道路由',
                children: (
                  <div className="dialog-section">
                    <Table
                      rowKey="id"
                      dataSource={platform.routes}
                      scroll={{ x: 640 }}
                      pagination={false}
                      columns={[
                        { title: '渠道', dataIndex: 'providerName' },
                        { title: '上游模型', dataIndex: 'upstreamId' },
                        { title: '优先级（小值优先）', dataIndex: 'priority' },
                        {
                          title: '状态',
                          render: (_, r: PlatformModelView['routes'][number]) =>
                            r.usable ? '可用' : '未启用或渠道不可用',
                        },
                        {
                          title: '操作',
                          width: 220,
                          render: (_, r: PlatformModelView['routes'][number]) => (
                            <Button
                              danger
                              disabled={busy}
                              onClick={() =>
                                run(async () => {
                                  await api(
                                    `/admin/models/${platform.id}/routes/${r.id}`,
                                    'DELETE',
                                  );
                                  await reload();
                                })
                              }
                            >
                              移除路由
                            </Button>
                          ),
                        },
                      ]}
                    />
                    <Form
                      form={routeForm}
                      name="channel-route"
                      layout="vertical"
                      initialValues={{ priority: 100, enabled: true }}
                      onFinish={(values) =>
                        void run(async () => {
                          await api(`/admin/models/${platform.id}/routes`, 'POST', values);
                          await reload();
                          setNotice('路由已保存。');
                        })
                      }
                    >
                      <div className="route-form-grid">
                        <Form.Item label="选择路由渠道">
                          <Select
                            aria-label="选择路由渠道"
                            value={routeChannel?.id}
                            options={channels
                              .filter((p) => !p.archivedAt)
                              .map((p) => ({ value: p.id, label: p.name }))}
                            onChange={(id: string) =>
                              void run(async () => {
                                routeForm.setFieldValue('providerModelId', undefined);
                                setRouteChannel(await api<ChannelDetail>(`/admin/channels/${id}`));
                              })
                            }
                          />
                        </Form.Item>
                        <Form.Item
                          label="路由上游模型"
                          name="providerModelId"
                          rules={[{ required: true }]}
                        >
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={routeChannel?.models
                              .filter((m) => m.available && m.capabilities.includes(platform.kind))
                              .map((m) => ({
                                value: m.id,
                                label: `${m.upstreamId}${m.enabled ? '' : '（未启用）'}`,
                              }))}
                          />
                        </Form.Item>
                        <Form.Item label="优先级" name="priority" rules={[{ required: true }]}>
                          <InputNumber min={0} max={10000} style={{ width: '100%' }} />
                        </Form.Item>
                        <Form.Item label="启用路由" name="enabled" valuePropName="checked">
                          <Switch aria-label="启用路由" />
                        </Form.Item>
                      </div>
                      <Button type="primary" htmlType="submit" loading={busy}>
                        保存路由
                      </Button>
                    </Form>
                  </div>
                ),
              },
              {
                key: 'prices',
                label: '积分价格',
                children: (
                  <div className="dialog-section">
                    <Table
                      rowKey="id"
                      dataSource={platform.prices}
                      scroll={{ x: 580 }}
                      pagination={{ pageSize: 5 }}
                      columns={[
                        { title: '版本', dataIndex: 'version' },
                        {
                          title: '用户积分费率',
                          render: (_, p: PlatformModelView['prices'][number]) =>
                            priceSummary(p.creditRates),
                        },
                        {
                          title: '生效时间',
                          render: (_, p: PlatformModelView['prices'][number]) =>
                            new Date(p.effectiveAt).toLocaleString(),
                        },
                      ]}
                    />
                    <Form
                      name="model-price"
                      form={priceForm}
                      layout="vertical"
                      onFinish={(values) => void savePrice(values)}
                    >
                      {platform.kind === 'text' ? (
                        <div className="price-form-grid">
                          {[
                            ['inputPerMillion', '每百万输入 Token 积分'],
                            ['cachedInputPerMillion', '每百万缓存输入 Token 积分'],
                            ['outputPerMillion', '每百万输出 Token 积分'],
                          ].map(([field, label]) => (
                            <Form.Item
                              key={field}
                              name={field}
                              label={label}
                              extra="支持两位小数；0 表示该项免费。"
                              rules={[creditInputRule()]}
                            >
                              <Input inputMode="decimal" />
                            </Form.Item>
                          ))}
                        </div>
                      ) : (
                        <>
                          {platform.prices[0]?.creditRates.kind === 'image-generation' &&
                            platform.prices[0].creditRates.schemaVersion === 1 && (
                              <Alert
                                type="info"
                                message="请设置新的每张图片积分。保存后使用按张计费，历史规格价格仍可查看。"
                              />
                            )}
                          <Form.Item
                            name="creditsPerImage"
                            label="每张图片积分"
                            rules={[creditInputRule()]}
                            extra="支持两位小数，0 表示免费。按成功张数计费，文生图与参考图同价。"
                          >
                            <Input inputMode="decimal" suffix="积分 / 张" />
                          </Form.Item>
                        </>
                      )}
                      <Form.Item
                        name="effectiveAt"
                        label="生效时间（留空立即生效，按当前时区输入）"
                      >
                        <Input type="datetime-local" />
                      </Form.Item>
                      <Button
                        aria-label="追加价格版本"
                        aria-busy={busy}
                        type="primary"
                        htmlType="submit"
                        loading={busy}
                      >
                        追加价格版本
                      </Button>
                    </Form>
                  </div>
                ),
              },
            ]}
          />
        </Modal>
      )}
      <Modal
        title={channelModal === 'create' ? '新增渠道' : '编辑渠道'}
        open={Boolean(channelModal)}
        footer={null}
        forceRender
        onCancel={() => {
          if (!busy) {
            setChannelModal(undefined);
            channelForm.resetFields();
          }
        }}
      >
        <Form
          name="channel-config"
          form={channelForm}
          layout="vertical"
          onFinish={(values) => void saveChannel(values)}
        >
          <Form.Item name="name" label="渠道名称" rules={[{ required: true }]}>
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item
            name="baseUrl"
            label="渠道 API 地址"
            extra="填写公网 HTTPS 地址；根地址自动补 /v1，也可填写完整 API 前缀。"
            rules={[{ required: true }]}
          >
            <Input placeholder="https://api.example.com/v1" />
          </Form.Item>
          <Form.Item
            name="apiKey"
            label="API 密钥"
            extra={
              channelModal === 'create'
                ? '仅保存加密密文，保存后不会回显。'
                : '留空保留现有密钥；填写新值即轮换。'
            }
            rules={[{ required: channelModal === 'create' }]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="timeoutMs"
            label="请求超时（毫秒）"
            rules={[{ required: true }]}
            extra="目录、图片等请求使用此总时限；文本流分别判断连接、空闲与生成进度。"
          >
            <InputNumber min={1000} max={180000} />
          </Form.Item>
          <Form.Item name="enabled" label="启用渠道" valuePropName="checked">
            <Switch aria-label="启用渠道" />
          </Form.Item>
          <Button
            aria-label="保存渠道"
            type="primary"
            htmlType="submit"
            loading={busy && Boolean(channelModal)}
          >
            保存渠道
          </Button>
        </Form>
      </Modal>
      <Modal
        title="上游模型配置"
        width={modelProtocol === 'images_generations' ? 1000 : 640}
        className="upstream-settings-modal"
        open={Boolean(modelModal)}
        footer={null}
        forceRender
        onCancel={() => {
          if (!busy) setModelModal(undefined);
        }}
      >
        <Form
          name="upstream-model"
          form={modelForm}
          layout="vertical"
          onFinish={(values) => void saveModel(values)}
        >
          <Form.Item label="上游模型标识" name="upstreamId" rules={[{ required: true }]}>
            <Input maxLength={200} disabled={modelModal !== 'create'} />
          </Form.Item>
          <Form.Item label="模型协议与能力" name="protocol" rules={[{ required: true }]}>
            <Select options={protocolOptions} />
          </Form.Item>
          <Form.Item
            label="参考图传输方式"
            name="imageInput"
            rules={[{ required: true }]}
            extra="按渠道实际支持情况配置。自动模式优先公开 CDN，否则发送 Base64；图片生成有参考图时调用 /images/edits。"
          >
            <Select
              options={[
                { value: 'none', label: '不支持图片输入' },
                { value: 'auto', label: '自动：CDN URL / Base64（JSON）' },
                { value: 'base64', label: 'Base64（JSON）' },
                { value: 'multipart', label: '文件表单（仅图片编辑）' },
              ]}
            />
          </Form.Item>
          <Form.Item label="最多参考图数量" name="maxReferenceImages" rules={[{ required: true }]}>
            <InputNumber min={1} max={REFERENCE_MAX_FILES} precision={0} />
          </Form.Item>
          {modelProtocol === 'images_generations' && <ImageSizeFields />}
          {modelProtocol === 'chat_completions' && (
            <p className="settings-note">
              支持图片输入的文本模型可进行看图问答，费用按上游实际 Token 用量结算。
            </p>
          )}
          <Form.Item label="启用上游模型" name="enabled" valuePropName="checked">
            <Switch aria-label="启用上游模型" />
          </Form.Item>
          <Button
            aria-label="保存模型配置"
            type="primary"
            htmlType="submit"
            loading={busy && Boolean(modelModal)}
          >
            保存模型配置
          </Button>
        </Form>
      </Modal>
      <Modal
        title="新增平台模型"
        open={platformModal}
        footer={null}
        forceRender
        onCancel={() => {
          if (!busy) setPlatformModal(false);
        }}
      >
        <Form
          form={platformForm}
          name="platform-model"
          layout="vertical"
          initialValues={{ kind: 'text' }}
          onFinish={(values) =>
            void run(async () => {
              const result = await api<PlatformModelView>('/admin/models', 'POST', values);
              await reload();
              choosePlatform(result.id);
              setPlatformModal(false);
              setNotice('平台模型已创建，默认为禁用。');
            })
          }
        >
          <Form.Item label="平台模型名称" name="name" rules={[{ required: true }]}>
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item
            label="平台调用标识"
            name="slug"
            rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{1,99}$/ }]}
          >
            <Input placeholder="hotel-text" />
          </Form.Item>
          <Form.Item label="平台模型能力" name="kind" rules={[{ required: true }]}>
            <Select options={kindOptions} />
          </Form.Item>
          <Button
            aria-label="创建平台模型"
            htmlType="submit"
            type="primary"
            loading={busy && platformModal}
          >
            创建平台模型
          </Button>
        </Form>
      </Modal>
      <Modal
        title={`连接测试 · ${testTarget?.upstreamId ?? ''}`}
        open={Boolean(testTarget)}
        footer={null}
        forceRender
        onCancel={() => {
          if (!busy) {
            setTestTarget(undefined);
          }
        }}
      >
        <Alert
          type="warning"
          message="测试会调用真实上游，可能产生费用"
          description="文本使用流式响应，沿用模型默认思考设置及输出上限，思考可能需要较长时间；图片请求 1 张 1024×1024、low 质量。费用由渠道账户承担；此处只校验响应，不保存生成素材，不会自动重试。"
        />
        {testResult && (
          <Alert
            style={{ marginTop: 12 }}
            type={testResult.success ? 'success' : 'error'}
            message={`${testResult.message}（${testResult.elapsedMs} ms）`}
          />
        )}
        {error && <Alert type="error" showIcon message={error} />}
        <Button
          type="primary"
          loading={busy}
          onClick={() => testTarget && void testConnection(testTarget)}
        >
          重新测试
        </Button>
      </Modal>
    </>
  );
}
