import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import {
  storageSize,
  type MaterialSettingsView,
  type MaterialUsagePage,
} from '../../../packages/contracts/src/materials';
import { PageHeading } from './ui';
type UserUsage = MaterialUsagePage['items'][number];
const gib = 1024 ** 3;
export default function Materials() {
  const [settings, setSettings] = useState<MaterialSettingsView>();
  const [data, setData] = useState<MaterialUsagePage>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<UserUsage>();
  const [mode, setMode] = useState('custom');
  const [quota, setQuota] = useState(1);
  const [form] = Form.useForm<{ quota: number }>();
  const serial = useRef(0);
  async function reload() {
    const version = ++serial.current;
    try {
      const [s, list] = await Promise.all([
        api<MaterialSettingsView>('/admin/materials/settings'),
        api<MaterialUsagePage>(
          `/admin/materials/usage?${new URLSearchParams({ search: query, filter, page: String(page) })}`,
        ),
      ]);
      if (version !== serial.current) return;
      setSettings(s);
      form.setFieldsValue({ quota: Number(s.defaultQuotaBytes) / gib });
      setData(list);
    } catch (e) {
      if (version === serial.current) setError(messageOf(e));
    }
  }
  useEffect(() => {
    void reload();
    return () => {
      serial.current++;
    };
  }, [page, query, filter]);
  async function save(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice('容量配置已保存，已有素材不会被删除');
      setEditing(undefined);
      await reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        title="素材库管理"
        description="管理用户存储配额与使用情况。"
        actions={
          <Button disabled={busy} onClick={() => void reload()}>
            刷新
          </Button>
        }
      />
      <Space direction="vertical" size="large" className="module-stack">
        {error && <Alert type="error" showIcon message={error} />}
        {notice && <Alert type="success" showIcon message={notice} />}
        <Card title="容量规则" loading={!settings}>
          <Form
            form={form}
            layout="vertical"
            disabled={busy}
            onFinish={(v) =>
              void save(() =>
                api('/admin/materials/settings', 'POST', {
                  defaultQuotaBytes: String(Math.round(v.quota * gib)),
                  revision: settings!.revision,
                }),
              )
            }
          >
            <div className="form-grid">
              <Form.Item name="quota" label="默认用户容量（GB）" rules={[{ required: true }]}>
                <InputNumber min={0.001} max={1024} precision={3} />
              </Form.Item>
              <div className="settings-note">
                上传图片与 AI 生成图片共用容量。
                <br />
                素材持续保存，由用户主动删除。
                <br />
                未设置独立配额的用户使用此容量。
              </div>
            </div>
            <p className="settings-note">
              调整容量不会删除已有素材；超出配额后暂停新增。处理中任务的已预留空间继续有效。
            </p>
            <Button type="primary" htmlType="submit" loading={busy} disabled={!settings}>
              保存规则
            </Button>
          </Form>
        </Card>
        <div className="material-admin-stats">
          <Card>
            <Statistic title="已用存储" value={data ? storageSize(data.totals.usedBytes) : '—'} />
          </Card>
          <Card>
            <Statistic title="素材总数" value={data?.totals.count ?? '—'} />
          </Card>
          <Card>
            <Statistic title="容量已满用户" value={data?.totals.fullUsers ?? '—'} />
          </Card>
        </div>
        <Card title="用户容量">
          <div className="material-admin-toolbar">
            <Input.Search
              aria-label="搜索用户素材容量"
              placeholder="搜索用户名或邮箱"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onSearch={() => {
                setQuery(search);
                setPage(1);
              }}
            />
            <Select
              aria-label="容量状态筛选"
              value={filter}
              onChange={(v) => {
                setFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'all', label: '全部用户' },
                { value: 'full', label: '容量已满' },
                { value: 'override', label: '独立配额' },
              ]}
            />
          </div>
          <Table<UserUsage>
            rowKey="userId"
            dataSource={data?.items ?? []}
            loading={!data}
            scroll={{ x: 800 }}
            pagination={{
              current: page,
              pageSize: 20,
              total: data?.total ?? 0,
              onChange: setPage,
              showSizeChanger: false,
            }}
            columns={[
              {
                title: '用户',
                key: 'user',
                render: (_, u) => (
                  <>
                    <strong>{u.username}</strong>
                    <div className="settings-note">{u.email ?? '未绑定邮箱'}</div>
                  </>
                ),
              },
              { title: '容量配额', dataIndex: 'quotaBytes', render: (v: string) => storageSize(v) },
              {
                title: '已用 / 占比',
                key: 'usage',
                render: (_, u) => (
                  <>
                    <span>
                      {storageSize(u.usedBytes)} ·{' '}
                      {((Number(u.usedBytes) / Number(u.quotaBytes)) * 100).toFixed(1)}%
                    </span>
                    <progress
                      className="material-admin-progress"
                      max={100}
                      value={Math.min(100, (Number(u.usedBytes) / Number(u.quotaBytes)) * 100)}
                    />
                    <small>处理中 {storageSize(u.reservedBytes)}</small>
                  </>
                ),
              },
              { title: '素材数', dataIndex: 'count' },
              {
                title: '状态',
                key: 'state',
                render: (_, u) => (
                  <Tag>
                    {BigInt(u.usedBytes) + BigInt(u.reservedBytes) >= BigInt(u.quotaBytes)
                      ? '● 已满'
                      : u.quotaOverride
                        ? '● 独立配额'
                        : '● 正常'}
                  </Tag>
                ),
              },
              {
                title: '操作',
                key: 'actions',
                render: (_, u) => (
                  <Button
                    type="link"
                    disabled={busy}
                    onClick={() => {
                      setEditing(u);
                      setMode(u.quotaOverride ? 'custom' : 'default');
                      setQuota(Number(u.quotaBytes) / gib);
                    }}
                  >
                    调整配额
                  </Button>
                ),
              },
            ]}
          />
          <p className="settings-note">
            待删除文件组 {data?.totals.pending ?? '—'} · 处理失败待重试 {data?.totals.failed ?? '—'}
            。删除源文件后释放容量，CDN 缓存自然过期。
          </p>
        </Card>
      </Space>
      <Modal
        title={`调整配额 · ${editing?.username ?? ''}`}
        open={Boolean(editing)}
        confirmLoading={busy}
        onCancel={() => {
          if (!busy) setEditing(undefined);
        }}
        okText="保存配额"
        onOk={() => {
          if (
            !editing ||
            (mode === 'custom' && (!Number.isFinite(quota) || quota <= 0 || quota > 1024))
          ) {
            setError('请输入有效容量');
            return;
          }
          void save(() =>
            api(`/admin/materials/users/${editing.userId}/quota`, 'POST', {
              quotaBytes: mode === 'default' ? null : String(Math.round(quota * gib)),
              revision: editing.revision,
            }),
          );
        }}
      >
        <Form layout="vertical">
          <Form.Item label="容量来源">
            <Select
              value={mode}
              onChange={setMode}
              options={[
                { value: 'default', label: '使用全站默认容量' },
                { value: 'custom', label: '设置独立容量' },
              ]}
            />
          </Form.Item>
          {mode === 'custom' && (
            <Form.Item label="用户容量（GB）">
              <InputNumber
                aria-label="用户容量（GB）"
                min={0.001}
                max={1024}
                precision={3}
                value={quota}
                onChange={(v) => setQuota(Number(v))}
              />
            </Form.Item>
          )}
          <p>已用 {editing && storageSize(editing.usedBytes)}。降低配额不会删除已有图片。</p>
          {error && <Alert type="error" message={error} />}
        </Form>
      </Modal>
    </>
  );
}
