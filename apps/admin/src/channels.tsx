import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Typography,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import { Icon, PageHeading, SectionHeading, StatusTag } from './ui';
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
  imageTokenBudget: number;
};
type PriceForm = {
  inputPerMillion: string;
  cachedInputPerMillion: string;
  outputPerMillion: string;
  images: { size: string; quality: string; credits: string; editCredits?: string }[];
  effectiveAt?: string;
};
const priceSummary = (r: CreditRates) =>
  r.kind === 'text'
    ? `每百万 Token：输入 ${r.inputPerMillion}，缓存输入 ${r.cachedInputPerMillion}，输出 ${r.outputPerMillion} 积分`
    : r.images
        .map(
          (x) =>
            `${x.size} / ${x.quality}：文生图 ${x.credits}${x.editCredits !== undefined ? `，参考图 ${x.editCredits}` : ''} 积分/张`,
        )
        .join('；');

export default function Channels() {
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
  const [platformModal, setPlatformModal] = useState(false);
  const [testTarget, setTestTarget] = useState<UpstreamModelView>();
  const [testResult, setTestResult] = useState<ConnectionTestResult>();
  const [channelForm] = Form.useForm<ChannelForm>();
  const [modelForm] = Form.useForm<ModelForm>();
  const [platformForm] = Form.useForm<{ slug: string; name: string; kind: ModelKind }>();
  const [testForm] = Form.useForm<{ acknowledgeCost: boolean; currentPassword: string }>();
  const [routeForm] = Form.useForm<{
    providerModelId: string;
    priority: number;
    enabled: boolean;
  }>();
  const [priceForm] = Form.useForm<PriceForm>();
  const platform = models.find((m) => m.id === platformId);
  async function reload(id = selectedId) {
    const [nextChannels, nextModels] = await Promise.all([
      api<ChannelView[]>('/admin/channels'),
      api<PlatformModelView[]>('/admin/models'),
    ]);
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
            maxReferenceImages: 4,
            imageTokenBudget: 0,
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
      if (!editing || values.apiKey || values.baseUrl !== editing.baseUrl) {
        try {
          const synced = await api<ChannelDetail>(`/admin/channels/${result.id}/sync`, 'POST', {
            configurationVersion: result.configurationVersion,
          });
          setDetail(synced);
          setNotice('渠道已保存，模型已拉取，请确认同步差异。');
        } catch (e) {
          setError(`渠道已保存；${messageOf(e)}`);
        }
      } else setNotice('渠道配置已保存。');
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
            images:
              latest?.kind === 'image-generation'
                ? latest.images
                : [{ size: '1024x1024', quality: 'low', credits: '0' }],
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
              schemaVersion: 1,
              kind: 'image-generation',
              images: values.images.map((item) => ({
                ...item,
                editCredits: item.editCredits?.trim() || undefined,
              })),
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
                <Popconfirm
                  title="归档后该渠道和路由将停用，历史记录保留"
                  onConfirm={() =>
                    run(async () => {
                      await api(`/admin/channels/${detail.id}`, 'DELETE', {
                        configurationVersion: detail.configurationVersion,
                      });
                      await reload();
                      setNotice('渠道已归档。');
                    })
                  }
                >
                  <Button danger disabled={busy}>
                    归档渠道
                  </Button>
                </Popconfirm>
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
                  label: '最后确认同步',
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
                      setDetail(
                        await api<ChannelDetail>(`/admin/channels/${detail.id}/sync`, 'POST', {
                          configurationVersion: detail.configurationVersion,
                        }),
                      );
                      setNotice('已拉取，请检查并确认同步差异。');
                    })
                  }
                >
                  拉取模型
                </Button>
                <Button disabled={busy} onClick={() => editModel('create')}>
                  手动添加模型
                </Button>
              </Space>
            )}
            {detail.syncPreview && (
              <Card size="small" title="待确认的同步差异">
                <Typography.Paragraph>
                  新增 {detail.syncPreview.added.length}，移除 {detail.syncPreview.missing.length}
                  ，重新出现 {detail.syncPreview.restored.length}，已有{' '}
                  {detail.syncPreview.unchanged}
                  。新增模型默认禁用，能力需人工配置；移除模型及其路由停用，历史保留。手动添加的别名不会因未列出而停用。
                </Typography.Paragraph>
                <Typography.Paragraph style={{ maxHeight: 160, overflow: 'auto' }}>
                  新增：{detail.syncPreview.added.join('、') || '无'}
                  <br />
                  移除：{detail.syncPreview.missing.join('、') || '无'}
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
                          `/admin/channels/${detail.id}/sync/apply`,
                          'POST',
                          { configurationVersion: detail.configurationVersion },
                        ),
                      );
                      await reload();
                      setNotice('同步已确认。');
                    })
                  }
                >
                  确认同步差异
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
                          onClick={() => {
                            testForm.resetFields();
                            setTestResult(undefined);
                            setTestTarget(m);
                          }}
                        >
                          测试连接
                        </Button>
                      </Space>
                    ),
                },
              ]}
            />
            <p className="settings-note">
              连接测试将消耗渠道额度，执行前需确认费用并验证管理员密码。
            </p>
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
        description="点击对应模型的“路由与价格”，配置可用渠道及已生效价格后再启用，用户即可在生成工作台中选择。"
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
      <PageHeading
        title="渠道与模型"
        description="连接模型渠道，管理上游目录、路由与积分价格。"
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
        items={[
          { key: 'channels', label: '渠道与上游模型', children: channelContent },
          { key: 'models', label: '平台模型与价格', children: platformContent },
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
                            <Popconfirm
                              title="确认移除此路由？"
                              onConfirm={() =>
                                run(async () => {
                                  await api(
                                    `/admin/models/${platform.id}/routes/${r.id}`,
                                    'DELETE',
                                  );
                                  await reload();
                                })
                              }
                            >
                              <Button danger disabled={busy}>
                                移除路由
                              </Button>
                            </Popconfirm>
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
                              rules={[{ required: true, pattern: /^(0|[1-9][0-9]{0,23})$/ }]}
                            >
                              <Input inputMode="numeric" />
                            </Form.Item>
                          ))}
                        </div>
                      ) : (
                        <Form.List name="images">
                          {(fields, { add, remove }) => (
                            <>
                              {fields.map((field) => (
                                <div key={field.key} className="image-price-row">
                                  <Form.Item
                                    name={[field.name, 'size']}
                                    label="图片尺寸"
                                    rules={[{ required: true }]}
                                  >
                                    <Select
                                      style={{ width: '100%' }}
                                      options={['auto', '1024x1024', '1024x1536', '1536x1024'].map(
                                        (value) => ({ value }),
                                      )}
                                    />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, 'quality']}
                                    label="图片质量"
                                    rules={[{ required: true }]}
                                  >
                                    <Select
                                      style={{ width: '100%' }}
                                      options={['auto', 'low', 'medium', 'high'].map((value) => ({
                                        value,
                                      }))}
                                    />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, 'credits']}
                                    label="每张图片积分"
                                    rules={[{ required: true, pattern: /^(0|[1-9][0-9]{0,23})$/ }]}
                                  >
                                    <Input inputMode="numeric" />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, 'editCredits']}
                                    label="参考图生成积分（可选）"
                                    rules={[
                                      {
                                        pattern: /^(0|[1-9][0-9]{0,23})$/,
                                        message: '填写非负整数，留空不支持参考图生成',
                                      },
                                    ]}
                                  >
                                    <Input inputMode="numeric" placeholder="留空不支持参考图" />
                                  </Form.Item>
                                  <Button onClick={() => remove(field.name)}>移除此规格</Button>
                                </div>
                              ))}
                              <Button
                                className="image-spec-add"
                                onClick={() =>
                                  add({ size: '1024x1024', quality: 'low', credits: '0' })
                                }
                              >
                                添加图片规格
                              </Button>
                            </>
                          )}
                        </Form.List>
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
          <Form.Item name="timeoutMs" label="请求超时（毫秒）" rules={[{ required: true }]}>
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
            <InputNumber min={1} max={4} precision={0} />
          </Form.Item>
          <Form.Item
            label="每张参考图输入 Token 预算"
            name="imageTokenBudget"
            rules={[{ required: true }]}
            extra="支持看图的文本模型必须配置大于 0 的保守预算，按渠道模型与允许的图片尺寸确定；实际按上游 usage 结算。图片生成按参考图价格计费，此项可为 0。"
          >
            <InputNumber min={0} max={1000000} precision={0} />
          </Form.Item>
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
            testForm.resetFields();
          }
        }}
      >
        <Alert
          type="warning"
          message="测试会调用真实上游，可能产生费用"
          description="文本最多请求 16 个输出 Token；图片请求 1 张 1024×1024、low 质量。费用由渠道账户承担；此处只校验响应，不保存生成素材，不会自动重试。"
        />
        {testResult && (
          <Alert
            style={{ marginTop: 12 }}
            type={testResult.success ? 'success' : 'error'}
            message={`${testResult.message}（${testResult.elapsedMs} ms）`}
          />
        )}
        <Form
          form={testForm}
          name="connection-test"
          layout="vertical"
          onFinish={(values) =>
            void run(async () => {
              if (!detail || !testTarget) return;
              setTestResult(
                await api<ConnectionTestResult>(`/admin/channels/${detail.id}/test`, 'POST', {
                  ...values,
                  providerModelId: testTarget.id,
                }),
              );
              testForm.setFieldValue('currentPassword', '');
            })
          }
        >
          <Form.Item
            name="acknowledgeCost"
            valuePropName="checked"
            rules={[
              {
                validator: (_, value) =>
                  value === true ? Promise.resolve() : Promise.reject(new Error('请确认测试费用')),
              },
            ]}
          >
            <Checkbox>我确认使用渠道额度进行测试</Checkbox>
          </Form.Item>
          <Form.Item name="currentPassword" label="测试操作确认密码" rules={[{ required: true }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button
            aria-label="执行连接测试"
            htmlType="submit"
            type="primary"
            loading={busy && Boolean(testTarget)}
          >
            执行连接测试
          </Button>
        </Form>
      </Modal>
    </>
  );
}
