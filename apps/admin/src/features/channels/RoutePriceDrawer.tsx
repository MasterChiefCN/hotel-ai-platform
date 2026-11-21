import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Select, Space, Switch, Table, Tabs } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  ChannelDetail,
  CreditRates,
  PlatformModelView,
} from '../../../../../packages/contracts/src/channels';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

type PlatformRouteRow = PlatformModelView['routes'][number];
type PlatformPriceRow = PlatformModelView['prices'][number];

function formatRatesSummary(rates: CreditRates) {
  if (rates.kind === 'image-generation') {
    if (rates.schemaVersion === 2) return `${rates.creditsPerImage} 积分/张`;
    return `${rates.images.map((item) => `${item.size}: ${item.credits}`).join(' / ')}（旧版）`;
  }
  return `输入 ${rates.inputPerMillion} / 缓存输入 ${rates.cachedInputPerMillion} / 输出 ${rates.outputPerMillion}`;
}

export function RoutePriceDrawer({
  platform,
  channels,
  onClose,
  onRefresh,
}: {
  platform: PlatformModelView | null;
  channels: ChannelDetail[];
  onClose(): void;
  onRefresh(): Promise<void>;
}) {
  const [drawerTab, setDrawerTab] = useState<'routes' | 'prices'>('routes');
  const [selectedChannelId, setSelectedChannelId] = useState<string>();
  const [providerModelId, setProviderModelId] = useState<string>();
  const [priority, setPriority] = useState<number>(100);
  const [routeEnabled, setRouteEnabled] = useState(true);

  const [creditsPerImage, setCreditsPerImage] = useState('12.00');
  const [inputPerMillion, setInputPerMillion] = useState('10.00');
  const [cachedInputPerMillion, setCachedInputPerMillion] = useState('2.50');
  const [outputPerMillion, setOutputPerMillion] = useState('30.00');
  const [effectiveInput, setEffectiveInput] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const platformId = platform?.id ?? null;

  useEffect(() => {
    if (!platformId) return;
    setDrawerTab('routes');
    setSelectedChannelId(undefined);
    setProviderModelId(undefined);
    setPriority(100);
    setRouteEnabled(true);
    setError('');
  }, [platformId]);

  useEffect(() => {
    if (!platform) return;
    const latest = platform.prices[0]?.creditRates;
    if (latest?.kind === 'image-generation' && latest.schemaVersion === 2) {
      setCreditsPerImage(latest.creditsPerImage);
    } else if (latest?.kind === 'text') {
      setInputPerMillion(latest.inputPerMillion);
      setCachedInputPerMillion(latest.cachedInputPerMillion);
      setOutputPerMillion(latest.outputPerMillion);
    } else {
      setCreditsPerImage('12.00');
      setInputPerMillion('10.00');
      setCachedInputPerMillion('2.50');
      setOutputPerMillion('30.00');
    }
    setEffectiveInput('');
  }, [platform]);

  const channelOptions = useMemo(() => {
    if (!platform) return [];
    const expectedProtocol = platform.kind === 'text' ? 'chat_completions' : 'images_generations';
    return channels
      .filter((ch) =>
        ch.models.some(
          (m) => m.protocol === expectedProtocol && m.capabilities.includes(platform.kind),
        ),
      )
      .map((ch) => ({ value: ch.id, label: ch.name }));
  }, [channels, platform]);

  const candidateModels = useMemo(() => {
    if (!platform) return [];
    const expectedProtocol = platform.kind === 'text' ? 'chat_completions' : 'images_generations';
    const targetChannel = selectedChannelId
      ? channels.find((c) => c.id === selectedChannelId)
      : undefined;
    if (!targetChannel) return [];
    return targetChannel.models
      .filter((m) => m.protocol === expectedProtocol && m.capabilities.includes(platform.kind))
      .map((m) => ({ value: m.id, label: m.upstreamId }));
  }, [channels, platform, selectedChannelId]);

  async function saveRoute() {
    if (!platform || !providerModelId) {
      setError('请选择要绑定的上游模型');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(`/admin/models/${platform.id}/routes`, 'POST', {
        providerModelId,
        priority,
        enabled: routeEnabled,
      });
      toast.success('路由已保存。');
      setProviderModelId(undefined);
      await onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleExistingRoute(
    routeModelId: string,
    routePriority: number,
    nextEnabled: boolean,
  ) {
    if (!platform) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/models/${platform.id}/routes`, 'POST', {
        providerModelId: routeModelId,
        priority: routePriority,
        enabled: nextEnabled,
      });
      toast.success(nextEnabled ? '路由已启用' : '路由已停用');
      await onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteRoute(routeId: string) {
    if (!platform) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/models/${platform.id}/routes/${routeId}`, 'DELETE');
      toast.success('路由已移除');
      await onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function appendPrice() {
    if (!platform) return;
    setBusy(true);
    setError('');
    try {
      const trimmedEffective = effectiveInput.trim();
      const parsedMs = trimmedEffective ? new Date(`${trimmedEffective}:00+08:00`).getTime() : NaN;
      if (trimmedEffective && !Number.isFinite(parsedMs)) {
        throw new Error('请输入有效的生效时间');
      }
      const effectiveAt = trimmedEffective
        ? new Date(parsedMs).toISOString()
        : new Date().toISOString();

      const creditRates: CreditRates =
        platform.kind === 'image-generation'
          ? {
              schemaVersion: 2,
              kind: 'image-generation',
              creditsPerImage: creditsPerImage.trim(),
            }
          : {
              schemaVersion: 1,
              kind: 'text',
              inputPerMillion: inputPerMillion.trim(),
              cachedInputPerMillion: cachedInputPerMillion.trim(),
              outputPerMillion: outputPerMillion.trim(),
            };

      await api(`/admin/models/${platform.id}/prices`, 'POST', {
        creditRates,
        effectiveAt,
      });
      toast.success('新的价格版本已追加，历史版本保持不变。');
      await onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkDrawer
      open={Boolean(platform)}
      title={platform ? `路由与价格 · ${platform.name}` : '路由与价格'}
      width={880}
      className="model-settings-drawer"
      busy={busy}
      onClose={onClose}
      footer={
        <Button type="primary" disabled={busy} onClick={onClose}>
          完成
        </Button>
      }
    >
      {platform && (
        <Space direction="vertical" size={14} className="module-stack">
          {error && <Alert type="error" showIcon message={error} />}

          <Tabs
            activeKey={drawerTab}
            onChange={(key) => setDrawerTab(key === 'prices' ? 'prices' : 'routes')}
            items={[
              {
                key: 'routes',
                label: '上游路由',
                children: (
                  <section className="dialog-section">
                    <h3>上游路由配置</h3>
                    <p className="dialog-description">
                      将平台逻辑模型映射到一个或多个可用渠道模型，按优先级数字从小到大调度。
                    </p>
                    <div className="route-form-grid">
                      <div className="field-block">
                        <label htmlFor="route-channel-select">选择路由渠道</label>
                        <Select
                          id="route-channel-select"
                          placeholder="请选择渠道"
                          value={selectedChannelId}
                          disabled={busy}
                          options={channelOptions}
                          onChange={(val) => {
                            setSelectedChannelId(val);
                            setProviderModelId(undefined);
                          }}
                        />
                      </div>
                      <div className="field-block">
                        <label htmlFor="route-provider-model-select">路由上游模型</label>
                        <Select
                          id="route-provider-model-select"
                          placeholder="请选择匹配能力与协议的模型"
                          value={providerModelId}
                          disabled={busy || !selectedChannelId}
                          options={candidateModels}
                          onChange={setProviderModelId}
                        />
                      </div>
                      <div className="field-block">
                        <label htmlFor="route-priority-input">路由优先级</label>
                        <InputNumber
                          id="route-priority-input"
                          min={0}
                          max={10000}
                          precision={0}
                          value={priority}
                          disabled={busy}
                          onChange={(v) => setPriority(typeof v === 'number' ? v : 100)}
                        />
                      </div>
                      <div className="field-block">
                        <label htmlFor="route-enabled-switch">启用此路由</label>
                        <Switch
                          id="route-enabled-switch"
                          aria-label="启用路由"
                          checked={routeEnabled}
                          disabled={busy}
                          onChange={setRouteEnabled}
                        />
                      </div>
                    </div>
                    <div style={{ marginBottom: 14 }}>
                      <Button disabled={busy || !providerModelId} onClick={() => void saveRoute()}>
                        保存路由
                      </Button>
                    </div>

                    <Table<PlatformRouteRow>
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={platform.routes}
                      locale={{ emptyText: '暂未绑定上游路由' }}
                      columns={[
                        { title: '渠道', dataIndex: 'providerName', key: 'providerName' },
                        {
                          title: '上游模型',
                          dataIndex: 'upstreamId',
                          key: 'upstreamId',
                          render: (v: string) => <span className="code-text">{v}</span>,
                        },
                        { title: '优先级', dataIndex: 'priority', key: 'priority', width: 90 },
                        {
                          title: '调度状态',
                          key: 'usable',
                          width: 120,
                          render: (_, r) => (
                            <StatusBadge
                              tone={r.usable ? 'success' : r.enabled ? 'warning' : 'neutral'}
                            >
                              {r.usable ? '可调度' : r.enabled ? '上游不可用' : '已停用'}
                            </StatusBadge>
                          ),
                        },
                        {
                          title: '操作',
                          key: 'actions',
                          width: 160,
                          render: (_, r) => (
                            <Space size={8}>
                              <Button
                                size="small"
                                disabled={busy}
                                onClick={() =>
                                  void toggleExistingRoute(
                                    r.providerModelId,
                                    r.priority,
                                    !r.enabled,
                                  )
                                }
                              >
                                {r.enabled ? '停用' : '启用'}
                              </Button>
                              <Button
                                size="small"
                                danger
                                disabled={busy}
                                onClick={() => void deleteRoute(r.id)}
                              >
                                移除
                              </Button>
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </section>
                ),
              },
              {
                key: 'prices',
                label: '积分价格',
                children: (
                  <section className="dialog-section">
                    <h3>积分价格版本</h3>
                    <p className="dialog-description">
                      价格版本按时间只增不改；进行中的请求继续锁定提交时的价格版本。
                    </p>
                    <Form layout="vertical" component="div">
                      {platform.kind === 'image-generation' ? (
                        <div className="price-form-grid">
                          <Form.Item label="每张图片积分">
                            <Input
                              aria-label="每张图片积分"
                              placeholder="如 12.00（支持 0 或最多两位小数）"
                              value={creditsPerImage}
                              disabled={busy}
                              onChange={(e) => setCreditsPerImage(e.target.value)}
                            />
                          </Form.Item>
                          <Form.Item label="生效时间（留空立即生效，按北京时间输入）">
                            <Input
                              type="datetime-local"
                              aria-label="生效时间（北京时间）"
                              value={effectiveInput}
                              disabled={busy}
                              onChange={(e) => setEffectiveInput(e.target.value)}
                            />
                          </Form.Item>
                        </div>
                      ) : (
                        <div className="price-form-grid">
                          <Form.Item label="每百万输入 Token 积分">
                            <Input
                              aria-label="每百万输入 Token 积分"
                              value={inputPerMillion}
                              disabled={busy}
                              onChange={(e) => setInputPerMillion(e.target.value)}
                            />
                          </Form.Item>
                          <Form.Item label="每百万缓存输入 Token 积分">
                            <Input
                              aria-label="每百万缓存输入 Token 积分"
                              value={cachedInputPerMillion}
                              disabled={busy}
                              onChange={(e) => setCachedInputPerMillion(e.target.value)}
                            />
                          </Form.Item>
                          <Form.Item label="每百万输出 Token 积分">
                            <Input
                              aria-label="每百万输出 Token 积分"
                              value={outputPerMillion}
                              disabled={busy}
                              onChange={(e) => setOutputPerMillion(e.target.value)}
                            />
                          </Form.Item>
                          <Form.Item label="生效时间（留空立即生效，按北京时间输入）">
                            <Input
                              type="datetime-local"
                              aria-label="生效时间（北京时间）"
                              value={effectiveInput}
                              disabled={busy}
                              onChange={(e) => setEffectiveInput(e.target.value)}
                            />
                          </Form.Item>
                        </div>
                      )}
                      <Button
                        type="primary"
                        aria-label="追加价格版本"
                        loading={busy}
                        aria-busy={busy}
                        disabled={busy}
                        onClick={() => void appendPrice()}
                      >
                        追加价格版本
                      </Button>
                    </Form>

                    <Table<PlatformPriceRow>
                      style={{ marginTop: 14 }}
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={platform.prices}
                      locale={{ emptyText: '尚未设置价格版本' }}
                      columns={[
                        {
                          title: '版本',
                          dataIndex: 'version',
                          key: 'version',
                          width: 80,
                          render: (v: number) => `V${v}`,
                        },
                        {
                          title: '费率规则',
                          key: 'rates',
                          render: (_, p) => formatRatesSummary(p.creditRates),
                        },
                        {
                          title: '生效时间',
                          dataIndex: 'effectiveAt',
                          key: 'effectiveAt',
                          width: 170,
                          render: (v: string) => formatBeijingTime(v),
                        },
                      ]}
                    />
                  </section>
                ),
              },
            ]}
          />
        </Space>
      )}
    </WorkDrawer>
  );
}
