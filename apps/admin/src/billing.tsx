import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import {
  ledgerKindLabel,
  orderStatusLabel,
  yuan,
  type BillingSummary,
  type LedgerView,
  type OrderView,
  type PageResult,
  type PlanView,
} from '../../../packages/contracts/src/billing';
import type { UserView } from '../../../packages/contracts/src/identity';
const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
type PlanFields = {
  code: string;
  name: string;
  monthlyCredits: string;
  priceYuan: string;
  enabled: string;
};

export default function Billing() {
  const [plans, setPlans] = useState<PlanView[]>([]);
  const [orders, setOrders] = useState<PageResult<OrderView>>({ items: [], total: 0, page: 1 });
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<PlanView | null | undefined>();
  const [form] = Form.useForm<PlanFields>();
  const [payment, setPayment] = useState<{ order: OrderView; refund: boolean }>();
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [users, setUsers] = useState<UserView[]>([]);
  const [search, setSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<string>();
  const [summary, setSummary] = useState<BillingSummary>();
  const [ledger, setLedger] = useState<PageResult<LedgerView>>({ items: [], page: 1, total: 0 });
  const [ledgerPage, setLedgerPage] = useState(1);
  useEffect(() => {
    let canceled = false;
    Promise.all([
      api<PlanView[]>('/admin/billing/plans'),
      api<PageResult<OrderView>>(`/admin/billing/orders?page=${page}`),
    ])
      .then(([p, o]) => {
        if (!canceled) {
          setPlans(p);
          setOrders(o);
        }
      })
      .catch((e) => {
        if (!canceled) setError(messageOf(e));
      });
    return () => {
      canceled = true;
    };
  }, [revision, page]);
  useEffect(() => {
    let canceled = false;
    api<PageResult<UserView>>(`/admin/users?page=1&search=${encodeURIComponent(search)}`)
      .then((v) => {
        if (!canceled) setUsers(v.items);
      })
      .catch((e) => {
        if (!canceled) setError(messageOf(e));
      });
    return () => {
      canceled = true;
    };
  }, [search]);
  useEffect(() => {
    if (!selectedUser) return;
    let canceled = false;
    Promise.all([
      api<BillingSummary>(`/admin/billing/users/${selectedUser}/summary`),
      api<PageResult<LedgerView>>(`/admin/billing/users/${selectedUser}/ledger?page=${ledgerPage}`),
    ])
      .then(([s, l]) => {
        if (!canceled) {
          setSummary(s);
          setLedger(l);
        }
      })
      .catch((e) => {
        if (!canceled) setError(messageOf(e));
      });
    return () => {
      canceled = true;
    };
  }, [selectedUser, ledgerPage, revision]);
  function edit(plan: PlanView | null) {
    setEditing(plan);
    setError('');
    form.setFieldsValue(
      plan
        ? {
            code: plan.code,
            name: plan.name,
            enabled: plan.enabled ? 'yes' : 'no',
            priceYuan: yuan(plan.versions[0]!.priceMinor),
            monthlyCredits: plan.versions[0]!.monthlyCredits,
          }
        : { code: '', name: '', enabled: 'no', priceYuan: '15.00', monthlyCredits: '100' },
    );
  }
  async function save(values: PlanFields) {
    setBusy(true);
    setError('');
    try {
      const [integer, fraction = ''] = values.priceYuan.split('.');
      const priceMinor = (BigInt(integer!) * 100n + BigInt(fraction.padEnd(2, '0'))).toString();
      const data = {
        name: values.name,
        enabled: values.enabled === 'yes',
        monthlyCredits: values.monthlyCredits,
        priceMinor,
        ...(editing ? { expectedVersion: editing.versions[0]!.version } : { code: values.code }),
      };
      await api(
        editing ? `/admin/billing/plans/${editing.id}` : '/admin/billing/plans',
        editing ? 'PATCH' : 'POST',
        data,
      );
      setEditing(undefined);
      setRevision((v) => v + 1);
      setNotice('套餐已保存；价格和积分变更将创建新版本，不改变已付周期。');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (!payment) return;
    setBusy(true);
    setError('');
    try {
      await api(
        `/admin/billing/orders/${payment.order.id}/${payment.refund ? 'refund' : 'confirm'}`,
        'POST',
        { currentPassword: password, reason, amountMinor: payment.order.amountMinor },
      );
      setPayment(undefined);
      setPassword('');
      setReason('');
      setRevision((v) => v + 1);
      setNotice(
        payment.refund
          ? '已登记线下退款并收回未使用积分。'
          : '已确认收款，订阅和积分已按周期发放。',
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {error && <Alert type="error" message={error} />}
      {notice && <Alert type="success" message={notice} />}
      <Alert
        type="info"
        message="按北京时间自然月订阅"
        description="当月积分不结转，每月 1 日零点重置。月中首次开通也收取整月价格、发放完整积分，并于当月月底到期。可提前续订下个月，不自动扣费。"
      />
      <Tabs
        items={[
          {
            key: 'plans',
            label: '套餐配置',
            children: (
              <>
                <Button type="primary" onClick={() => edit(null)}>
                  新增套餐
                </Button>
                <Table
                  rowKey="id"
                  dataSource={plans}
                  pagination={false}
                  scroll={{ x: 780 }}
                  columns={[
                    { title: '套餐名称', dataIndex: 'name' },
                    { title: '标识', dataIndex: 'code' },
                    {
                      title: '月费',
                      render: (_, p: PlanView) => `¥${yuan(p.versions[0]!.priceMinor)}`,
                    },
                    {
                      title: '每月积分',
                      render: (_, p: PlanView) => p.versions[0]!.monthlyCredits,
                    },
                    { title: '版本', render: (_, p: PlanView) => `v${p.versions[0]!.version}` },
                    {
                      title: '状态',
                      render: (_, p: PlanView) => (
                        <Tag color={p.enabled ? 'blue' : 'default'}>
                          {p.enabled ? '上架' : '下架'}
                        </Tag>
                      ),
                    },
                    {
                      title: '操作',
                      render: (_, p: PlanView) => (
                        <Button onClick={() => edit(p)}>编辑 {p.name}</Button>
                      ),
                    },
                  ]}
                />
                <Typography.Paragraph type="secondary">
                  下架仅阻止新申请，已确认的订阅及积分继续有效。
                </Typography.Paragraph>
                {plans.map((p) => (
                  <details key={p.id}>
                    <summary>{p.name} · 历史版本</summary>
                    {p.versions.map((v) => (
                      <p key={v.id}>
                        v{v.version} · ¥{yuan(v.priceMinor)}/月 · {v.monthlyCredits} 积分 ·{' '}
                        {date(v.createdAt)}
                      </p>
                    ))}
                  </details>
                ))}
              </>
            ),
          },
          {
            key: 'orders',
            label: '订阅订单',
            children: (
              <Table
                rowKey="id"
                dataSource={orders.items}
                scroll={{ x: 1200 }}
                pagination={{
                  current: page,
                  total: orders.total,
                  pageSize: 20,
                  showSizeChanger: false,
                  onChange: setPage,
                }}
                columns={[
                  { title: '用户', dataIndex: 'username' },
                  { title: '套餐', dataIndex: 'planName' },
                  { title: '订单号', dataIndex: 'orderNo', ellipsis: true },
                  { title: '金额', render: (_, o: OrderView) => `¥${yuan(o.amountMinor)}` },
                  { title: '积分', dataIndex: 'monthlyCredits' },
                  {
                    title: '有效周期（北京时间）',
                    render: (_, o: OrderView) => (
                      <>
                        {date(o.startsAt)}
                        <br />至 {date(o.endsAt)}
                      </>
                    ),
                  },
                  { title: '状态', render: (_, o: OrderView) => orderStatusLabel[o.status] },
                  {
                    title: '操作',
                    render: (_, o: OrderView) =>
                      o.status === 'PENDING' || o.status === 'PAID' ? (
                        <Button
                          onClick={() => {
                            setError('');
                            setPayment({ order: o, refund: o.status === 'PAID' });
                            setPassword('');
                            setReason('');
                          }}
                        >
                          {o.status === 'PENDING' ? '确认线下收款' : '登记线下退款'}
                        </Button>
                      ) : (
                        '—'
                      ),
                  },
                ]}
              />
            ),
          },
          {
            key: 'accounts',
            label: '用户积分',
            children: (
              <Space direction="vertical" style={{ width: '100%' }}>
                <Select
                  aria-label="选择积分用户"
                  showSearch
                  filterOption={false}
                  onSearch={setSearch}
                  placeholder="搜索用户名或邮箱，选择用户"
                  style={{ minWidth: 300 }}
                  options={users.map((u) => ({ value: u.id, label: u.username }))}
                  value={selectedUser}
                  onChange={(v) => {
                    setSelectedUser(v);
                    setSummary(undefined);
                    setLedger({ items: [], page: 1, total: 0 });
                    setLedgerPage(1);
                  }}
                />
                {summary && (
                  <Card>
                    <Descriptions
                      items={[
                        { key: 'available', label: '可用积分', children: summary.available },
                        { key: 'held', label: '冻结积分', children: summary.held },
                        {
                          key: 'plan',
                          label: '当前套餐',
                          children: summary.subscription?.planName ?? '无有效订阅',
                        },
                        {
                          key: 'paid',
                          label: '已付至',
                          children: summary.subscription
                            ? date(summary.subscription.paidThrough)
                            : '—',
                        },
                      ]}
                    />
                  </Card>
                )}
                {selectedUser && (
                  <Table
                    rowKey="id"
                    dataSource={ledger.items}
                    pagination={{
                      current: ledgerPage,
                      total: ledger.total,
                      pageSize: 20,
                      showSizeChanger: false,
                      onChange: setLedgerPage,
                    }}
                    columns={[
                      { title: '时间', dataIndex: 'createdAt', render: date },
                      {
                        title: '类型',
                        dataIndex: 'kind',
                        render: (v: string) => ledgerKindLabel[v] ?? v,
                      },
                      { title: '余额变动', dataIndex: 'deltaRemaining' },
                      { title: '冻结变动', dataIndex: 'deltaHeld' },
                      { title: '原因', dataIndex: 'reason' },
                    ]}
                  />
                )}
              </Space>
            ),
          },
          {
            key: 'payments',
            label: '支付接入',
            children: (
              <Card title="微信支付（预留）">
                <Alert
                  type="info"
                  message="尚未接入微信支付"
                  description="当前不支持在线付款和自动续费，暂由管理员确认线下收款。微信支付的下单及通知接口已预留；未验签通知不能开通订阅。"
                />
                <p>
                  后续接入位置：微信商户号、AppID、API v3
                  密钥、商户证书、平台公钥与支付通知。当前不采集这些凭据。
                </p>
                <Button disabled>配置微信支付 · 即将支持</Button>
              </Card>
            ),
          },
        ]}
      />
      <Modal
        title={editing ? '编辑月度套餐' : '新增月度套餐'}
        open={editing !== undefined}
        onCancel={() => setEditing(undefined)}
        footer={null}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={save}>
          <Form.Item
            name="code"
            label="套餐标识"
            rules={[{ required: true, pattern: /^[a-z][a-z0-9_-]{1,79}$/ }]}
          >
            <Input disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item name="name" label="套餐名称" rules={[{ required: true, whitespace: true }]}>
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item
            name="priceYuan"
            label="每月价格（人民币元）"
            rules={[
              {
                required: true,
                pattern: /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/,
                message: '输入人民币金额，最多两位小数',
              },
            ]}
          >
            <Input inputMode="decimal" />
          </Form.Item>
          <Form.Item
            name="monthlyCredits"
            label="每月积分"
            rules={[{ required: true, pattern: /^[1-9][0-9]{0,14}$/, message: '输入正整数积分' }]}
          >
            <Input inputMode="numeric" />
          </Form.Item>
          <Form.Item name="enabled" label="上架状态" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'yes', label: '上架' },
                { value: 'no', label: '下架' },
              ]}
            />
          </Form.Item>
          {error && <Alert type="error" message={error} />}
          <Button type="primary" htmlType="submit" loading={busy}>
            保存套餐
          </Button>
        </Form>
      </Modal>
      <Modal
        title={payment?.refund ? '登记已完成的线下退款' : '确认已收到线下款项'}
        open={Boolean(payment)}
        onCancel={() => setPayment(undefined)}
        onOk={confirm}
        confirmLoading={busy}
        okButtonProps={{ disabled: !password || reason.trim().length < 2 }}
      >
        <p>
          {payment?.order.username} · {payment?.order.planName} · ¥
          {payment ? yuan(payment.order.amountMinor) : ''}
        </p>
        <Alert
          type="warning"
          message={
            payment?.refund
              ? '此操作只登记退款并收回积分，不会向用户转账。请先在线下完成退款，仅限有效期内未使用且未冻结的套餐。'
              : '请核对实际收款后确认。确认将开通订阅并发放对应周期积分；此处不会调用支付渠道扣款。'
          }
        />
        <label>
          收款或退款备注
          <Input.TextArea
            aria-label="收款或退款备注"
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <label>
          确认管理员密码
          <Input.Password
            aria-label="确认管理员密码"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <Alert type="error" message={error} />}
      </Modal>
    </Space>
  );
}
