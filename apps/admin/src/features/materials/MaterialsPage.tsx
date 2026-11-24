import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Modal, Select, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  materialQuotaSourceLabels,
  storageSize,
  type MaterialSettingsView,
  type MaterialUsagePage,
} from '../../../../../packages/contracts/src/materials';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { toast } from '../../shared/toast';

type UsageRow = MaterialUsagePage['items'][number];

function bytesToGbString(bytes: string): string {
  const num = Number(bytes) / (1024 * 1024 * 1024);
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

function gbToBytes(gbInput: string): string {
  const parsed = Number(gbInput.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error('请输入大于 0 的容量数值（GB）');
  }
  const mib = BigInt(Math.round(parsed * 1024));
  return (mib * 1048576n).toString();
}

export function MaterialsPage() {
  const [settings, setSettings] = useState<MaterialSettingsView>();
  const [defaultGb, setDefaultGb] = useState('1');
  const [usage, setUsage] = useState<MaterialUsagePage>();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [quotaTarget, setQuotaTarget] = useState<UsageRow | null>(null);
  const [quotaMode, setQuotaMode] = useState<'default' | 'custom'>('default');
  const [quotaGb, setQuotaGb] = useState('');
  const [quotaError, setQuotaError] = useState('');

  const loadAll = useCallback(
    async (targetPage = page, targetSearch = searchTerm) => {
      setLoading(true);
      setError('');
      try {
        const qs = new URLSearchParams({ page: String(targetPage) });
        if (targetSearch.trim()) qs.set('search', targetSearch.trim());
        const [s, u] = await Promise.all([
          api<MaterialSettingsView>('/admin/materials/settings'),
          api<MaterialUsagePage>(`/admin/materials/usage?${qs.toString()}`),
        ]);
        setSettings(s);
        setDefaultGb(bytesToGbString(s.defaultQuotaBytes));
        setUsage(u);
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setLoading(false);
      }
    },
    [page, searchTerm],
  );

  useEffect(() => {
    void loadAll(page, searchTerm);
  }, [page, searchTerm]);

  async function saveDefaultQuota() {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api<MaterialSettingsView>('/admin/materials/settings', 'POST', {
        defaultQuotaBytes: gbToBytes(defaultGb),
        revision: settings.revision,
      });
      setSettings(updated);
      setDefaultGb(bytesToGbString(updated.defaultQuotaBytes));
      toast.success('容量配置已保存，已有素材不会被删除');
      await loadAll(page, searchTerm);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveUserQuota(clearOverride = false) {
    if (!quotaTarget) return;
    setBusy(true);
    setQuotaError('');
    try {
      await api(`/admin/materials/users/${quotaTarget.userId}/quota`, 'POST', {
        quotaBytes: clearOverride ? null : gbToBytes(quotaGb),
        revision: quotaTarget.revision,
      });
      toast.success(clearOverride ? '已恢复该用户的自动容量' : '已保存用户个人配额');
      setQuotaTarget(null);
      await loadAll(page, searchTerm);
    } catch (e) {
      setQuotaError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell
      title="素材库管理"
      description="统一配置全平台默认用户素材库容量上限，并监控各用户上传与 AIGC 产物占用情况。"
    >
      {error && <Alert type="error" showIcon message={error} />}

      <Card size="small" title="全局容量规则（永久保留，不自动过期清理）">
        <Form layout="inline" component="div">
          <Form.Item label="默认用户容量（GB）">
            <Input
              aria-label="默认用户容量（GB）"
              style={{ width: 140 }}
              value={defaultGb}
              disabled={busy || !settings}
              onChange={(e) => setDefaultGb(e.target.value)}
            />
          </Form.Item>
          <Button
            type="primary"
            loading={busy}
            disabled={busy || !settings}
            onClick={() => void saveDefaultQuota()}
          >
            保存规则
          </Button>
        </Form>
      </Card>

      {usage && (
        <section className="material-admin-stats" aria-label="平台素材统计">
          <Card size="small">
            <div className="overview-kpi-label">全平台已占空间</div>
            <div className="overview-kpi-value">{storageSize(usage.totals.usedBytes)}</div>
          </Card>
          <Card size="small">
            <div className="overview-kpi-label">现存素材条目</div>
            <div className="overview-kpi-value">{usage.totals.count}</div>
          </Card>
          <Card size="small">
            <div className="overview-kpi-label">满额用户</div>
            <div className="overview-kpi-value">{usage.totals.fullUsers}</div>
          </Card>
          <Card size="small">
            <div className="overview-kpi-label">删除在途 / 清理异常</div>
            <div className="overview-kpi-value">
              {usage.totals.pending} / {usage.totals.failed}
            </div>
          </Card>
        </section>
      )}

      <div className="panel-surface list-panel">
        <div className="material-admin-toolbar" style={{ padding: '14px 18px' }}>
          <Input.Search
            aria-label="搜索用户素材容量"
            placeholder="按用户名或邮箱筛选…"
            allowClear
            value={searchInput}
            onChange={(e) => {
              const v = e.target.value;
              setSearchInput(v);
              if (!v) {
                setPage(1);
                setSearchTerm('');
              }
            }}
            onSearch={(v) => {
              setPage(1);
              setSearchTerm(v.trim());
            }}
          />
          <Button
            icon={<Icon name="refresh" size={14} />}
            loading={loading}
            onClick={() => void loadAll(page, searchTerm)}
          >
            刷新统计
          </Button>
        </div>

        <Table<UsageRow>
          rowKey="userId"
          loading={loading}
          dataSource={usage?.items ?? []}
          pagination={{
            current: page,
            total: usage?.total ?? 0,
            pageSize: 20,
            onChange: setPage,
          }}
          columns={[
            {
              title: '用户',
              key: 'username',
              render: (_, row) => (
                <div>
                  <strong>{row.username}</strong>
                  <div className="settings-note">{row.email ?? '未绑定邮箱'}</div>
                </div>
              ),
            },
            {
              title: '容量使用率',
              key: 'usage',
              width: 260,
              render: (_, row) => {
                const used = Number(row.usedBytes) + Number(row.reservedBytes);
                const quota = Math.max(1, Number(row.quotaBytes));
                const pct = Math.min(100, Math.round((used / quota) * 100));
                return (
                  <div>
                    <div className="feedback-bar-head">
                      <span>
                        {storageSize(row.usedBytes)} / {storageSize(row.quotaBytes)}
                      </span>
                      <span>{pct}%</span>
                    </div>
                    <div className="material-progress-track">
                      <div
                        className={`material-progress-fill${pct >= 100 ? ' is-full' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              },
            },
            {
              title: '配额来源',
              key: 'quotaSource',
              width: 130,
              render: (_, row) => (
                <StatusBadge tone={row.quotaSource === 'PERSONAL' ? 'warning' : 'neutral'}>
                  {materialQuotaSourceLabels[row.quotaSource]}
                </StatusBadge>
              ),
            },
            { title: '素材数量', dataIndex: 'count', key: 'count', width: 100 },
            {
              title: '操作',
              key: 'actions',
              width: 120,
              render: (_, row) => (
                <Button
                  size="small"
                  onClick={() => {
                    setQuotaTarget(row);
                    setQuotaMode(row.quotaOverride ? 'custom' : 'default');
                    setQuotaGb(bytesToGbString(row.quotaOverride ?? row.quotaBytes));
                    setQuotaError('');
                  }}
                >
                  调整配额
                </Button>
              ),
            },
          ]}
        />
      </div>

      <Modal
        title={quotaTarget ? `调整配额 · ${quotaTarget.username}` : '调整配额'}
        open={Boolean(quotaTarget)}
        confirmLoading={busy}
        okText="保存配额"
        cancelText="取消"
        onCancel={() => {
          if (!busy) setQuotaTarget(null);
        }}
        onOk={() => void saveUserQuota(quotaMode === 'default')}
        destroyOnHidden
      >
        {quotaError && (
          <Alert type="error" showIcon message={quotaError} style={{ marginBottom: 12 }} />
        )}
        <Form layout="vertical" component="div">
          <Form.Item label="容量来源" htmlFor="material-quota-mode">
            <Select
              id="material-quota-mode"
              value={quotaMode}
              disabled={busy}
              options={[
                { value: 'default', label: '自动使用套餐或平台默认容量' },
                { value: 'custom', label: '设置独立容量' },
              ]}
              onChange={setQuotaMode}
            />
          </Form.Item>
          {quotaMode === 'custom' && (
            <Form.Item
              label="用户容量（GB）"
              extra="套餐明确配置容量时，按套餐容量和个人配额中的较大值生效。"
              required
            >
              <Input
                aria-label="用户容量（GB）"
                value={quotaGb}
                disabled={busy}
                onChange={(e) => setQuotaGb(e.target.value)}
              />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </PageShell>
  );
}

export default MaterialsPage;
