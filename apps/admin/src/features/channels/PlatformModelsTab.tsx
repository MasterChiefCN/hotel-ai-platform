import { useMemo, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Space, Switch, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  ChannelDetail,
  CreditRates,
  PlatformModelKind,
  PlatformModelView,
} from '../../../../../packages/contracts/src/channels';
import type { GlobalGenerationSettings } from '../../../../../packages/contracts/src/generation';
import { FilterBar } from '../../design-system/components/FilterBar';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { toast } from '../../shared/toast';
import { RoutePriceDrawer } from './RoutePriceDrawer';

function priceSummary(rates: CreditRates | null): string {
  if (!rates) return '未定价';
  if (rates.kind === 'image-generation') {
    return rates.schemaVersion === 2 ? `${rates.creditsPerImage} 积分 / 张` : '待设置按张价格';
  }
  return `入 ${rates.inputPerMillion} / 缓 ${rates.cachedInputPerMillion} / 出 ${rates.outputPerMillion}`;
}

export function PlatformModelsTab({
  models,
  channels,
  globalSettings,
  onRefresh,
}: {
  models: PlatformModelView[];
  channels: ChannelDetail[];
  globalSettings?: GlobalGenerationSettings;
  onRefresh(): Promise<void>;
}) {
  const [kindFilter, setKindFilter] = useState<'ALL' | PlatformModelKind>('ALL');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<PlatformModelKind>('text');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drawerModelId, setDrawerModelId] = useState<string | null>(null);

  const activePlatform = useMemo(
    () => models.find((m) => m.id === drawerModelId) ?? null,
    [models, drawerModelId],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return models.filter((m) => {
      if (kindFilter !== 'ALL' && m.kind !== kindFilter) return false;
      if (!term) return true;
      return `${m.name} ${m.slug}`.toLowerCase().includes(term);
    });
  }, [models, kindFilter, search]);

  function isGlobalDefault(model: PlatformModelView): boolean {
    if (!globalSettings) return false;
    if (model.kind === 'text') return globalSettings.textModelId === model.id;
    if (model.kind === 'image-generation') return globalSettings.imageModelId === model.id;
    return globalSettings.videoModelId === model.id;
  }

  async function createModel() {
    setBusy(true);
    setError('');
    try {
      const created = await api<{ id: string }>('/admin/models', 'POST', {
        slug: slug.trim(),
        name: name.trim(),
        kind,
      });
      toast.success(`已创建平台模型「${name.trim()}」`);
      setCreateOpen(false);
      setSlug('');
      setName('');
      await onRefresh();
      setDrawerModelId(created.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(model: PlatformModelView, enabled: boolean) {
    setBusy(true);
    try {
      await api(`/admin/models/${model.id}`, 'PATCH', { enabled });
      toast.success(
        enabled ? `已启用平台模型「${model.name}」` : `已停用平台模型「${model.name}」`,
      );
      await onRefresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function setAsGlobalDefault(model: PlatformModelView) {
    setBusy(true);
    try {
      const latest = await api<GlobalGenerationSettings>('/admin/generation-settings');
      await api('/admin/generation-settings', 'PATCH', {
        revision: latest.revision,
        textModelId: model.kind === 'text' ? model.id : latest.textModelId,
        imageModelId: model.kind === 'image-generation' ? model.id : latest.imageModelId,
        videoModelId: model.kind === 'video-generation' ? model.id : (latest.videoModelId ?? null),
        limits: latest.limits,
      });
      toast.success(`已将「${model.name}」设为全平台默认`);
      await onRefresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel-surface list-panel">
      <FilterBar
        title="平台模型与积分定价"
        count={filtered.length}
        pills={[
          { key: 'ALL', label: '全部', count: models.length },
          { key: 'text', label: '文本模型', count: models.filter((m) => m.kind === 'text').length },
          {
            key: 'image-generation',
            label: '图片模型',
            count: models.filter((m) => m.kind === 'image-generation').length,
          },
          {
            key: 'video-generation',
            label: '视频模型',
            count: models.filter((m) => m.kind === 'video-generation').length,
          },
        ]}
        activePill={kindFilter}
        onPillChange={(k) => setKindFilter(k as 'ALL' | PlatformModelKind)}
        controls={
          <Space size={8} wrap>
            <Input
              aria-label="筛选平台模型"
              placeholder="按名称或标识筛选…"
              prefix={<Icon name="search" size={15} />}
              allowClear
              style={{ width: 220 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button
              type="primary"
              icon={<Icon name="plus" size={14} />}
              onClick={() => {
                setError('');
                setCreateOpen(true);
              }}
            >
              新增平台模型
            </Button>
          </Space>
        }
      />

      <Table<PlatformModelView>
        rowKey="id"
        dataSource={filtered}
        pagination={false}
        locale={{ emptyText: '尚无平台模型，请点击右上角「新增平台模型」' }}
        columns={[
          {
            title: '模型名称',
            key: 'name',
            render: (_, m) => (
              <div>
                <Space size={6} wrap>
                  <strong>{m.name}</strong>
                  {isGlobalDefault(m) && <StatusBadge tone="success">全平台默认</StatusBadge>}
                </Space>
                <div className="code-text settings-note">{m.slug}</div>
              </div>
            ),
          },
          {
            title: '能力类型',
            dataIndex: 'kind',
            key: 'kind',
            width: 110,
            render: (k: PlatformModelKind) => (
              <StatusBadge tone="neutral">
                {k === 'text' ? '文本对话' : k === 'video-generation' ? '视频生成' : '图片生成'}
              </StatusBadge>
            ),
          },
          {
            title: '主备路由链路',
            key: 'routes',
            render: (_, m) => {
              if (m.routes.length === 0) {
                return <StatusBadge tone="warning">暂未绑定路由</StatusBadge>;
              }
              const sorted = [...m.routes].sort((a, b) => a.priority - b.priority);
              return (
                <div className="route-chain-list">
                  {sorted.map((r) => (
                    <div key={r.id} className="route-chain-item">
                      <span className="route-priority">#{r.priority}</span>
                      <StatusBadge tone={r.usable ? 'success' : r.enabled ? 'warning' : 'neutral'}>
                        {r.providerName} → <span className="code-text">{r.upstreamId}</span>
                      </StatusBadge>
                    </div>
                  ))}
                </div>
              );
            },
          },
          {
            title: '当前价格',
            key: 'price',
            render: (_, m) =>
              m.kind === 'video-generation' ? '按视频工具定价' : priceSummary(m.creditRates),
          },
          {
            title: '启用',
            key: 'enabled',
            width: 90,
            render: (_, m) => (
              <Switch
                aria-label={`启用平台模型 ${m.name}`}
                checked={m.enabled}
                disabled={busy}
                onChange={(checked) => void toggleEnabled(m, checked)}
              />
            ),
          },
          {
            title: '配置',
            key: 'actions',
            width: 210,
            render: (_, m) => (
              <Space size={6} wrap>
                <Button
                  size="small"
                  aria-label={`${m.kind === 'video-generation' ? '路由设置' : '路由与价格'} ${m.name}`}
                  onClick={() => setDrawerModelId(m.id)}
                >
                  {m.kind === 'video-generation' ? '路由设置' : '路由与价格'}
                </Button>
                {!isGlobalDefault(m) && m.enabled && (
                  <Button size="small" disabled={busy} onClick={() => void setAsGlobalDefault(m)}>
                    设为默认
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="新增平台模型"
        open={createOpen}
        onCancel={() => {
          if (!busy) setCreateOpen(false);
        }}
        onOk={() => void createModel()}
        okText="创建平台模型"
        confirmLoading={busy}
        destroyOnHidden
      >
        {error && <Alert type="error" showIcon message={error} />}
        <Form layout="vertical" component="div" style={{ marginTop: 12 }}>
          <Form.Item label="平台模型名称" required>
            <Input
              aria-label="平台模型名称"
              placeholder="如 酒店全案主模型"
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="平台调用标识" required extra="仅允许小写字母、数字和短横线，以字母开头">
            <Input
              aria-label="平台调用标识"
              placeholder="如 hotel-writer-pro"
              value={slug}
              disabled={busy}
              onChange={(e) => setSlug(e.target.value)}
            />
          </Form.Item>
          <Form.Item
            label="平台模型能力"
            htmlFor="platform-model-kind"
            required
            style={{ marginBottom: 0 }}
          >
            <Select
              id="platform-model-kind"
              value={kind}
              disabled={busy}
              options={[
                { value: 'text', label: '文本对话' },
                { value: 'image-generation', label: '图片生成' },
                { value: 'video-generation', label: '视频生成' },
              ]}
              onChange={setKind}
            />
          </Form.Item>
        </Form>
      </Modal>

      <RoutePriceDrawer
        platform={activePlatform}
        channels={channels}
        onClose={() => setDrawerModelId(null)}
        onRefresh={onRefresh}
      />
    </div>
  );
}
