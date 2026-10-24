import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  type TableProps,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import { yuan, type PageResult } from '../../../packages/contracts/src/billing';
import {
  paymentStatusLabel,
  reconciliationStatusLabel,
  type NativePaymentView,
  type WechatSettingsView,
  type ReconciliationView,
  type PaymentDifference,
  type ReconciliationTotals,
} from '../../../packages/contracts/src/payments';
import { Icon, SectionHeading, StatusTag } from './ui';
const base = '/admin/billing/payments/wechat';
const date = (s: string) =>
  new Date(s).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
type Fields = {
  merchantId: string;
  appId: string;
  merchantSerial: string;
  verificationId: string;
  notifyUrl: string;
  apiV3Key: string;
  privateKey: string;
  verificationKey: string;
  currentPassword: string;
};
type Action =
  | { kind: 'test' }
  | { kind: 'toggle'; enabled: boolean }
  | { kind: 'reconcile'; idempotencyKey: string };
type Detail = {
  id: string;
  status: string;
  totals: ReconciliationTotals | null;
  items: PaymentDifference[];
  total: number;
  page: number;
  errorCode: string | null;
  fileHash: string | null;
};
export default function Payments() {
  const [activeTab, setActiveTab] = useState('configuration');
  const [settings, setSettings] = useState<WechatSettingsView>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form] = Form.useForm<Fields>();
  const [action, setAction] = useState<Action>();
  const [password, setPassword] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [billDate, setBillDate] = useState(() =>
    new Date(Date.now() + 8 * 3600000 - 86400000).toISOString().slice(0, 10),
  );
  const [configurations, setConfigurations] = useState<
    { id: string; merchantId: string; appId: string; createdAt: string }[]
  >([]);
  const [configurationId, setConfigurationId] = useState<string>();
  const [runs, setRuns] = useState<PageResult<ReconciliationView>>({
    items: [],
    total: 0,
    page: 1,
  });
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<Detail>();
  const [queryResult, setQueryResult] = useState<NativePaymentView>();
  const [orderId, setOrderId] = useState('');
  async function load() {
    try {
      const [s, c, r] = await Promise.all([
        api<WechatSettingsView>(base),
        api<typeof configurations>(`${base}/configurations`),
        api<PageResult<ReconciliationView>>(`${base}/reconciliations?page=${page}`),
      ]);
      setSettings(s);
      setConfigurations(c);
      setRuns(r);
      setConfigurationId((v) => v ?? s.configuration?.id);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  useEffect(() => {
    void load();
  }, [page]);
  useEffect(() => {
    if (!runs.items.some((r) => ['PENDING', 'RUNNING'].includes(r.status))) return;
    const timer = setInterval(() => {
      void load();
    }, 5000);
    return () => clearInterval(timer);
  }, [runs.items, page]);
  function confirm(a: Action) {
    setPassword('');
    setDialogError('');
    setAction(a);
  }
  async function execute() {
    if (!settings || !action) return;
    setBusy(true);
    setDialogError('');
    try {
      if (action.kind === 'reconcile') {
        await api(`${base}/reconciliations`, 'POST', {
          billDate,
          configurationId,
          idempotencyKey: action.idempotencyKey,
          currentPassword: password,
        });
        setNotice('对账任务已提交；Worker 将下载微信日账单并生成差异，请稍候查看结果。');
      } else {
        const s = await api<WechatSettingsView & { message?: string }>(
          action.kind === 'test' ? `${base}/test` : base,
          action.kind === 'test' ? 'POST' : 'PATCH',
          {
            revision: settings.revision,
            currentPassword: password,
            ...(action.kind === 'toggle' ? { enabled: action.enabled } : {}),
          },
        );
        setSettings(s);
        setNotice(
          s.message ??
            (s.enabled ? '微信 Native 已启用' : '微信 Native 已停用；历史订单仍可接收回调和查询'),
        );
      }
      setAction(undefined);
      setPassword('');
      await load();
    } catch (e) {
      setDialogError(messageOf(e));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }
  async function save(fields: Fields) {
    if (!settings) return;
    setBusy(true);
    setDialogError('');
    const { apiV3Key, privateKey, verificationKey, currentPassword, ...configuration } = fields;
    try {
      const s = await api<WechatSettingsView>(base, 'PATCH', {
        revision: settings.revision,
        enabled: false,
        configuration,
        credentials: { apiV3Key, privateKey, verificationKey },
        currentPassword,
      });
      setSettings(s);
      setEditing(false);
      form.resetFields();
      setNotice('配置已加密保存，请检查商户连接后启用。历史配置保留用于原订单核验。');
      await load();
    } catch (e) {
      setDialogError(messageOf(e));
      form.setFieldValue('currentPassword', '');
    } finally {
      setBusy(false);
    }
  }
  async function openDetail(id: string, currentPage = 1) {
    try {
      setDetail(await api<Detail>(`${base}/reconciliations/${id}?page=${currentPage}`));
    } catch (e) {
      setError(messageOf(e));
    }
  }
  async function query(id: string) {
    setBusy(true);
    setError('');
    try {
      setQueryResult(await api<NativePaymentView>(`${base}/orders/${id}/query`, 'POST'));
      setNotice('已查询微信订单；如补记到账，可重新执行日账单对账。');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const columns: TableProps<ReconciliationView>['columns'] = [
    { title: '账单日期（北京）', dataIndex: 'billDate', render: (v: string) => v.slice(0, 10) },
    {
      title: '状态',
      dataIndex: 'status',
      render: (v: string) => (
        <StatusTag tone={v === 'COMPLETED' ? 'success' : v === 'FAILED' ? 'error' : 'neutral'}>
          {reconciliationStatusLabel[v]}
        </StatusTag>
      ),
    },
    {
      title: '微信 / 本地',
      render: (_, r) => (r.totals ? `${r.totals.billRows} / ${r.totals.localRows}` : '—'),
    },
    {
      title: '账单金额',
      render: (_, r) => (r.totals ? `¥${yuan(r.totals.wechatAmountMinor)}` : '—'),
    },
    {
      title: '差异',
      render: (_, r) =>
        r.totals ? (
          <StatusTag tone={r.totals.differenceCount ? 'warning' : 'success'}>
            {r.totals.differenceCount ? `${r.totals.differenceCount} 项差异` : '全部一致'}
          </StatusTag>
        ) : (
          '—'
        ),
    },
    { title: '执行时间', dataIndex: 'createdAt', render: date },
    {
      title: '操作',
      render: (_, r) => (
        <Button type="link" onClick={() => void openDetail(r.id)}>
          查看结果
        </Button>
      ),
    },
  ];
  const c = settings?.configuration;
  const selectedRun = runs.items.find(
    (r) =>
      r.configurationId === configurationId && r.billDate.slice(0, 10) === billDate && r.totals,
  );
  return (
    <div className="module-stack payment-module">
      {error && <Alert type="error" showIcon message={error} />}
      {notice && (
        <Alert type="success" showIcon closable message={notice} onClose={() => setNotice('')} />
      )}
      <section className="panel-surface payment-provider" aria-label="微信支付状态">
        <span className="provider-icon">
          <Icon name="credits" size={27} />
        </span>
        <div>
          <div className="provider-title">
            <h2>微信 Native</h2>
            <StatusTag tone={settings?.enabled ? 'success' : 'neutral'}>
              {settings ? (settings.enabled ? '已启用' : '未启用') : '加载中'}
            </StatusTag>
          </div>
          <p className="settings-note">
            {c
              ? `商户号 ${c.merchantId} · 配置保存于 ${date(c.createdAt)}`
              : '配置商户信息后，可启用 Native 扫码收款。'}
          </p>
        </div>
        <Button onClick={() => setActiveTab('configuration')}>管理配置</Button>
      </section>
      <Tabs
        className="module-tabs payment-tabs"
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'configuration',
            label: '微信 Native 配置',
            children: (
              <section className="panel-surface payment-settings">
                <SectionHeading
                  title="微信 Native 扫码支付"
                  description="普通直连商户 · API v3 · 人民币"
                  actions={
                    <Switch
                      checked={settings?.enabled ?? false}
                      disabled={!settings || !c || !settings.testedAt || busy}
                      checkedChildren="启用"
                      unCheckedChildren="停用"
                      onChange={(enabled) => confirm({ kind: 'toggle', enabled })}
                    />
                  }
                />
                <Alert
                  type="info"
                  showIcon
                  message="用户扫码付款，到账后自动开通套餐"
                  description="需要商户已开通 Native 产品，AppID 已与商户号绑定；回调地址须可由微信公网通过 HTTPS 访问。不会自动续扣。"
                />
                <Descriptions
                  column={{ xs: 1, sm: 2 }}
                  style={{ marginTop: 20 }}
                  items={[
                    { key: 'mch', label: '商户号', children: c?.merchantId ?? '未配置' },
                    { key: 'app', label: 'AppID', children: c?.appId ?? '—' },
                    { key: 'serial', label: '商户证书序列号', children: c?.merchantSerial ?? '—' },
                    {
                      key: 'key',
                      label: '微信验签公钥 ID / 证书序列号',
                      children: c?.verificationId ?? '—',
                    },
                    {
                      key: 'secret',
                      label: '密钥状态',
                      children: settings?.hasCredentials ? '已加密保存，不回显' : '未配置',
                    },
                    {
                      key: 'tested',
                      label: '商户连接检查',
                      children: settings?.testedAt ? date(settings.testedAt) : '未检查',
                    },
                    {
                      key: 'notify',
                      label: '完整回调地址',
                      span: 2,
                      children: (
                        <span className="payment-callback-url">
                          {c?.effectiveNotifyUrl ?? '保存后生成'}
                        </span>
                      ),
                    },
                  ]}
                />
                <Space wrap>
                  <Button
                    disabled={!settings || settings.enabled || busy}
                    onClick={() => {
                      setDialogError('');
                      form.resetFields();
                      form.setFieldsValue(
                        c
                          ? {
                              merchantId: c.merchantId,
                              appId: c.appId,
                              merchantSerial: c.merchantSerial,
                              verificationId: c.verificationId,
                              notifyUrl: c.notifyUrl,
                            }
                          : { notifyUrl: 'https://你的域名/api/v1/payments/wechat/notify' },
                      );
                      setEditing(true);
                    }}
                  >
                    配置微信 Native
                  </Button>
                  <Button disabled={!c || busy} onClick={() => confirm({ kind: 'test' })}>
                    检查商户连接
                  </Button>
                </Space>
                <p className="muted">
                  修改配置前请先停用。私钥与 API v3
                  密钥只在服务端使用；推荐微信支付公钥模式，也可填微信平台证书 PEM。
                </p>
              </section>
            ),
          },
          {
            key: 'reconciliation',
            label: '支付对账',
            children: (
              <div className="payment-reconciliation">
                <section className="panel-surface payment-settings">
                  <SectionHeading
                    title="微信交易日账单对账"
                    description="核对微信交易账单与本地到账记录，查看并处理差异。"
                  />
                  <div className="reconciliation-toolbar">
                    <label>
                      账单日期（北京时间）
                      <Input
                        aria-label="账单日期"
                        type="date"
                        value={billDate}
                        onChange={(e) => setBillDate(e.target.value)}
                      />
                    </label>
                    <label>
                      商户配置版本
                      <Select
                        aria-label="商户配置版本"
                        value={configurationId}
                        onChange={setConfigurationId}
                        options={configurations.map((c) => ({
                          value: c.id,
                          label: `${c.merchantId} · ${date(c.createdAt)}`,
                        }))}
                      />
                    </label>
                    <Button
                      type="primary"
                      disabled={!configurationId || !billDate || busy}
                      onClick={() =>
                        confirm({ kind: 'reconcile', idempotencyKey: crypto.randomUUID() })
                      }
                    >
                      下载账单并对账
                    </Button>
                    <Button onClick={() => void load()}>刷新任务</Button>
                  </div>
                  <section className="reconciliation-stats" aria-label="选定账单汇总">
                    <div>
                      <span>账单金额</span>
                      <strong>
                        {selectedRun?.totals
                          ? `¥${yuan(selectedRun.totals.wechatAmountMinor)}`
                          : '—'}
                      </strong>
                    </div>
                    <div>
                      <span>一致订单</span>
                      <strong>{selectedRun?.totals?.matched ?? '—'}</strong>
                    </div>
                    <div>
                      <span>差异订单</span>
                      <strong>{selectedRun?.totals?.differenceCount ?? '—'}</strong>
                    </div>
                  </section>
                  <details className="policy-details reconciliation-rules">
                    <summary>查看对账说明</summary>
                    <p>选择日期和商户配置后，显示下方记录中最近一次已完成的对账汇总。</p>
                    <p>
                      支持过去 90 天；昨日账单通常需等今天 10:00
                      后。对账只记录差异，使用“查询微信订单”核实到账后才补记开通；不会根据 CSV
                      直接发积分。
                    </p>
                  </details>
                </section>
                <section className="panel-surface">
                  <SectionHeading
                    title="对账记录"
                    description="保留每次对账结果，可进入报告查看差异并主动查单。"
                  />
                  <Table
                    rowKey="id"
                    dataSource={runs.items}
                    columns={columns}
                    scroll={{ x: 1000 }}
                    pagination={{
                      current: page,
                      pageSize: 20,
                      total: runs.total,
                      onChange: setPage,
                      showSizeChanger: false,
                    }}
                  />
                </section>
                <section className="panel-surface payment-settings">
                  <SectionHeading
                    title="查询微信订单"
                    description="输入本系统订单 ID，向微信主动核查并补记已验证的到账。"
                  />
                  <Space.Compact className="full-width">
                    <Input
                      aria-label="本系统订单 ID"
                      placeholder="订单 UUID"
                      value={orderId}
                      onChange={(e) => setOrderId(e.target.value)}
                    />
                    <Button loading={busy} disabled={!orderId} onClick={() => void query(orderId)}>
                      查询微信订单
                    </Button>
                  </Space.Compact>
                </section>
              </div>
            ),
          },
        ]}
      />
      <Modal
        title="配置微信 Native"
        open={editing}
        onCancel={() => {
          if (!busy) {
            setEditing(false);
            form.resetFields();
          }
        }}
        footer={null}
        width={760}
        destroyOnHidden
      >
        <p className="dialog-description">
          保存时创建新的配置版本。留存的历史版本继续用于原订单，不会改写已有到账记录。
        </p>
        <Form form={form} layout="vertical" onFinish={save}>
          <div className="form-grid">
            <Form.Item
              name="merchantId"
              label="商户号 MchID"
              rules={[{ required: true, pattern: /^[0-9]{8,32}$/ }]}
            >
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="appId"
              label="AppID"
              rules={[{ required: true, pattern: /^wx[a-zA-Z0-9]{16}$/ }]}
            >
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="merchantSerial"
              label="商户 API 证书序列号"
              rules={[{ required: true }]}
            >
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="verificationId"
              label="微信支付公钥 ID / 平台证书序列号"
              rules={[{ required: true }]}
            >
              <Input autoComplete="off" placeholder="PUB_KEY_ID_…" />
            </Form.Item>
          </div>
          <Form.Item
            name="notifyUrl"
            label="公网 HTTPS 回调基础地址"
            rules={[{ required: true, type: 'url' }]}
            extra="以 /api/v1/payments/wechat/notify 结尾；系统自动附加配置版本 ID。"
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="apiV3Key"
            label="API v3 密钥（32 字符）"
            rules={[{ required: true, len: 32 }]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="privateKey" label="商户 API 证书私钥 PEM" rules={[{ required: true }]}>
            <Input.TextArea rows={4} autoComplete="off" placeholder="-----BEGIN PRIVATE KEY-----" />
          </Form.Item>
          <Form.Item
            name="verificationKey"
            label="微信支付公钥 / 平台证书 PEM"
            rules={[{ required: true }]}
          >
            <Input.TextArea rows={4} autoComplete="off" placeholder="-----BEGIN PUBLIC KEY-----" />
          </Form.Item>
          <Form.Item name="currentPassword" label="当前管理员密码" rules={[{ required: true }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          {dialogError && <Alert type="error" message={dialogError} />}
          <Button type="primary" block htmlType="submit" loading={busy}>
            加密保存配置
          </Button>
        </Form>
      </Modal>
      <Modal
        title={
          action?.kind === 'reconcile'
            ? '确认执行支付对账'
            : action?.kind === 'test'
              ? '检查微信商户连接'
              : '确认更改支付状态'
        }
        open={Boolean(action)}
        onCancel={() => {
          if (!busy) {
            setAction(undefined);
            setPassword('');
          }
        }}
        onOk={() => void execute()}
        confirmLoading={busy}
        okButtonProps={{ disabled: !password }}
      >
        <p>
          {action?.kind === 'reconcile'
            ? `下载 ${billDate} 的交易账单，记录订单差异，不发起付款或退款。`
            : action?.kind === 'test'
              ? '向微信查询随机测试单号，不创建支付、不扣费。'
              : '此操作影响新扫码订单；历史订单仍可核查到账。'}
        </p>
        <label>
          当前管理员密码
          <Input.Password
            aria-label="支付操作管理员密码"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {dialogError && <Alert type="error" message={dialogError} />}
      </Modal>
      <Modal
        title="支付对账结果"
        open={Boolean(detail)}
        onCancel={() => setDetail(undefined)}
        footer={<Button onClick={() => setDetail(undefined)}>关闭</Button>}
        width={1000}
      >
        {detail && (
          <>
            <p>
              {reconciliationStatusLabel[detail.status]}
              {detail.errorCode ? ` · ${detail.errorCode}` : ''}
            </p>
            {detail.totals && (
              <Alert
                type={detail.totals.differenceCount ? 'warning' : 'success'}
                message={`匹配 ${detail.totals.matched} 笔，差异 ${detail.totals.differenceCount} 笔`}
                description={`微信订单金额 ¥${yuan(detail.totals.wechatAmountMinor)}；本地到账订单金额 ¥${yuan(detail.totals.localAmountMinor)}。${detail.totals.truncated ? '差异仅展示前 1000 条。' : ''}`}
              />
            )}
            <Table
              rowKey={(r) => `${r.kind}:${r.outTradeNo}`}
              size="small"
              dataSource={detail.items}
              scroll={{ x: 750 }}
              pagination={{
                current: detail.page,
                pageSize: 20,
                total: detail.total,
                onChange: (p) => void openDetail(detail.id, p),
                showSizeChanger: false,
              }}
              columns={[
                {
                  title: '商户单号 / 微信交易号',
                  render: (_, r) => (
                    <>
                      <span>{r.outTradeNo}</span>
                      <br />
                      <small>{r.transactionId}</small>
                    </>
                  ),
                },
                {
                  title: '本地 / 微信金额',
                  render: (_, r) =>
                    `${r.localAmountMinor ? `¥${yuan(r.localAmountMinor)}` : '—'} / ${r.wechatAmountMinor ? `¥${yuan(r.wechatAmountMinor)}` : '—'}`,
                },
                { title: '差异说明', dataIndex: 'note' },
                {
                  title: '操作',
                  render: (_, r) =>
                    r.orderId ? (
                      <Button type="link" loading={busy} onClick={() => void query(r.orderId!)}>
                        查询微信订单
                      </Button>
                    ) : (
                      '—'
                    ),
                },
              ]}
            />
            {detail.fileHash && <small>已校验账单 SHA1：{detail.fileHash}</small>}
          </>
        )}
      </Modal>
      <Modal
        title="微信订单查询结果"
        open={Boolean(queryResult)}
        onCancel={() => setQueryResult(undefined)}
        footer={<Button onClick={() => setQueryResult(undefined)}>关闭</Button>}
      >
        {queryResult && (
          <Descriptions
            column={1}
            items={[
              { key: 'order', label: '系统订单号', children: queryResult.orderNo },
              {
                key: 'state',
                label: '微信支付状态',
                children: paymentStatusLabel[queryResult.paymentStatus ?? ''] ?? '尚未创建微信支付',
              },
              { key: 'amount', label: '订单金额', children: `¥${yuan(queryResult.amountMinor)}` },
              {
                key: 'transaction',
                label: '微信交易号',
                children: queryResult.transactionId ?? '—',
              },
              {
                key: 'fulfillment',
                label: '套餐开通',
                children:
                  queryResult.orderStatus === 'REFUNDED'
                    ? '已登记退款，套餐已撤销'
                    : queryResult.fulfillment === 'FULFILLED'
                      ? '已开通'
                      : queryResult.fulfillment === 'REVIEW'
                        ? `待核对：${queryResult.reviewReason}`
                        : '未开通',
              },
              { key: 'error', label: '最近查询', children: queryResult.lastError ?? '查询已完成' },
            ]}
          />
        )}
      </Modal>
    </div>
  );
}
