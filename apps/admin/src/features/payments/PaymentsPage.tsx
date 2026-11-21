import { useCallback, useEffect, useState } from 'react';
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
  Spin,
  Switch,
  Table,
  Tabs,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  orderStatusLabel,
  yuan,
  type OrderView,
} from '../../../../../packages/contracts/src/billing';
import {
  paymentStatusLabel,
  reconciliationStatusLabel,
  type NativePaymentView,
  type PaymentDifference,
  type ReconciliationTotals,
  type ReconciliationView,
  type WechatSettingsView,
} from '../../../../../packages/contracts/src/payments';
import { CopyableId } from '../../design-system/components/CopyableId';
import { PageShell } from '../../design-system/components/PageShell';
import { SetupStepper, type SetupStepItem } from '../../design-system/components/SetupStepper';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

interface WechatConfigOption {
  id: string;
  merchantId: string;
  appId: string;
  createdAt: string;
}

interface ReconciliationDetailResponse {
  id: string;
  status: string;
  totals: ReconciliationTotals | null;
  errorCode: string | null;
  fileHash: string | null;
  items: PaymentDifference[];
  total: number;
  page: number;
}

function defaultBeijingYesterday(): string {
  const now = Date.now() + 8 * 3600000 - 24 * 3600000;
  return new Date(now).toISOString().slice(0, 10);
}

function stripNotifySuffix(url: string): string {
  return url.replace(/\/api\/v1\/payments\/wechat\/notify$/, '');
}

function normalizeNotifyUrl(baseInput: string): string {
  const trimmed = baseInput.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/api/v1/payments/wechat/notify')
    ? trimmed
    : `${trimmed}/api/v1/payments/wechat/notify`;
}

export type PaymentsSubTab = 'configuration' | 'reconciliation';

export function PaymentsPage({
  subTab,
  onSubTabChange,
}: {
  subTab?: string;
  onSubTabChange?: (sub: string) => void;
}) {
  const activeTab: PaymentsSubTab =
    subTab === 'reconciliation' ? 'reconciliation' : 'configuration';

  const [settings, setSettings] = useState<WechatSettingsView>();
  const [configs, setConfigs] = useState<WechatConfigOption[]>([]);
  const [runsPage, setRunsPage] = useState<{
    items: ReconciliationView[];
    total: number;
    page: number;
  }>({
    items: [],
    total: 0,
    page: 1,
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [modalError, setModalError] = useState('');
  const [merchantId, setMerchantId] = useState('');
  const [appId, setAppId] = useState('');
  const [merchantSerial, setMerchantSerial] = useState('');
  const [verificationId, setVerificationId] = useState('');
  const [notifyBase, setNotifyBase] = useState('');
  const [apiV3Key, setApiV3Key] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [verificationKey, setVerificationKey] = useState('');
  const [testNotice, setTestNotice] = useState('');

  const [queryOrderId, setQueryOrderId] = useState('');
  const [queriedOrder, setQueriedOrder] = useState<NativePaymentView | null>(null);
  const [billDate, setBillDate] = useState(defaultBeijingYesterday);
  const [reconcileConfigId, setReconcileConfigId] = useState<string>();
  const [selectedRun, setSelectedRun] = useState<ReconciliationView | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [detailData, setDetailData] = useState<ReconciliationDetailResponse | null>(null);
  const [diffPage, setDiffPage] = useState(1);

  const loadAll = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const [s, c, r] = await Promise.all([
        api<WechatSettingsView>('/admin/billing/payments/wechat'),
        api<WechatConfigOption[]>('/admin/billing/payments/wechat/configurations'),
        api<{ items: ReconciliationView[]; total: number; page: number }>(
          `/admin/billing/payments/wechat/reconciliations?page=${page}`,
        ),
      ]);
      setSettings(s);
      setConfigs(c);
      setRunsPage(r);
      setReconcileConfigId((prev) => prev ?? s.configuration?.id);
      setSelectedRun((prev) =>
        prev
          ? (r.items.find((item) => item.id === prev.id) ?? r.items[0] ?? null)
          : (r.items[0] ?? null),
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(1);
  }, [loadAll]);

  useEffect(() => {
    const hasPending = runsPage.items.some((r) => r.status === 'PENDING' || r.status === 'RUNNING');
    if (!hasPending) return;
    const timer = setInterval(() => {
      void loadAll(runsPage.page);
    }, 5000);
    return () => clearInterval(timer);
  }, [runsPage.items, runsPage.page, loadAll]);

  function openConfigModal() {
    setModalError('');
    setMerchantId(settings?.configuration?.merchantId ?? '');
    setAppId(settings?.configuration?.appId ?? '');
    setMerchantSerial(settings?.configuration?.merchantSerial ?? '');
    setVerificationId(settings?.configuration?.verificationId ?? '');
    setNotifyBase(
      settings?.configuration ? stripNotifySuffix(settings.configuration.notifyUrl) : '',
    );
    setApiV3Key('');
    setPrivateKey('');
    setVerificationKey('');
    setModalOpen(true);
  }

  async function saveConfiguration() {
    if (!settings) return;
    setBusy(true);
    setModalError('');
    try {
      const hasAnyCred = Boolean(apiV3Key.trim() || privateKey.trim() || verificationKey.trim());
      if (
        (!settings.hasCredentials || hasAnyCred) &&
        (!apiV3Key.trim() || !privateKey.trim() || !verificationKey.trim())
      ) {
        throw new Error('请完整填写 API v3 密钥、商户私钥和支付公钥/平台证书');
      }
      const next = await api<WechatSettingsView>('/admin/billing/payments/wechat', 'PATCH', {
        revision: settings.revision,
        enabled: false,
        configuration: {
          merchantId: merchantId.trim(),
          appId: appId.trim(),
          merchantSerial: merchantSerial.trim(),
          verificationId: verificationId.trim(),
          notifyUrl: normalizeNotifyUrl(notifyBase),
        },
        ...(hasAnyCred
          ? {
              credentials: {
                apiV3Key: apiV3Key.trim(),
                privateKey: privateKey.trim(),
                verificationKey: verificationKey.trim(),
              },
            }
          : {}),
      });
      setSettings(next);
      toast.success('微信 Native 收款配置已加密保存');
      setModalOpen(false);
      await loadAll(runsPage.page);
    } catch (e) {
      setModalError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(enabled: boolean) {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<WechatSettingsView>('/admin/billing/payments/wechat', 'PATCH', {
        revision: settings.revision,
        enabled,
      });
      setSettings(next);
      toast.success(enabled ? '已启用微信 Native 扫码收款' : '已停用微信扫码收款');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    if (!settings) return;
    setBusy(true);
    setError('');
    setTestNotice('');
    try {
      const res = await api<WechatSettingsView & { message: string }>(
        '/admin/billing/payments/wechat/test',
        'POST',
        { revision: settings.revision },
      );
      setSettings(res);
      setTestNotice(res.message);
      toast.success(res.message);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function queryWechatOrder() {
    if (!queryOrderId.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<NativePaymentView>(
        `/admin/billing/payments/wechat/orders/${encodeURIComponent(queryOrderId.trim())}/query`,
        'POST',
      );
      setQueriedOrder(res);
      toast.success('微信订单状态已刷新');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function triggerReconciliation() {
    setBusy(true);
    setError('');
    try {
      await api('/admin/billing/payments/wechat/reconciliations', 'POST', {
        billDate,
        ...(reconcileConfigId ? { configurationId: reconcileConfigId } : {}),
        idempotencyKey: `bill-${billDate}-${Date.now()}`,
      });
      toast.success(`已创建 ${billDate} 微信日账单对账任务`);
      await loadAll(1);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function openRunDetail(run: ReconciliationView, page = 1) {
    setSelectedRun(run);
    setDiffPage(page);
    setDetailModalOpen(true);
    try {
      setDetailData(
        await api<ReconciliationDetailResponse>(
          `/admin/billing/payments/wechat/reconciliations/${run.id}?page=${page}`,
        ),
      );
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const configured = Boolean(settings?.configuration && settings.hasCredentials);
  const tested = Boolean(settings?.testedAt);
  const enabled = Boolean(settings?.enabled);
  const steps: SetupStepItem[] = [
    {
      key: 'creds',
      title: '1. 加密保存商户参数',
      detail: configured ? '已配置 MchID 与证书密钥' : '待填写 MchID、证书与 API v3 密钥',
      status: configured ? 'done' : 'current',
    },
    {
      key: 'callback',
      title: '2. 绑定公网回调地址',
      detail: settings?.configuration ? '已在服务端锁定验签回调 URL' : '需公网 HTTPS 且不可带参数',
      status: settings?.configuration ? 'done' : configured ? 'current' : 'pending',
    },
    {
      key: 'test',
      title: '3. 检验商户签名与公钥',
      detail: tested ? '查单鉴权已通过验证' : '只读校验查无订单，不产生真实付款',
      status: tested ? 'done' : configured ? 'current' : 'pending',
    },
    {
      key: 'enable',
      title: '4. 开启 Native 扫码收款',
      detail: enabled ? '用户端订单可直接生成扫码单' : '检查通过后即可开启收款',
      status: enabled ? 'done' : tested ? 'current' : 'pending',
    },
  ];

  const activeSummaryTotals = selectedRun?.totals ?? runsPage.items[0]?.totals ?? null;

  return (
    <PageShell
      title="微信支付与对账"
      description="配置微信支付 Native 商户参数、公网回调与证书，实时查询订单并下载每日交易账单核对差异。"
    >
      {error && <Alert type="error" showIcon message={error} />}

      <Tabs
        className="module-tabs"
        activeKey={activeTab}
        onChange={(k) => onSubTabChange?.(k)}
        items={[
          {
            key: 'configuration',
            label: '支付接入',
            children:
              loading && !settings ? (
                <div className="module-loading">
                  <Spin />
                  <span>正在加载微信支付配置…</span>
                </div>
              ) : (
                <Space direction="vertical" size={16} className="module-stack">
                  <SetupStepper
                    steps={steps}
                    hint="配置微信回调须使用公网 HTTPS，回调通知原文与应答均进行验签与 AES-GCM 解密。"
                    action={
                      <Space size={8}>
                        <Button onClick={openConfigModal}>配置微信 Native</Button>
                        <Button
                          aria-label="检查商户连接"
                          disabled={busy || !configured}
                          loading={busy}
                          onClick={() => void testConnection()}
                        >
                          检查商户连接
                        </Button>
                      </Space>
                    }
                  />

                  {testNotice && <Alert type="success" showIcon message={testNotice} />}

                  <Card className="payment-module">
                    <div className="payment-provider">
                      <div className="provider-icon">
                        <Icon name="wallet" size={18} />
                      </div>
                      <div>
                        <div className="provider-title">
                          <h2>微信 Native 扫码支付</h2>
                          <StatusBadge
                            tone={enabled ? 'success' : configured ? 'warning' : 'neutral'}
                          >
                            {enabled ? '已启用' : configured ? '已配置未启用' : '未配置'}
                          </StatusBadge>
                        </div>
                        <p>
                          仅开通固定 30 天 CNY
                          月度订阅扫码单；账单对账异常只记录差异，不自动发放积分。
                        </p>
                      </div>
                      <Switch
                        aria-label="启用微信 Native 收款"
                        checked={enabled}
                        disabled={busy || !configured}
                        onChange={(checked) => void toggleEnabled(checked)}
                      />
                    </div>

                    {settings?.configuration ? (
                      <Descriptions bordered size="small" column={{ xs: 1, md: 2 }}>
                        <Descriptions.Item label="商户号 MchID">
                          <CopyableId value={settings.configuration.merchantId} truncate={false} />
                        </Descriptions.Item>
                        <Descriptions.Item label="AppID">
                          <CopyableId value={settings.configuration.appId} truncate={false} />
                        </Descriptions.Item>
                        <Descriptions.Item label="商户证书序列号">
                          <CopyableId value={settings.configuration.merchantSerial} />
                        </Descriptions.Item>
                        <Descriptions.Item label="验签公钥 / 平台证书 ID">
                          <CopyableId value={settings.configuration.verificationId} />
                        </Descriptions.Item>
                        <Descriptions.Item label="生效回调地址" span={2}>
                          <div className="payment-callback-url">
                            <CopyableId
                              value={settings.configuration.effectiveNotifyUrl}
                              truncate={false}
                            />
                          </div>
                        </Descriptions.Item>
                        <Descriptions.Item label="最近连接验证">
                          {settings.testedAt ? formatBeijingTime(settings.testedAt) : '尚未验证'}
                        </Descriptions.Item>
                        <Descriptions.Item label="配置版本">V{settings.revision}</Descriptions.Item>
                      </Descriptions>
                    ) : (
                      <p className="settings-note">
                        尚未保存商户参数，请点击右上角「配置微信 Native」。
                      </p>
                    )}
                  </Card>
                </Space>
              ),
          },
          {
            key: 'reconciliation',
            label: '支付对账',
            children: (
              <div className="payment-reconciliation">
                <Card title="订单实时查单">
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 10,
                      alignItems: 'center',
                      maxWidth: '100%',
                    }}
                  >
                    <Input
                      aria-label="本系统订单 ID"
                      placeholder="输入本系统订单 UUID 查询微信实时状态…"
                      style={{ flex: '1 1 220px', maxWidth: 340, minWidth: 0 }}
                      value={queryOrderId}
                      disabled={busy}
                      onChange={(e) => setQueryOrderId(e.target.value)}
                    />
                    <Button
                      aria-label="查询微信订单"
                      loading={busy}
                      disabled={busy || !queryOrderId.trim()}
                      onClick={() => void queryWechatOrder()}
                    >
                      查询微信订单
                    </Button>
                  </div>
                </Card>

                <section aria-label="选定账单汇总" className="panel-surface">
                  <div className="reconciliation-toolbar">
                    <label>
                      <span>账单日期（北京时间）</span>
                      <Input
                        type="date"
                        aria-label="账单日期"
                        value={billDate}
                        disabled={busy}
                        onChange={(e) => setBillDate(e.target.value)}
                      />
                    </label>
                    <div className="field-block">
                      <label htmlFor="wechat-bill-config">商户配置</label>
                      <Select
                        id="wechat-bill-config"
                        placeholder="使用当前活跃配置"
                        allowClear
                        value={reconcileConfigId}
                        disabled={busy}
                        options={configs.map((c) => ({
                          value: c.id,
                          label: `${c.merchantId} / ${c.appId}`,
                        }))}
                        onChange={setReconcileConfigId}
                      />
                    </div>
                    <Button
                      type="primary"
                      aria-label="下载账单并对账"
                      loading={busy}
                      disabled={busy || !billDate}
                      onClick={() => void triggerReconciliation()}
                    >
                      下载账单并对账
                    </Button>
                  </div>

                  {activeSummaryTotals ? (
                    <div className="reconciliation-stats">
                      <div>
                        <span>微信账单笔数 / 金额</span>
                        <strong>
                          {activeSummaryTotals.billRows} / ¥
                          {yuan(activeSummaryTotals.wechatAmountMinor)}
                        </strong>
                      </div>
                      <div>
                        <span>平台已付笔数 / 金额</span>
                        <strong>
                          {activeSummaryTotals.localRows} / ¥
                          {yuan(activeSummaryTotals.localAmountMinor)}
                        </strong>
                      </div>
                      <div>
                        <span>完全匹配笔数</span>
                        <strong>{activeSummaryTotals.matched}</strong>
                      </div>
                      <div>
                        <span>存在差异笔数</span>
                        <strong>{activeSummaryTotals.differenceCount}</strong>
                      </div>
                    </div>
                  ) : (
                    <p className="settings-note">
                      尚无已完成对账的汇总统计，可在上方选择历史日期执行对账。
                    </p>
                  )}
                </section>

                <div className="panel-surface list-panel">
                  <Table<ReconciliationView>
                    rowKey="id"
                    loading={loading}
                    dataSource={runsPage.items}
                    pagination={{
                      current: runsPage.page,
                      total: runsPage.total,
                      pageSize: 20,
                      onChange: (p) => void loadAll(p),
                    }}
                    columns={[
                      {
                        title: '账单日期',
                        dataIndex: 'billDate',
                        key: 'billDate',
                        render: (v: string) => v.slice(0, 10),
                      },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        key: 'status',
                        render: (s: string) => (
                          <StatusBadge
                            tone={
                              s === 'COMPLETED' ? 'success' : s === 'FAILED' ? 'error' : 'warning'
                            }
                          >
                            {reconciliationStatusLabel[s] ?? s}
                          </StatusBadge>
                        ),
                      },
                      {
                        title: '匹配 / 差异',
                        key: 'summary',
                        render: (_, r) =>
                          r.totals
                            ? `匹配 ${r.totals.matched} · 差异 ${r.totals.differenceCount}`
                            : (r.errorCode ?? '等待处理'),
                      },
                      {
                        title: '创建时间',
                        dataIndex: 'createdAt',
                        key: 'createdAt',
                        render: (v: string) => formatBeijingTime(v),
                      },
                      {
                        title: '操作',
                        key: 'actions',
                        width: 110,
                        render: (_, r) => (
                          <Button size="small" onClick={() => void openRunDetail(r, 1)}>
                            查看结果
                          </Button>
                        ),
                      },
                    ]}
                  />
                </div>
              </div>
            ),
          },
        ]}
      />

      <Modal
        title="配置微信 Native"
        open={modalOpen}
        width={680}
        onCancel={() => {
          if (!busy) setModalOpen(false);
        }}
        onOk={() => void saveConfiguration()}
        okText="加密保存配置"
        confirmLoading={busy}
        destroyOnHidden
      >
        {modalError && (
          <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />
        )}
        <Form layout="vertical" component="div" className="payment-settings">
          <div className="form-grid">
            <Form.Item label="商户号 MchID" required>
              <Input
                aria-label="商户号 MchID"
                value={merchantId}
                disabled={busy}
                onChange={(e) => setMerchantId(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="AppID" required>
              <Input
                aria-label="AppID"
                placeholder="wx..."
                value={appId}
                disabled={busy}
                onChange={(e) => setAppId(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="商户 API 证书序列号" required>
              <Input
                aria-label="商户 API 证书序列号"
                value={merchantSerial}
                disabled={busy}
                onChange={(e) => setMerchantSerial(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="微信支付公钥 ID / 平台证书序列号" required>
              <Input
                aria-label="微信支付公钥 ID / 平台证书序列号"
                value={verificationId}
                disabled={busy}
                onChange={(e) => setVerificationId(e.target.value)}
              />
            </Form.Item>
          </div>
          <Form.Item label="公网 HTTPS 回调基础地址" required>
            <Input
              aria-label="公网 HTTPS 回调基础地址"
              placeholder="https://pay.example.com"
              value={notifyBase}
              disabled={busy}
              onChange={(e) => setNotifyBase(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="API v3 密钥（32 字符）" required={!settings?.hasCredentials}>
            <Input.Password
              aria-label="API v3 密钥（32 字符）"
              placeholder={settings?.hasCredentials ? '留空保留现有密文密钥' : '32 位字符'}
              value={apiV3Key}
              disabled={busy}
              onChange={(e) => setApiV3Key(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="商户 API 证书私钥 PEM" required={!settings?.hasCredentials}>
            <Input.TextArea
              aria-label="商户 API 证书私钥 PEM"
              rows={3}
              placeholder="-----BEGIN PRIVATE KEY-----"
              value={privateKey}
              disabled={busy}
              onChange={(e) => setPrivateKey(e.target.value)}
            />
          </Form.Item>
          <Form.Item
            label="微信支付公钥 / 平台证书 PEM"
            required={!settings?.hasCredentials}
            style={{ marginBottom: 0 }}
          >
            <Input.TextArea
              aria-label="微信支付公钥 / 平台证书 PEM"
              rows={3}
              placeholder="-----BEGIN PUBLIC KEY----- 或证书 PEM"
              value={verificationKey}
              disabled={busy}
              onChange={(e) => setVerificationKey(e.target.value)}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="微信订单查询结果"
        open={Boolean(queriedOrder)}
        width={620}
        onCancel={() => setQueriedOrder(null)}
        footer={
          <Button type="primary" onClick={() => setQueriedOrder(null)}>
            关闭
          </Button>
        }
        destroyOnHidden
      >
        {queriedOrder && (
          <Descriptions size="small" bordered column={1}>
            <Descriptions.Item label="订单号">{queriedOrder.orderNo}</Descriptions.Item>
            <Descriptions.Item label="订单状态">
              {orderStatusLabel[queriedOrder.orderStatus as OrderView['status']] ??
                queriedOrder.orderStatus}
            </Descriptions.Item>
            <Descriptions.Item label="微信状态">
              {queriedOrder.paymentStatus
                ? (paymentStatusLabel[queriedOrder.paymentStatus] ?? queriedOrder.paymentStatus)
                : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="金额">¥{yuan(queriedOrder.amountMinor)}</Descriptions.Item>
            <Descriptions.Item label="微信交易单号">
              {queriedOrder.transactionId ?? '—'}
            </Descriptions.Item>
            <Descriptions.Item label="复核备注">
              {queriedOrder.reviewReason ?? queriedOrder.lastError ?? '—'}
            </Descriptions.Item>
          </Descriptions>
        )}
      </Modal>

      <Modal
        title="支付对账结果"
        open={detailModalOpen}
        width={780}
        onCancel={() => setDetailModalOpen(false)}
        footer={
          <Button type="primary" onClick={() => setDetailModalOpen(false)}>
            关闭
          </Button>
        }
        destroyOnHidden
      >
        {detailData && (
          <Space direction="vertical" size={14} className="module-stack">
            {detailData.totals && (
              <div className="payment-summary">
                <div>
                  <span>微信笔数</span>
                  <strong>{detailData.totals.billRows}</strong>
                </div>
                <div>
                  <span>本地笔数</span>
                  <strong>{detailData.totals.localRows}</strong>
                </div>
                <div>
                  <span>对账核验</span>
                  <strong>
                    匹配 {detailData.totals.matched} 笔，差异 {detailData.totals.differenceCount} 笔
                  </strong>
                </div>
              </div>
            )}
            {detailData.fileHash && (
              <p className="settings-note">
                已校验账单 SHA1：<span className="code-text">{detailData.fileHash}</span>
              </p>
            )}
            <Table<PaymentDifference>
              rowKey={(r, i) => `${r.outTradeNo}-${r.kind}-${i}`}
              size="small"
              dataSource={detailData.items}
              pagination={{
                current: diffPage,
                total: detailData.total,
                pageSize: 20,
                onChange: (p) => selectedRun && void openRunDetail(selectedRun, p),
              }}
              locale={{ emptyText: '该日账单未发现金额或状态差异' }}
              columns={[
                { title: '差异类型', dataIndex: 'kind', key: 'kind', width: 140 },
                { title: '商户单号', dataIndex: 'outTradeNo', key: 'outTradeNo' },
                {
                  title: '本地金额',
                  dataIndex: 'localAmountMinor',
                  key: 'localAmountMinor',
                  render: (v: string | null) => (v ? `¥${yuan(v)}` : '—'),
                },
                {
                  title: '微信金额',
                  dataIndex: 'wechatAmountMinor',
                  key: 'wechatAmountMinor',
                  render: (v: string | null) => (v ? `¥${yuan(v)}` : '—'),
                },
                { title: '说明', dataIndex: 'note', key: 'note' },
              ]}
            />
          </Space>
        )}
      </Modal>
    </PageShell>
  );
}

export default PaymentsPage;
