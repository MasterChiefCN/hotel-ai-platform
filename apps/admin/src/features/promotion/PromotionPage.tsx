import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Space,
  Switch,
  Table,
  Tabs,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import type {
  AdminPromotionOrder,
  PromotionRules,
  PromotionSummary,
} from '../../../../../packages/contracts/src/promotion';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { MallProducts, MallRedemptions } from './MallManagement';

const states = { WECHAT_REFUND: '微信退款待核对', PAYMENT_AMOUNT: '实付金额待核对' };
const asYuan = (minor: string | null) =>
  minor === null ? '待核对' : `¥${creditsString(BigInt(minor))}`;
const percent = (bps: number) => creditsString(BigInt(bps));
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});
const adjustmentId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

type RuleFields = Omit<PromotionRules, 'revision' | 'directBps' | 'indirectBps'> & {
  direct: string;
  indirect: string;
};
type Adjustment = { username: string; amount: string; reason: string };
type Refund = { refundNo: string; completeReview: boolean };

export default function PromotionPage() {
  const [rulesForm] = Form.useForm<RuleFields>();
  const [adjustForm] = Form.useForm<Adjustment>();
  const [rule, setRule] = useState<PromotionRules>();
  const [revision, refresh] = useState(0);
  const [items, setItems] = useState<AdminPromotionOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [selected, setSelected] = useState<AdminPromotionOrder>();
  const [account, setAccount] = useState<PromotionSummary & { username: string }>();
  const [accountPage, setAccountPage] = useState(1);
  const adjustmentRequest = useRef<{ id: string; fingerprint: string }>(null);

  function applyRules(next: PromotionRules) {
    setRule(next);
    rulesForm.setFieldsValue({
      enabled: next.enabled,
      manualEnabled: next.manualEnabled,
      holdHours: next.holdHours,
      direct: percent(next.directBps),
      indirect: percent(next.indirectBps),
    });
  }

  async function loadRules() {
    try {
      applyRules(await api<PromotionRules>('/admin/promotion'));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  useEffect(() => {
    let active = true;
    api<PromotionRules>('/admin/promotion')
      .then((next) => {
        if (!active) return;
        setRule(next);
        rulesForm.setFieldsValue({
          enabled: next.enabled,
          manualEnabled: next.manualEnabled,
          holdHours: next.holdHours,
          direct: percent(next.directBps),
          indirect: percent(next.indirectBps),
        });
      })
      .catch((e: unknown) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [rulesForm]);

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ page: String(page), search, review: String(review) });
    api<{ items: AdminPromotionOrder[]; total: number }>(`/admin/promotion/orders?${query}`)
      .then((response) => {
        if (active) {
          setItems(response.items);
          setTotal(response.total);
        }
      })
      .catch((e: unknown) => {
        if (active) setError(messageOf(e));
      })
      .finally(() => {
        if (active) setOrdersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, search, review, revision]);

  function reloadOrders() {
    setOrdersLoading(true);
    refresh((value) => value + 1);
  }

  async function work(action: () => Promise<string>) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      setSuccess(await action());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function save({ direct, indirect, ...fields }: RuleFields) {
    if (!rule) return;
    return work(async () => {
      const next = await api<PromotionRules>('/admin/promotion', 'PATCH', {
        ...fields,
        revision: rule.revision,
        directBps: Number(parseCredits(direct)),
        indirectBps: Number(parseCredits(indirect)),
      });
      applyRules(next);
      return '推广规则已发布，将用于新订单';
    });
  }

  async function adjust(fields: Adjustment) {
    const fingerprint = JSON.stringify(fields);
    if (adjustmentRequest.current?.fingerprint !== fingerprint)
      adjustmentRequest.current = { id: adjustmentId(), fingerprint };
    const requestId = adjustmentRequest.current.id;
    return work(async () => {
      const result = await api<{ balance: string }>('/admin/promotion/adjust', 'POST', {
        ...fields,
        requestId,
      });
      adjustmentRequest.current = null;
      adjustForm.resetFields();
      setAccount(undefined);
      return `${fields.username} 的推广积分已扣减，当前余额 ${result.balance}`;
    });
  }

  async function viewAccount(username: string, nextPage = 1) {
    if (!username?.trim()) {
      setError('请输入要查询的用户名');
      return;
    }
    await work(async () => {
      const query = new URLSearchParams({ username, page: String(nextPage) });
      setAccount(
        await api<PromotionSummary & { username: string }>(`/admin/promotion/account?${query}`),
      );
      setAccountPage(nextPage);
      return '';
    });
  }

  const filters = (
    <Space wrap>
      <Input.Search
        allowClear
        placeholder="搜索订单号或购买人"
        aria-label="搜索订单号或购买人"
        onSearch={(value) => {
          setSearch(value.trim());
          setPage(1);
          reloadOrders();
        }}
      />
      <Checkbox
        checked={review}
        onChange={(event) => {
          setReview(event.target.checked);
          setPage(1);
          reloadOrders();
        }}
      >
        只看待核对
      </Checkbox>
      <Button onClick={reloadOrders}>刷新</Button>
    </Space>
  );

  return (
    <PageShell title="推广管理" description="管理推广奖励、积分商城和兑换打款。">
      {error && (
        <Alert type="error" showIcon message={error} closable onClose={() => setError('')} />
      )}
      {success && (
        <Alert type="success" showIcon message={success} closable onClose={() => setSuccess('')} />
      )}
      <Tabs
        items={[
          {
            key: 'rules',
            label: '奖励规则',
            children: (
              <Card loading={!rule && !error}>
                <Form
                  form={rulesForm}
                  layout="vertical"
                  onFinish={(fields) => void save(fields)}
                  disabled={!rule || busy}
                >
                  <Form.Item
                    label="开放推广中心"
                    name="enabled"
                    valuePropName="checked"
                    extra="开启后，用户可以生成海报和绑定推广来源。既有订单按下单时的规则结算。"
                  >
                    <Switch />
                  </Form.Item>
                  <Space wrap align="start">
                    <Form.Item label="一级奖励比例" name="direct" rules={[{ required: true }]}>
                      <InputNumber stringMode min="0" max="100" precision={2} suffix="%" />
                    </Form.Item>
                    <Form.Item label="二级奖励比例" name="indirect" rules={[{ required: true }]}>
                      <InputNumber stringMode min="0" max="100" precision={2} suffix="%" />
                    </Form.Item>
                    <Form.Item label="待结算时长" name="holdHours" rules={[{ required: true }]}>
                      <InputNumber min={0} max={720} precision={0} suffix="小时" />
                    </Form.Item>
                  </Space>
                  <Form.Item
                    label="线下确认收款参与计奖"
                    name="manualEnabled"
                    valuePropName="checked"
                  >
                    <Switch />
                  </Form.Item>
                  <Space wrap>
                    <Button type="primary" htmlType="submit" loading={busy}>
                      发布规则
                    </Button>
                    <Button onClick={() => void loadRules()}>读取当前规则</Button>
                    {rule && <span>当前版本 {rule.revision}</span>}
                  </Space>
                </Form>
                {!rule && error && <Button onClick={() => void loadRules()}>重新读取规则</Button>}
              </Card>
            ),
          },
          {
            key: 'orders',
            label: '推广订单',
            children: (
              <Card title={filters}>
                <Table
                  size="small"
                  rowKey="orderId"
                  loading={ordersLoading}
                  scroll={{ x: 760 }}
                  dataSource={items}
                  pagination={{
                    current: page,
                    pageSize: 20,
                    total,
                    showSizeChanger: false,
                    onChange: (index) => {
                      setPage(index);
                      reloadOrders();
                    },
                  }}
                  columns={[
                    { title: '订单号', dataIndex: 'orderNo' },
                    { title: '购买人', dataIndex: 'buyer' },
                    { title: '实付', render: (_, row) => asYuan(row.paidMinor) },
                    {
                      title: '状态',
                      render: (_, row) => (
                        <StatusBadge
                          tone={
                            row.reviewReason || row.paused
                              ? 'warning'
                              : row.settledAt
                                ? 'success'
                                : 'neutral'
                          }
                        >
                          {row.reviewReason
                            ? (states[row.reviewReason as keyof typeof states] ?? '待核对')
                            : row.paused
                              ? '已暂停'
                              : row.settledAt
                                ? '已结算'
                                : '待结算'}
                        </StatusBadge>
                      ),
                    },
                    {
                      title: '操作',
                      render: (_, row) => (
                        <Button type="link" onClick={() => setSelected(row)}>
                          详情
                        </Button>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'adjust',
            label: '积分账户',
            children: (
              <Card>
                <Form
                  form={adjustForm}
                  layout="vertical"
                  onFinish={(fields) => void adjust(fields)}
                  disabled={busy}
                >
                  <Form.Item label="用户名" name="username" rules={[{ required: true }]}>
                    <Input maxLength={32} />
                  </Form.Item>
                  <Form.Item
                    label="扣减积分"
                    name="amount"
                    rules={[{ required: true, pattern: /^(0|[1-9][0-9]{0,16})(\.[0-9]{1,2})?$/ }]}
                    extra="填入正数。扣减后的推广积分余额可以为负。"
                  >
                    <Input inputMode="decimal" maxLength={20} />
                  </Form.Item>
                  <Form.Item
                    label="扣减原因"
                    name="reason"
                    rules={[{ required: true, min: 2 }]}
                    extra="原因会显示在用户的积分明细中。"
                  >
                    <Input.TextArea maxLength={500} />
                  </Form.Item>
                  <Space wrap>
                    <Button type="primary" htmlType="submit" loading={busy}>
                      扣减积分
                    </Button>
                    <Button onClick={() => void viewAccount(adjustForm.getFieldValue('username'))}>
                      查询账户
                    </Button>
                  </Space>
                </Form>
                {account && (
                  <Card
                    size="small"
                    title={`${account.username} · 余额 ${account.balance} · 待到账 ${account.pending}`}
                    style={{ marginTop: 16 }}
                  >
                    <Table
                      size="small"
                      rowKey="id"
                      dataSource={account.entries}
                      loading={busy}
                      scroll={{ x: 540 }}
                      columns={[
                        { title: '积分变动', dataIndex: 'delta' },
                        { title: '原因', dataIndex: 'reason' },
                        {
                          title: '订单尾号',
                          dataIndex: 'orderRef',
                          render: (value: string | null) => value ?? '—',
                        },
                        {
                          title: '记账时间',
                          dataIndex: 'createdAt',
                          render: (value: string) => dateTime.format(new Date(value)),
                        },
                      ]}
                      pagination={{
                        current: accountPage,
                        pageSize: 20,
                        total: account.total,
                        showSizeChanger: false,
                        onChange: (index) => void viewAccount(account.username, index),
                      }}
                    />
                  </Card>
                )}
              </Card>
            ),
          },
          { key: 'products', label: '商城商品', children: <MallProducts /> },
          { key: 'redemptions', label: '兑换审核', children: <MallRedemptions /> },
        ]}
      />
      {selected && (
        <WorkDrawer open title="推广订单详情" busy={busy} onClose={() => setSelected(undefined)}>
          {error && <Alert type="error" showIcon message={error} />}
          <Descriptions
            size="small"
            column={1}
            items={[
              { key: 'order', label: '订单号', children: selected.orderNo },
              { key: 'buyer', label: '购买人', children: selected.buyer },
              {
                key: 'money',
                label: '实付 / 已退款',
                children: `${asYuan(selected.paidMinor)} / ${asYuan(selected.refundedMinor)}`,
              },
              { key: 'rule', label: '规则版本', children: selected.ruleRevision },
              {
                key: 'scheduled',
                label: '最早结算时间',
                children: dateTime.format(new Date(selected.settleAfter)),
              },
              {
                key: 'rewards',
                label: '奖励明细',
                children: (
                  <div>
                    {selected.rewards.map((reward) => (
                      <div key={reward.level}>
                        {reward.level} 级 · {reward.username} · {percent(reward.rateBps)}% · 已记账{' '}
                        {reward.credited} 分
                      </div>
                    ))}
                  </div>
                ),
              },
            ]}
          />
          {!selected.settledAt && (
            <Form
              layout="vertical"
              disabled={busy}
              onFinish={(value: { reason: string }) =>
                void work(async () => {
                  const result = await api<{ message: string }>(
                    `/admin/promotion/orders/${selected.orderId}/hold`,
                    'POST',
                    { ...value, paused: !selected.paused },
                  );
                  setSelected(undefined);
                  reloadOrders();
                  return result.message;
                })
              }
            >
              <Form.Item
                name="reason"
                label={selected.paused ? '恢复原因' : '暂停原因'}
                rules={[{ required: true, min: 2 }]}
              >
                <Input maxLength={500} />
              </Form.Item>
              <Button htmlType="submit">{selected.paused ? '恢复结算' : '暂停结算'}</Button>
            </Form>
          )}
          {selected.channel === 'WECHAT' && (
            <Card size="small" title="微信退款核对" style={{ marginTop: 16 }}>
              <Form<Refund>
                layout="vertical"
                initialValues={{ completeReview: false }}
                disabled={busy}
                onFinish={(value) =>
                  void work(async () => {
                    const result = await api<{ message: string }>(
                      `/admin/promotion/orders/${selected.orderId}/refund`,
                      'POST',
                      value,
                    );
                    setSelected(undefined);
                    reloadOrders();
                    return result.message;
                  })
                }
              >
                <Form.Item label="商户退款单号" name="refundNo" rules={[{ required: true }]}>
                  <Input maxLength={64} />
                </Form.Item>
                <Form.Item name="completeReview" valuePropName="checked">
                  <Checkbox>此订单的退款已全部核对，可解除暂停</Checkbox>
                </Form.Item>
                <Space wrap>
                  <Button type="primary" htmlType="submit">
                    核实并记账
                  </Button>
                  <Button
                    onClick={() =>
                      void work(async () => {
                        await api(
                          `/admin/billing/payments/wechat/orders/${selected.orderId}/query`,
                          'POST',
                        );
                        setSelected(undefined);
                        reloadOrders();
                        return '已刷新微信订单状态';
                      })
                    }
                  >
                    刷新微信订单
                  </Button>
                </Space>
              </Form>
            </Card>
          )}
        </WorkDrawer>
      )}
    </PageShell>
  );
}
