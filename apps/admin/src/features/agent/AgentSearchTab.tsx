import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Space,
  Spin,
  Switch,
  Table,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type { SearchSettingsView } from '../../../../../packages/contracts/src/agent';
import { CopyableId } from '../../design-system/components/CopyableId';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

interface SearchRequestRow {
  id: string;
  userId: string;
  runId: string;
  status: string;
  unitCredits?: string | number;
  amount?: string | number;
  settled?: string | number;
  errorCode: string | null;
  createdAt: string;
}

export function AgentSearchTab() {
  const [settings, setSettings] = useState<SearchSettingsView>();
  const [enabled, setEnabled] = useState(false);
  const [creditsPerSearch, setCreditsPerSearch] = useState('1.00');
  const [maxSearches, setMaxSearches] = useState(3);
  const [maxPages, setMaxPages] = useState(3);
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);

  const [page, setPage] = useState(1);
  const [requests, setRequests] = useState<SearchRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function applySettings(s: SearchSettingsView) {
    setSettings(s);
    setEnabled(s.config.enabled);
    setCreditsPerSearch(s.config.creditsPerSearch);
    setMaxSearches(s.config.maxSearches);
    setMaxPages(s.config.maxPages);
  }

  async function loadSettings() {
    applySettings(await api<SearchSettingsView>('/admin/agent/search/settings'));
  }

  async function loadRequests(targetPage = page) {
    setRequests(await api<SearchRequestRow[]>(`/admin/agent/search/requests?page=${targetPage}`));
  }

  async function loadAll(targetPage = page) {
    setLoading(true);
    setError('');
    try {
      await Promise.all([loadSettings(), loadRequests(targetPage)]);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(page);
  }, [page]);

  async function save() {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<SearchSettingsView>('/admin/agent/search/settings', 'PATCH', {
        revision: settings.revision,
        config: {
          enabled,
          creditsPerSearch: creditsPerSearch.trim(),
          maxSearches,
          maxPages,
        },
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(clearApiKey ? { clearApiKey: true } : {}),
      });
      applySettings(next);
      setApiKey('');
      setClearApiKey(false);
      toast.success('联网搜索配置已保存');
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
        <span>正在加载联网搜索配置…</span>
      </div>
    );
  }

  return (
    <Space direction="vertical" size={16} className="module-stack">
      {error && <Alert type="error" showIcon message={error} />}

      <Card
        title="联网搜索 · DeepSeek"
        extra={
          <StatusBadge tone={enabled ? (settings?.hasApiKey ? 'success' : 'warning') : 'neutral'}>
            {enabled ? (settings?.hasApiKey ? '已启用' : '缺 API Key') : '未启用'}
          </StatusBadge>
        }
      >
        <p className="settings-note" style={{ marginBottom: 14 }}>
          按成功搜索请求锁定单价后付费（无结果或失败不收搜索积分，阅读网页正文已包含在搜索费内）。
        </p>
        <Form layout="vertical" component="div">
          <Form.Item label="启用联网搜索">
            <Switch
              aria-label="启用联网搜索"
              checked={enabled}
              disabled={busy}
              onChange={setEnabled}
            />
          </Form.Item>
          <div className="form-grid">
            <Form.Item
              label="DeepSeek API Key"
              extra={settings?.hasApiKey ? '已配置加密密钥，留空保持不变' : '尚未配置密钥'}
            >
              <Input.Password
                aria-label="DeepSeek API Key"
                placeholder={settings?.hasApiKey ? '留空保持不变' : '请输入 DeepSeek API Key'}
                value={apiKey}
                disabled={busy || clearApiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="每次搜索积分">
              <Input
                aria-label="每次搜索积分"
                value={creditsPerSearch}
                disabled={busy}
                onChange={(e) => setCreditsPerSearch(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="单次任务最多搜索次数（1-10）">
              <InputNumber
                aria-label="单次任务最多搜索次数"
                min={1}
                max={10}
                precision={0}
                style={{ width: '100%' }}
                value={maxSearches}
                disabled={busy}
                onChange={(v) => setMaxSearches(typeof v === 'number' ? v : 3)}
              />
            </Form.Item>
            <Form.Item label="单次搜索最多阅读网页（0-5）">
              <InputNumber
                aria-label="单次搜索最多阅读网页"
                min={0}
                max={5}
                precision={0}
                style={{ width: '100%' }}
                value={maxPages}
                disabled={busy}
                onChange={(v) => setMaxPages(typeof v === 'number' ? v : 3)}
              />
            </Form.Item>
          </div>
          {settings?.hasApiKey && (
            <Form.Item>
              <Checkbox
                checked={clearApiKey}
                disabled={busy}
                onChange={(e) => setClearApiKey(e.target.checked)}
              >
                清除已保存的 DeepSeek API Key
              </Checkbox>
            </Form.Item>
          )}
          <Button
            type="primary"
            aria-label="保存联网搜索配置"
            aria-busy={busy}
            loading={busy}
            disabled={busy || !settings}
            onClick={() => void save()}
          >
            保存联网搜索配置
          </Button>
        </Form>
      </Card>

      <Card
        title="搜索调用记录"
        extra={
          <Button
            size="small"
            icon={<Icon name="refresh" size={14} />}
            loading={loading}
            onClick={() => void loadRequests(page)}
          >
            刷新
          </Button>
        }
      >
        <Table<SearchRequestRow>
          rowKey="id"
          loading={loading}
          dataSource={requests}
          pagination={false}
          locale={{ emptyText: '暂无联网搜索调用记录' }}
          columns={[
            {
              title: '请求 ID',
              key: 'id',
              render: (_, r) => <CopyableId value={r.id} />,
            },
            {
              title: '状态',
              dataIndex: 'status',
              key: 'status',
              width: 110,
              render: (s: string) => (
                <StatusBadge
                  tone={s === 'SUCCEEDED' ? 'success' : s === 'FAILED' ? 'error' : 'warning'}
                >
                  {s}
                </StatusBadge>
              ),
            },
            {
              title: '实扣 / 单价',
              key: 'charged',
              width: 140,
              render: (_, r) => `${r.settled ?? '0'} / ${r.unitCredits ?? '0'}`,
            },
            {
              title: '错误码',
              dataIndex: 'errorCode',
              key: 'errorCode',
              render: (v: string | null) => v ?? '—',
            },
            {
              title: '创建时间',
              dataIndex: 'createdAt',
              key: 'createdAt',
              render: (v: string) => formatBeijingTime(v),
            },
          ]}
        />
        <Space style={{ marginTop: 12 }}>
          <Button size="small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            上一页
          </Button>
          <span className="settings-note">第 {page} 页</span>
          <Button
            size="small"
            disabled={requests.length < 20}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </Button>
        </Space>
      </Card>
    </Space>
  );
}
