import { useEffect, useState } from 'react';
import { creditInputRule } from '../../../packages/client/src/credit-input';
import { Alert, Button, Card, Form, Input, InputNumber, Space, Switch, Table, Tag } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type { SearchConfig, SearchSettingsView } from '../../../packages/contracts/src/agent';
type Values = SearchConfig & { apiKey?: string; clearApiKey?: boolean };
type Receipt = {
  id: string;
  userId: string;
  status: string;
  unitCredits: string;
  amount: string;
  settled: string;
  createdAt: string;
};
export default function AgentSearchSettings() {
  const [data, setData] = useState<SearchSettingsView>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [items, setItems] = useState<Receipt[]>([]),
    [page, setPage] = useState(1);
  const [form] = Form.useForm<Values>();
  useEffect(() => {
    let alive = true;
    void api<SearchSettingsView>('/admin/agent/search/settings')
      .then((v) => {
        if (alive) {
          setData(v);
          form.setFieldsValue(v.config);
        }
      })
      .catch((e) => {
        if (alive) setError(messageOf(e));
      });
    return () => {
      alive = false;
    };
  }, []);
  async function receipts() {
    setItems(await api<Receipt[]>('/admin/agent/search/requests?page=' + page));
  }
  useEffect(() => {
    let alive = true;
    void api<Receipt[]>('/admin/agent/search/requests?page=' + page)
      .then((v) => {
        if (alive) setItems(v);
      })
      .catch((e) => {
        if (alive) setError(messageOf(e));
      });
    return () => {
      alive = false;
    };
  }, [page]);
  async function save() {
    if (!data || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { apiKey, clearApiKey, ...values } = await form.validateFields();
      const next = await api<SearchSettingsView>('/admin/agent/search/settings', 'PATCH', {
        revision: data.revision,
        config: { ...values, creditsPerSearch: String(values.creditsPerSearch) },
        apiKey: apiKey ?? '',
        clearApiKey: clearApiKey ?? false,
      });
      setData(next);
      form.setFieldsValue({ ...next.config, apiKey: '', clearApiKey: false });
      setNotice('联网搜索配置已保存');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && <Alert type="error" message={error} showIcon />}
      {notice && <Alert type="success" message={notice} showIcon />}
      <Card
        title="联网搜索 · DeepSeek"
        extra={<Tag>{data?.config.enabled ? '已启用' : '未启用'}</Tag>}
      >
        <p className="muted">
          配置后，在「助手配置」开放联网搜索、阅读网页工具并发布。用户可自行开启联网，助手按需检索并展示来源。
        </p>
        <Form name="agent-search" form={form} layout="vertical" disabled={busy}>
          <Form.Item name="enabled" label="启用联网搜索" valuePropName="checked">
            <Switch aria-label="启用联网搜索" />
          </Form.Item>
          <Form.Item
            name="apiKey"
            label="DeepSeek API Key"
            extra={
              data?.hasApiKey ? '已加密保存，留空保留原值。' : '密钥仅保存在服务端，不会回显。'
            }
          >
            <Input.Password
              autoComplete="new-password"
              maxLength={500}
              placeholder={data?.hasApiKey ? '已配置，留空保留' : '填写 DeepSeek API Key'}
            />
          </Form.Item>
          <div className="form-grid">
            <Form.Item
              name="creditsPerSearch"
              label="每次搜索积分"
              rules={[creditInputRule()]}
              extra="支持两位小数；0 表示免费。"
            >
              <Input inputMode="decimal" maxLength={12} />
            </Form.Item>
            <Form.Item name="maxSearches" label="每批次最多搜索次数" rules={[{ required: true }]}>
              <InputNumber min={1} max={10} precision={0} />
            </Form.Item>
            <Form.Item name="maxPages" label="每次搜索最多阅读网页数" rules={[{ required: true }]}>
              <InputNumber min={0} max={5} precision={0} />
            </Form.Item>
          </div>
          <p className="muted">
            成功取得可用搜索结果后按次结算。无结果、失败或超时不扣搜索积分；网页阅读包含在搜索费用内。模型分析仍按原模型用量计费。
          </p>
          <Form.Item name="clearApiKey" label="清除已保存的 API Key" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Button
            type="primary"
            aria-label="保存联网搜索配置"
            aria-busy={busy}
            loading={busy}
            disabled={!data}
            onClick={() => void save()}
          >
            保存联网搜索配置
          </Button>
        </Form>
      </Card>
      <Card
        title="搜索调用记录"
        style={{ marginTop: 24 }}
        extra={
          <Button onClick={() => void receipts().catch((e) => setError(messageOf(e)))}>
            刷新记录
          </Button>
        }
      >
        <Table
          rowKey="id"
          dataSource={items}
          pagination={false}
          scroll={{ x: 850 }}
          columns={[
            { title: '调用编号', dataIndex: 'id' },
            { title: '用户编号', dataIndex: 'userId' },
            {
              title: '状态',
              dataIndex: 'status',
              render: (s: string) =>
                ({ RUNNING: '搜索中', SUCCEEDED: '成功', EMPTY: '无可用结果', FAILED: '失败' })[
                  s
                ] ?? s,
            },
            { title: '计价积分', dataIndex: 'amount' },
            { title: '实扣积分', dataIndex: 'settled' },
          ]}
        />
        <Space style={{ marginTop: 20 }}>
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            上一页
          </Button>
          <span>第 {page} 页</span>
          <Button disabled={items.length < 20} onClick={() => setPage(page + 1)}>
            下一页
          </Button>
        </Space>
      </Card>
    </>
  );
}
