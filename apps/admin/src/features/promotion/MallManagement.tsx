import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Descriptions, Form, Input, Select, Space, Switch, Table } from 'antd';
import { api, getCsrfToken, messageOf } from '../../../../../packages/client/src';
import { handleImagePaste } from '../../../../../packages/client/src/clipboard-images';
import { CREDIT_PATTERN } from '../../../../../packages/contracts/src/credits';
import {
  redemptionStatusLabels,
  subscriptionRedemptionPhaseLabels,
  type AdminPromotionProduct,
  type AdminPromotionRedemption,
  type PromotionList,
  type PromotionProduct,
  type PromotionUserGroup,
  type RedemptionAction,
  type RedemptionStatus,
} from '../../../../../packages/contracts/src/promotion';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';

const root = '/admin/promotion/mall';
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});

const decimalRules = [
  { required: true },
  { pattern: CREDIT_PATTERN, message: '请输入最多两位小数的正数' },
];

function usePaged<T>(path: string, extra = '') {
  const [page, setPage] = useState(1);
  const [revision, reload] = useState(0);
  const [list, setList] = useState<PromotionList<T>>({ items: [], total: 0 });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api<PromotionList<T>>(root + path + '?page=' + page + extra)
      .then((result) => {
        if (active) setList(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, revision, path, extra]);

  function load(nextPage = page) {
    setError('');
    setLoading(true);
    if (nextPage === page) reload((value) => value + 1);
    else setPage(nextPage);
  }
  return {
    list,
    error,
    loading,
    load,
    pagination: {
      current: page,
      pageSize: 20,
      total: list.total,
      showSizeChanger: false,
      onChange: load,
    },
  };
}

function productImage(product: PromotionProduct) {
  return '/api/v1' + root + '/products/' + product.id + '/image?v=' + product.revision;
}

function createProduct() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const id = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
  return {
    id,
    name: '',
    pointCost: '',
    kind: 'CASH',
    cashAmount: '',
    active: false,
    revision: 0,
    groupIds: [],
  } satisfies AdminPromotionProduct;
}

type ProductFields = Pick<PromotionProduct, 'name' | 'pointCost' | 'active' | 'kind'> & {
  cashAmount?: string;
  planId?: string;
  audience: 'ALL' | 'GROUPS';
  groupIds?: string[];
};
type PlanOption = { id: string; name: string; enabled: boolean };

export function MallProducts() {
  const { list, error, loading, load, pagination } = usePaged<AdminPromotionProduct>('/products');
  const [selected, setSelected] = useState<AdminPromotionProduct>();
  const [groups, setGroups] = useState<PromotionUserGroup[]>([]);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [optionsError, setOptionsError] = useState('');
  const [optionsRevision, reloadOptions] = useState(0);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<PromotionUserGroup[]>('/admin/user-groups'),
      api<PlanOption[]>(root + '/subscription-plans'),
    ])
      .then(([groupOptions, planOptions]) => {
        if (!active) return;
        setGroups(groupOptions);
        setPlans(planOptions);
      })
      .catch((cause: unknown) => {
        if (active) setOptionsError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [optionsRevision]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  function open(product: AdminPromotionProduct) {
    setSelected(product);
    setFile(undefined);
    setPreview('');
    setFormError('');
  }

  function close() {
    setSelected(undefined);
    setFile(undefined);
    setPreview('');
  }

  function selectImage(next: File | undefined) {
    setFile(next);
    setPreview(next ? URL.createObjectURL(next) : '');
  }

  async function save(values: ProductFields) {
    if (!selected || savingRef.current) return;
    if (!selected.revision && !file) {
      setFormError('请上传商品图');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setFormError('');
    try {
      const body = new FormData();
      const { kind, name, pointCost, active, groupIds, audience, cashAmount, planId } = values;
      body.set(
        'data',
        JSON.stringify({
          id: selected.id,
          revision: selected.revision,
          kind,
          name,
          pointCost,
          active,
          groupIds: audience === 'GROUPS' ? groupIds : [],
          ...(kind === 'CASH' ? { cashAmount } : { planId }),
        }),
      );
      if (file) body.set('file', file);
      const response = await fetch('/api/v1' + root + '/products/save', {
        method: 'POST',
        body,
        headers: { 'x-csrf-token': await getCsrfToken() },
        credentials: 'same-origin',
      });
      if (!response.ok) {
        const result = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(result?.message ?? '保存商品失败');
      }
      const targetPage = selected.revision ? pagination.current : 1;
      close();
      load(targetPage);
    } catch (cause) {
      setFormError(messageOf(cause));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const previewSrc = preview || (selected?.revision ? productImage(selected) : '');

  return (
    <>
      <Card
        title={
          <Space wrap>
            <Button type="primary" onClick={() => open(createProduct())}>
              新增商品
            </Button>
            <Button
              onClick={() => {
                setOptionsError('');
                reloadOptions((value) => value + 1);
                load();
              }}
            >
              刷新
            </Button>
          </Space>
        }
      >
        {(error || optionsError) && <Alert type="error" showIcon message={error || optionsError} />}
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          scroll={{ x: 850 }}
          dataSource={list.items}
          pagination={pagination}
          columns={[
            {
              title: '商品图',
              width: 80,
              render: (_, row) => (
                <img
                  src={productImage(row)}
                  width={52}
                  height={39}
                  style={{ borderRadius: 4, objectFit: 'cover' }}
                  alt=""
                />
              ),
            },
            { title: '商品名', dataIndex: 'name' },
            { title: '所需积分', dataIndex: 'pointCost' },
            {
              title: '兑换内容',
              render: (_, row) =>
                row.kind === 'CASH' ? '¥' + row.cashAmount : row.planName + ' · 30 天',
            },
            {
              title: '可见范围',
              render: (_, row) =>
                row.groupIds.length
                  ? row.groupIds
                      .map((id) => groups.find((group) => group.id === id)?.name ?? '指定用户组')
                      .join('、')
                  : '全部登录用户',
            },
            {
              title: '状态',
              render: (_, row) => (
                <StatusBadge tone={row.active ? 'success' : 'neutral'}>
                  {row.active
                    ? row.kind === 'SUBSCRIPTION' && !row.planEnabled
                      ? '套餐已下架'
                      : '已上架'
                    : '已下架'}
                </StatusBadge>
              ),
            },
            {
              title: '操作',
              render: (_, row) => (
                <Button type="link" onClick={() => open(row)}>
                  编辑
                </Button>
              ),
            },
          ]}
        />
      </Card>
      {selected && (
        <WorkDrawer
          open
          busy={saving}
          title={selected.revision ? '编辑商城商品' : '新增商城商品'}
          onClose={close}
        >
          {formError && <Alert type="error" showIcon message={formError} />}
          <Form<ProductFields>
            key={selected.id}
            initialValues={{ ...selected, audience: selected.groupIds.length ? 'GROUPS' : 'ALL' }}
            layout="vertical"
            disabled={saving}
            onFinish={(values) => void save(values)}
          >
            <Form.Item label="商品名" name="name" rules={[{ required: true, whitespace: true }]}>
              <Input maxLength={100} />
            </Form.Item>
            <Form.Item
              label="商品图"
              htmlFor="promotion-product-image"
              required={!selected.revision}
              extra="JPEG、PNG 或 WebP，最大 10 MiB。"
            >
              {previewSrc && (
                <img
                  src={previewSrc}
                  alt="商品图预览"
                  style={{
                    display: 'block',
                    width: 160,
                    aspectRatio: '4 / 3',
                    objectFit: 'cover',
                    marginBottom: 8,
                  }}
                />
              )}
              <input
                id="promotion-product-image"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={saving}
                onChange={(event) => selectImage(event.currentTarget.files?.[0])}
                onPaste={(event) => {
                  if (!saving) {
                    handleImagePaste(event, ([image]) => {
                      if (image) {
                        event.currentTarget.value = '';
                        selectImage(image);
                      }
                    });
                  }
                }}
                title="聚焦后可粘贴图片"
              />
            </Form.Item>
            <Form.Item label="所需积分" name="pointCost" rules={decimalRules}>
              <Input inputMode="decimal" maxLength={20} />
            </Form.Item>
            <Form.Item label="商品类型" name="kind" rules={[{ required: true }]}>
              <Select
                options={[
                  { value: 'CASH', label: '现金奖励' },
                  { value: 'SUBSCRIPTION', label: '平台订阅' },
                ]}
              />
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(prev, next) => prev.kind !== next.kind}>
              {({ getFieldValue }) =>
                getFieldValue('kind') === 'SUBSCRIPTION' ? (
                  <Form.Item label="正式套餐" name="planId" rules={[{ required: true }]}>
                    <Select
                      options={plans.map((plan) => ({
                        value: plan.id,
                        label: plan.name + (plan.enabled ? '' : '（已下架）'),
                      }))}
                    />
                  </Form.Item>
                ) : (
                  <Form.Item label="现金金额（元）" name="cashAmount" rules={decimalRules}>
                    <Input inputMode="decimal" maxLength={13} />
                  </Form.Item>
                )
              }
            </Form.Item>
            <Form.Item label="可见范围" name="audience" rules={[{ required: true }]}>
              <Select
                options={[
                  { value: 'ALL', label: '全部登录用户' },
                  { value: 'GROUPS', label: '指定用户组' },
                ]}
              />
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(prev, next) => prev.audience !== next.audience}>
              {({ getFieldValue }) =>
                getFieldValue('audience') === 'GROUPS' && (
                  <Form.Item
                    label="可见用户组"
                    name="groupIds"
                    rules={[
                      { type: 'array', required: true, min: 1, message: '请选择至少一个用户组' },
                    ]}
                  >
                    <Select
                      mode="multiple"
                      maxCount={50}
                      options={groups.map((group) => ({ value: group.id, label: group.name }))}
                    />
                  </Form.Item>
                )
              }
            </Form.Item>
            <Form.Item label="上架" name="active" valuePropName="checked">
              <Switch aria-label="上架" />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>
              保存商品
            </Button>
          </Form>
        </WorkDrawer>
      )}
    </>
  );
}

const outcomes = {
  reject: '拒绝兑换并退分',
  close: '确认未打款并关闭退分',
  release: '确认未打款，退回待打款',
} as const;
type Outcome = keyof typeof outcomes;
type ConfirmFields = { paidAmount: string; transactionNo: string };

function RedemptionDetail({
  row,
  busy,
  submit,
  reveal,
}: {
  row: AdminPromotionRedemption;
  busy: boolean;
  submit: (action: RedemptionAction) => void;
  reveal: () => Promise<{ alipayAccount: string } | undefined>;
}) {
  const [alipayAccount, setAlipayAccount] = useState('');
  const negative = row.balance.startsWith('-');
  const available: Outcome[] = row.canCancelSubscription
    ? ['close']
    : row.status === 'PENDING'
      ? ['reject']
      : row.status === 'APPROVED'
        ? ['close']
        : row.canProcess
          ? ['release', 'close']
          : [];

  return (
    <Space direction="vertical" size="middle" style={{ display: 'flex' }}>
      <Descriptions
        size="small"
        column={1}
        items={[
          { key: 'id', label: '兑换单号', children: row.id },
          { key: 'user', label: '申请用户', children: row.username },
          { key: 'product', label: '兑换商品', children: row.productName },
          {
            key: 'price',
            label: '所需推广积分',
            children: row.pointCost,
          },
          ...(row.subscription
            ? [
                { key: 'plan', label: '订阅套餐', children: row.subscription.planName },
                {
                  key: 'period',
                  label: '订阅时段',
                  children: dateTime.formatRange(
                    new Date(row.subscription.startsAt),
                    new Date(row.subscription.terminatedAt ?? row.subscription.endsAt),
                  ),
                },
              ]
            : [{ key: 'cash', label: '现金金额', children: '¥' + row.cashAmount }]),
          { key: 'balance', label: '当前推广积分余额', children: row.balance },
          {
            key: 'status',
            label: '状态',
            children: row.subscription
              ? subscriptionRedemptionPhaseLabels[row.subscription.phase]
              : redemptionStatusLabels[row.status],
          },
          ...(row.claimedAt
            ? [
                {
                  key: 'claimed',
                  label: '领取时间',
                  children: dateTime.format(new Date(row.claimedAt)),
                },
              ]
            : []),
          ...(!row.subscription
            ? [
                {
                  key: 'account',
                  label: '支付宝收款账号',
                  children: (
                    <Space wrap>
                      {alipayAccount || row.maskedAccount}
                      {row.canReveal && !alipayAccount && (
                        <Button
                          size="small"
                          disabled={busy}
                          onClick={async () => {
                            const result = await reveal();
                            if (result) setAlipayAccount(result.alipayAccount);
                          }}
                        >
                          查看完整账号
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]
            : []),
          ...(row.transactionNo
            ? [{ key: 'transaction', label: '支付宝交易流水号', children: row.transactionNo }]
            : []),
          ...(row.paidAt
            ? [
                {
                  key: 'payout',
                  label: '确认打款时间',
                  children: dateTime.format(new Date(row.paidAt)),
                },
              ]
            : []),
          ...(row.reason ? [{ key: 'reason', label: '处理原因', children: row.reason }] : []),
        ]}
      />
      {row.status === 'PENDING' && (
        <Button
          type="primary"
          disabled={busy}
          onClick={() => submit({ action: 'approve', revision: row.revision })}
        >
          审核通过
        </Button>
      )}
      {row.status === 'APPROVED' && (
        <Space wrap>
          <Button
            type="primary"
            disabled={busy || negative}
            onClick={() => submit({ action: 'claim', revision: row.revision })}
          >
            领取打款
          </Button>
          {negative && <span>用户余额为负，余额恢复后可领取。</span>}
        </Space>
      )}
      {row.status === 'PROCESSING' &&
        (row.canProcess ? (
          <>
            <Alert
              type="info"
              message={
                row.canReveal
                  ? '请在支付宝核对转账结果。结果未知时保留处理中。'
                  : '原领取人已停用或失去管理员权限。请核对既有转账结果后再处理。'
              }
            />
            <Form<ConfirmFields>
              layout="vertical"
              disabled={busy}
              onFinish={(fields) =>
                submit({ ...fields, action: 'confirm', revision: row.revision })
              }
            >
              <Form.Item
                label="支付宝交易流水号"
                name="transactionNo"
                rules={[
                  { required: true },
                  { pattern: /^\d{8,64}$/, message: '请输入 8–64 位数字' },
                ]}
              >
                <Input maxLength={64} inputMode="numeric" />
              </Form.Item>
              <Form.Item label="实付金额（元）" name="paidAmount" rules={decimalRules}>
                <Input
                  inputMode="decimal"
                  maxLength={13}
                  placeholder={row.cashAmount ?? undefined}
                />
              </Form.Item>
              <Button type="primary" htmlType="submit">
                确认已打款
              </Button>
            </Form>
          </>
        ) : (
          <Alert type="info" message="此单由另一位管理员处理。" />
        ))}
      {available.length > 0 && (
        <Form<{ action: Outcome; reason: string }>
          layout="vertical"
          disabled={busy}
          initialValues={{ action: available[0] }}
          onFinish={({ action, reason }) => submit({ action, reason, revision: row.revision })}
        >
          <Form.Item label="处理方式" name="action" rules={[{ required: true }]}>
            <Select
              options={available.map((action) => ({
                value: action,
                label: row.canCancelSubscription ? '撤销待生效订阅并退分' : outcomes[action],
              }))}
            />
          </Form.Item>
          <Form.Item
            label="处理原因"
            name="reason"
            rules={[{ required: true, whitespace: true, min: 2 }]}
          >
            <Input.TextArea maxLength={500} />
          </Form.Item>
          <Button htmlType="submit">提交处理</Button>
        </Form>
      )}
    </Space>
  );
}

export function MallRedemptions() {
  const [status, setStatus] = useState<RedemptionStatus | ''>('');
  const { list, error, loading, load, pagination } = usePaged<AdminPromotionRedemption>(
    '/redemptions',
    status ? '&status=' + status : '',
  );
  const [selected, setSelected] = useState<AdminPromotionRedemption>();
  const [drawerError, setDrawerError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const path = '/redemptions/';

  async function work<T>(operation: () => Promise<T>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDrawerError('');
    try {
      return await operation();
    } catch (cause) {
      setDrawerError(messageOf(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const detail = (id: string) => api<AdminPromotionRedemption>(root + path + id);

  return (
    <>
      <Card
        title={
          <Space wrap>
            <Select
              aria-label="兑换状态"
              value={status}
              onChange={(value) => {
                setStatus(value);
                load(1);
              }}
              style={{ minWidth: 140 }}
              options={[
                { value: '', label: '全部状态' },
                ...Object.entries(redemptionStatusLabels).map(([value, label]) => ({
                  value,
                  label,
                })),
              ]}
            />
            <Button onClick={() => load()}>刷新</Button>
          </Space>
        }
      >
        {(error || (!selected && drawerError)) && (
          <Alert type="error" showIcon message={error || drawerError} />
        )}
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          scroll={{ x: 800 }}
          dataSource={list.items}
          pagination={pagination}
          columns={[
            { title: '申请用户', dataIndex: 'username' },
            { title: '商品名', dataIndex: 'productName' },
            {
              title: '兑换内容',
              render: (_, row) => row.subscription?.planName ?? '¥' + row.cashAmount,
            },
            { title: '支付宝', render: (_, row) => row.maskedAccount ?? '—' },
            {
              title: '状态',
              render: (_, row) => (
                <StatusBadge
                  tone={row.status === 'PAID' || row.status === 'FULFILLED' ? 'success' : 'neutral'}
                >
                  {row.subscription
                    ? subscriptionRedemptionPhaseLabels[row.subscription.phase]
                    : redemptionStatusLabels[row.status]}
                </StatusBadge>
              ),
            },
            { title: '提交时间', render: (_, row) => dateTime.format(new Date(row.createdAt)) },
            {
              title: '操作',
              render: (_, row) => (
                <Button
                  type="link"
                  disabled={busy}
                  onClick={() => void work(async () => setSelected(await detail(row.id)))}
                >
                  详情
                </Button>
              ),
            },
          ]}
        />
      </Card>
      {selected && (
        <WorkDrawer
          open
          busy={busy}
          title="兑换详情"
          onClose={() => {
            setSelected(undefined);
            setDrawerError('');
          }}
        >
          {drawerError && <Alert type="error" showIcon message={drawerError} />}
          <Button
            disabled={busy}
            onClick={() => void work(async () => setSelected(await detail(selected.id)))}
            style={{ marginBottom: 12 }}
          >
            刷新详情
          </Button>
          <RedemptionDetail
            key={selected.id + ':' + selected.revision}
            row={selected}
            busy={busy}
            reveal={() =>
              work(() =>
                api<{ alipayAccount: string }>(root + path + selected.id + '/account', 'POST'),
              )
            }
            submit={(action) =>
              void work(async () => {
                await api(root + path + selected.id + '/action', 'POST', action);
                load();
                setSelected(await detail(selected.id));
              })
            }
          />
        </WorkDrawer>
      )}
    </>
  );
}
