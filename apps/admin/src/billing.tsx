import { useEffect, useState } from 'react';
import { displayCredits } from '../../../packages/contracts/src/credits';
import { creditInputRule } from '../../../packages/client/src/credit-input';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Skeleton,
  Space,
  Table,
  Tabs,
  type TableProps,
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
import { Icon, PageHeading, SectionHeading, StatusTag, integer } from './ui';
import Payments from './payments';
import {
  paymentStatusLabel,
  type NativePaymentView,
} from '../../../packages/contracts/src/payments';
const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const price = (minor: string) => {
  const [whole, cents] = yuan(minor).split('.');
  return `¥${integer(whole)}${cents === '00' ? '' : `.${cents}`}`;
};
type PlanFields = {
  code: string;
  name: string;
  periodCredits: string;
  priceYuan: string;
  enabled: string;
};

export default function Billing() {
  const [plans, setPlans] = useState<PlanView[]>([]);
  const [orders, setOrders] = useState<PageResult<OrderView>>({ items: [], total: 0, page: 1 });
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState('plans');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<PlanView | null | undefined>();
  const [form] = Form.useForm<PlanFields>();
  const [payment, setPayment] = useState<{ order: OrderView; refund: boolean }>();
  const [reason, setReason] = useState('');
  const [users, setUsers] = useState<UserView[]>([]);
  const [search, setSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<string>();
  const [summary, setSummary] = useState<BillingSummary>();
  const [ledger, setLedger] = useState<PageResult<LedgerView>>({ items: [], page: 1, total: 0 });
  const [ledgerPage, setLedgerPage] = useState(1);
  const [accountLoading, setAccountLoading] = useState(false);
  const [wechatResult, setWechatResult] = useState<NativePaymentView>();
  async function queryWechat(order: OrderView) {
    setBusy(true);
    setError('');
    try {
      setWechatResult(
        await api<NativePaymentView>(
          `/admin/billing/payments/wechat/orders/${order.id}/query`,
          'POST',
        ),
      );
      setRevision((v) => v + 1);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const orderedPlans = [...plans].sort((a, b) => {
    const left = BigInt(a.versions[0].priceMinor);
    const right = BigInt(b.versions[0].priceMinor);
    return left === right ? a.code.localeCompare(b.code) : left < right ? -1 : 1;
  });
  useEffect(() => {
    let canceled = false;
    setLoading(true);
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
      })
      .finally(() => {
        if (!canceled) setLoading(false);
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
    setAccountLoading(true);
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
      })
      .finally(() => {
        if (!canceled) setAccountLoading(false);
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
            periodCredits: plan.versions[0]!.periodCredits,
          }
        : { code: '', name: '', enabled: 'no', priceYuan: '15.00', periodCredits: '100' },
    );
  }
  async function save(values: PlanFields) {
    setBusy(true);
    setError('');
    try {
      const [whole, cents = ''] = values.priceYuan.split('.');
      const priceMinor = (BigInt(whole!) * 100n + BigInt(cents.padEnd(2, '0'))).toString();
      await api(
        editing ? `/admin/billing/plans/${editing.id}` : '/admin/billing/plans',
        editing ? 'PATCH' : 'POST',
        {
          name: values.name,
          enabled: values.enabled === 'yes',
          periodCredits: values.periodCredits,
          priceMinor,
          ...(editing ? { expectedVersion: editing.versions[0]!.version } : { code: values.code }),
        },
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
  function choosePayment(order: OrderView, refund: boolean) {
    setError('');
    setPayment({ order, refund });
    setReason('');
  }
  async function confirm() {
    if (!payment) return;
    setBusy(true);
    setError('');
    try {
      await api(
        `/admin/billing/orders/${payment.order.id}/${payment.refund ? 'refund' : 'confirm'}`,
        'POST',
        { reason, amountMinor: payment.order.amountMinor },
      );
      setPayment(undefined);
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
  const orderColumns: TableProps<OrderView>['columns'] = [
    {
      title: '用户',
      dataIndex: 'username',
      render: (name: string) => (
        <span className="user-name">
          <Avatar size={28} aria-hidden="true">
            {name[0].toUpperCase()}
          </Avatar>
          <strong>{name}</strong>
        </span>
      ),
    },
    { title: '套餐', dataIndex: 'planName' },
    { title: '金额', align: 'right', render: (_, o) => `¥${yuan(o.amountMinor)}` },
    {
      title: '状态',
      render: (_, o) => (
        <StatusTag
          tone={o.status === 'PAID' ? 'success' : o.status === 'PENDING' ? 'warning' : 'neutral'}
        >
          {orderStatusLabel[o.status]}
        </StatusTag>
      ),
    },
    {
      title: '操作',
      align: 'right',
      render: (_, o) =>
        o.paymentProvider === 'WECHAT' ? (
          <Space>
            <Button type="link" loading={busy} onClick={() => void queryWechat(o)}>
              查询微信订单
            </Button>
            {o.status === 'PAID' && (
              <Button type="link" onClick={() => choosePayment(o, true)}>
                登记线下退款
              </Button>
            )}
          </Space>
        ) : o.status === 'PENDING' || o.status === 'PAID' ? (
          <Button type="link" onClick={() => choosePayment(o, o.status === 'PAID')}>
            {o.status === 'PENDING' ? '确认线下收款' : '登记线下退款'}
          </Button>
        ) : (
          '—'
        ),
    },
  ];
  const recentOrders = (
    <section className="panel-surface" aria-label="最近订阅">
      <SectionHeading
        title="最近订阅"
        description="最近提交的订阅申请与开通状态"
        actions={
          <Button type="link" onClick={() => setActiveTab('orders')}>
            查看全部
          </Button>
        }
      />
      <Table
        rowKey="id"
        loading={loading}
        dataSource={orders.items.slice(0, 5)}
        pagination={false}
        scroll={{ x: 600 }}
        columns={orderColumns}
      />
    </section>
  );
  return (
    <>
      <PageHeading
        title={activeTab === 'payments' ? '微信支付与对账' : '套餐与积分'}
        description={
          activeTab === 'payments'
            ? '配置 Native 扫码收款，核对交易账单与到账状态。'
            : '管理 30 天订阅套餐与用户积分。'
        }
        actions={
          activeTab !== 'payments' && (
            <Button type="primary" icon={<Icon name="plus" size={18} />} onClick={() => edit(null)}>
              新建套餐
            </Button>
          )
        }
      />
      {error && <Alert className="page-feedback" type="error" showIcon message={error} />}
      {notice && (
        <Alert
          className="page-feedback"
          type="success"
          showIcon
          closable
          onClose={() => setNotice('')}
          message={notice}
        />
      )}
      <Tabs
        className="module-tabs"
        activeKey={activeTab}
        onChange={(key) => {
          setActiveTab(key);
          if (key === 'plans') setPage(1);
        }}
        tabBarExtraContent={
          activeTab === 'payments' ? undefined : <span className="subtle-badge">按月订阅</span>
        }
        items={[
          {
            key: 'plans',
            label: '套餐配置',
            children: (
              <>
                {loading && plans.length === 0 ? (
                  <div className="plan-grid">
                    <div className="plan-card">
                      <Skeleton active />
                    </div>
                    <div className="plan-card">
                      <Skeleton active />
                    </div>
                  </div>
                ) : plans.length === 0 ? (
                  <div className="panel-surface empty-plans">
                    <span className="plan-icon">
                      <Icon name="cube" size={26} />
                    </span>
                    <h2>创建你的第一个套餐</h2>
                    <p>设置月费和每期积分，上架后用户即可申请订阅。</p>
                    <Button onClick={() => edit(null)}>创建第一个套餐</Button>
                  </div>
                ) : (
                  <div className="plan-grid">
                    {orderedPlans.map((p) => (
                      <article className="plan-card" key={p.id} aria-label={p.name}>
                        <div className="plan-card-header">
                          <div>
                            <h2>{p.name}</h2>
                            <span className="plan-code">{p.code.toUpperCase()}</span>
                          </div>
                          <StatusTag tone={p.enabled ? 'success' : 'neutral'}>
                            {p.enabled ? '已上架' : '已下架'}
                          </StatusTag>
                        </div>
                        <div className="plan-price">
                          <strong>{price(p.versions[0]!.priceMinor)}</strong>
                          <span>/ 30 天</span>
                        </div>
                        <div className="plan-credit">
                          <span>每期积分</span>
                          <strong>{displayCredits(p.versions[0]!.periodCredits)}</strong>
                        </div>
                        <div className="plan-detail">
                          <span>计费周期</span>
                          <span>每期固定 30 天</span>
                        </div>
                        <div className="plan-detail">
                          <span>当前版本</span>
                          <span>v{p.versions[0]!.version}</span>
                        </div>
                        <div className="plan-footer">
                          <Button aria-label={`编辑 ${p.name}`} onClick={() => edit(p)}>
                            编辑套餐
                          </Button>
                          <span>未使用积分到期作废</span>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
                <Alert
                  className="billing-note"
                  type="info"
                  showIcon
                  message="积分按每期 30 天（720 小时）的套餐周期管理，未使用积分到期作废，不结转。"
                />
                <details className="policy-details">
                  <summary>查看订阅与套餐调整规则</summary>
                  <p>
                    成功开通起有效 30
                    天，发放完整积分。可提前续订下一期，不自动扣费。升级按新套餐全价支付，替换积分并重新计算
                    30
                    天；已付下期顺延保留，不退款。套餐下架仅阻止新申请，已确认的订阅及积分继续有效。
                  </p>
                </details>
                {recentOrders}
                {plans.length > 0 && (
                  <div className="history-list">
                    {plans.map((p) => (
                      <details key={p.id}>
                        <summary>{p.name} · 历史版本</summary>
                        {p.versions.map((v) => (
                          <p key={v.id}>
                            v{v.version} · ¥{yuan(v.priceMinor)}/30天 ·{' '}
                            {displayCredits(v.periodCredits)} 积分 · {date(v.createdAt)}
                          </p>
                        ))}
                      </details>
                    ))}
                  </div>
                )}
              </>
            ),
          },
          {
            key: 'orders',
            label: '订阅订单',
            children: (
              <section className="panel-surface">
                <SectionHeading
                  title="订阅订单"
                  description="核对线下收款、开通订阅并记录退款"
                  actions={
                    <Button
                      aria-label="刷新订阅订单"
                      type="text"
                      icon={<Icon name="refresh" size={18} />}
                      onClick={() => setRevision((v) => v + 1)}
                    />
                  }
                />
                <Table
                  rowKey="id"
                  loading={loading}
                  dataSource={orders.items}
                  scroll={{ x: 1100 }}
                  pagination={{
                    current: page,
                    total: orders.total,
                    pageSize: 20,
                    showSizeChanger: false,
                    onChange: setPage,
                  }}
                  columns={[
                    ...orderColumns.slice(0, 2),
                    { title: '订单号', dataIndex: 'orderNo', ellipsis: true, width: 190 },
                    ...orderColumns.slice(2, 3),
                    { title: '积分', dataIndex: 'periodCredits', render: displayCredits },
                    {
                      title: '有效周期（北京时间）',
                      render: (_, o) => (
                        <>
                          {o.scheduleConfirmed
                            ? date(o.startsAt)
                            : o.kind === 'RENEW'
                              ? `预计 ${date(o.startsAt)} 生效`
                              : '成功开通后生效'}
                          <br />
                          <span className="secondary-text">
                            {o.scheduleConfirmed ? `至 ${date(o.endsAt)}` : '有效期 30 天'}
                          </span>
                          {o.terminatedAt && (
                            <div className="secondary-text">
                              已于 {date(o.terminatedAt)} 升级结束
                            </div>
                          )}
                        </>
                      ),
                    },
                    ...orderColumns.slice(3),
                  ]}
                />
              </section>
            ),
          },
          {
            key: 'accounts',
            label: '用户积分',
            children: (
              <Space className="module-stack" direction="vertical" size="large">
                <div className="panel-surface">
                  <SectionHeading
                    title="用户积分"
                    description="选择用户查看独立账户、有效订阅与积分明细"
                  />
                  <Select
                    className="billing-user-picker"
                    aria-label="选择积分用户"
                    showSearch
                    filterOption={false}
                    onSearch={setSearch}
                    placeholder="搜索用户名或邮箱，选择用户"
                    options={users.map((u) => ({ value: u.id, label: u.username }))}
                    value={selectedUser}
                    onChange={(v) => {
                      setSelectedUser(v);
                      setSummary(undefined);
                      setLedger({ items: [], page: 1, total: 0 });
                      setLedgerPage(1);
                    }}
                  />
                </div>
                {accountLoading && !summary && (
                  <Card>
                    <Skeleton active />
                  </Card>
                )}
                {summary && (
                  <Card>
                    <Descriptions
                      items={[
                        {
                          key: 'available',
                          label: '可用积分',
                          children: displayCredits(summary.available),
                        },
                        { key: 'held', label: '冻结积分', children: displayCredits(summary.held) },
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
                    loading={accountLoading}
                    dataSource={ledger.items}
                    scroll={{ x: 700 }}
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
            children: <Payments />,
          },
        ]}
      />
      <Modal
        title="微信订单查询结果"
        open={Boolean(wechatResult)}
        onCancel={() => setWechatResult(undefined)}
        footer={<Button onClick={() => setWechatResult(undefined)}>关闭</Button>}
      >
        {wechatResult && (
          <Descriptions
            column={1}
            items={[
              { key: 'order', label: '订单号', children: wechatResult.orderNo },
              {
                key: 'state',
                label: '微信状态',
                children: paymentStatusLabel[wechatResult.paymentStatus ?? ''] ?? '未创建支付',
              },
              {
                key: 'transaction',
                label: '微信交易号',
                children: wechatResult.transactionId ?? '—',
              },
              {
                key: 'fulfillment',
                label: '套餐',
                children:
                  wechatResult.orderStatus === 'REFUNDED'
                    ? '已登记退款，套餐已撤销'
                    : wechatResult.fulfillment === 'FULFILLED'
                      ? '已开通'
                      : (wechatResult.reviewReason ?? '未开通'),
              },
              { key: 'error', label: '查询', children: wechatResult.lastError ?? '已完成' },
            ]}
          />
        )}
      </Modal>
      <Modal
        title={editing ? '编辑套餐' : '新增套餐'}
        open={editing !== undefined}
        onCancel={() => {
          if (!busy) setEditing(undefined);
        }}
        footer={null}
        destroyOnHidden
      >
        <p className="dialog-description">价格与积分调整会生成新版本，已付周期保持原权益。</p>
        <Form form={form} layout="vertical" onFinish={save}>
          <Form.Item
            name="code"
            label="套餐标识"
            rules={[{ required: true, pattern: /^[a-z][a-z0-9_-]{1,79}$/ }]}
          >
            <Input disabled={Boolean(editing)} placeholder="例如 starter" />
          </Form.Item>
          <Form.Item name="name" label="套餐名称" rules={[{ required: true, whitespace: true }]}>
            <Input maxLength={100} placeholder="例如 入门套餐" />
          </Form.Item>
          <div className="form-grid">
            <Form.Item
              name="priceYuan"
              label="每期价格（人民币元）"
              rules={[
                {
                  required: true,
                  pattern: /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/,
                  message: '输入人民币金额，最多两位小数',
                },
              ]}
            >
              <Input inputMode="decimal" prefix="¥" />
            </Form.Item>
            <Form.Item name="periodCredits" label="每期积分" rules={[creditInputRule(true)]}>
              <Input inputMode="decimal" />
            </Form.Item>
          </div>
          <Form.Item name="enabled" label="上架状态" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'yes', label: '上架' },
                { value: 'no', label: '下架' },
              ]}
            />
          </Form.Item>
          {error && <Alert type="error" message={error} />}
          <Button type="primary" block htmlType="submit" loading={busy}>
            保存套餐
          </Button>
        </Form>
      </Modal>
      <Modal
        title={payment?.refund ? '登记已完成的线下退款' : '确认已收到线下款项'}
        open={Boolean(payment)}
        onCancel={() => {
          if (!busy) {
            setPayment(undefined);
            setReason('');
          }
        }}
        onOk={confirm}
        confirmLoading={busy}
        okButtonProps={{ disabled: reason.trim().length < 2 }}
      >
        <div className="payment-summary">
          <span>
            {payment?.order.username} · {payment?.order.planName}
          </span>
          <strong>¥{payment ? yuan(payment.order.amountMinor) : ''}</strong>
        </div>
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
        {error && <Alert type="error" message={error} />}
      </Modal>
    </>
  );
}
