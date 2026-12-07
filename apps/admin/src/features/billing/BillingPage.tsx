import { useCallback, useEffect, useState } from 'react';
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
  Spin,
  Switch,
  Table,
  Tabs,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  BILLING_PAGE_SIZES,
  DEFAULT_PLAN_FEATURES,
  batchRetouchLabel,
  ledgerEntryLabel,
  orderStatusLabel,
  videoFeatureLabel,
  yuan,
  type AdminPlanView,
  type BillingPageResult,
  type BillingSummary,
  type LedgerView,
  type OrderView,
  type RegistrationTrialSettingsView,
} from '../../../../../packages/contracts/src/billing';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';
import type { UserView } from '../../../../../packages/contracts/src/identity';
import {
  BYTES_PER_GIB,
  MAX_MATERIAL_QUOTA_GIB,
  planMaterialQuotaLabel,
} from '../../../../../packages/contracts/src/materials';
import { CopyableId } from '../../design-system/components/CopyableId';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime, formatInteger, formatPriceYuan } from '../../shared/format';
import { toast } from '../../shared/toast';
import { PlanBenefitsEditor, type PlanBenefitDraft } from './PlanBenefitsEditor';
import { planSaleDraft, PlanSaleEditor, PlanSaleSummary } from './PlanSaleEditor';
import { DailyCheckInSettings } from './DailyCheckInSettings';
import { SubscriptionGiftRecords } from './SubscriptionGiftRecords';
import { RegistrationTrialRecords } from './RegistrationTrialRecords';

function yuanToMinor(input: string): string {
  const cleaned = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error('请输入有效的非负金额（最多两位小数）');
  }
  const [whole, frac = ''] = cleaned.split('.');
  const minor = BigInt(whole!) * 100n + BigInt(frac.padEnd(2, '0'));
  if (minor <= 0n) throw new Error('套餐金额必须大于 0 元');
  return minor.toString();
}

export type BillingSubTab =
  'plans' | 'orders' | 'accounts' | 'check-in' | 'gifts' | 'registration-trials';

export function BillingPage({
  subTab,
  onSubTabChange,
  onNavigatePayments,
}: {
  subTab?: string;
  onSubTabChange?: (sub: string) => void;
  onNavigatePayments: () => void;
}) {
  const activeTab: BillingSubTab =
    subTab === 'orders' ||
    subTab === 'accounts' ||
    subTab === 'check-in' ||
    subTab === 'gifts' ||
    subTab === 'registration-trials'
      ? subTab
      : 'plans';

  const [plans, setPlans] = useState<AdminPlanView[]>([]);
  const [trialSettings, setTrialSettings] = useState<RegistrationTrialSettingsView>();
  const [ordersPage, setOrdersPage] = useState<BillingPageResult<OrderView>>({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
  });
  const [orderPageNum, setOrderPageNum] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<AdminPlanView | null>(null);
  const [planCode, setPlanCode] = useState('');
  const [planName, setPlanName] = useState('');
  const [planPriceYuan, setPlanPriceYuan] = useState('99.00');
  const [planSale, setPlanSale] = useState(() => planSaleDraft());
  const [planCredits, setPlanCredits] = useState('1000.00');
  const [planQuotaMode, setPlanQuotaMode] = useState<'default' | 'custom'>('default');
  const [planQuotaGb, setPlanQuotaGb] = useState<number | null>(null);
  const [batchMode, setBatchMode] = useState<'default' | 'limited' | 'off'>('default');
  const [batchLimit, setBatchLimit] = useState<number | null>(null);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [planEnabled, setPlanEnabled] = useState(false);
  const [planKind, setPlanKind] = useState<AdminPlanView['kind']>('PAID');
  const [automaticTrial, setAutomaticTrial] = useState(false);
  const [limitMode, setLimitMode] = useState<'unlimited' | 'limited'>('unlimited');
  const [dailyLimit, setDailyLimit] = useState<number | null>(null);
  const [planBenefits, setPlanBenefits] = useState<PlanBenefitDraft[] | null>(null);
  const [planError, setPlanError] = useState('');
  const features = {
    batchRetouchLimit: batchMode === 'off' ? 0 : batchMode === 'limited' ? batchLimit : null,
    videoEnabled,
  };
  const planQuotaBytes =
    planQuotaGb !== null &&
    Number.isInteger(planQuotaGb) &&
    planQuotaGb >= 1 &&
    planQuotaGb <= MAX_MATERIAL_QUOTA_GIB
      ? String(planQuotaGb * BYTES_PER_GIB)
      : null;

  const [paymentAction, setPaymentAction] = useState<{
    order: OrderView;
    refund: boolean;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionError, setActionError] = useState('');

  const [userSearch, setUserSearch] = useState('');
  const [userOptions, setUserOptions] = useState<UserView[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>();
  const [userSummary, setUserSummary] = useState<BillingSummary | null>(null);
  const [userLedger, setUserLedger] = useState<BillingPageResult<LedgerView> | null>(null);
  const [ledgerPage, setLedgerPage] = useState(1);

  const loadTrialSettings = useCallback(async () => {
    setTrialSettings(
      await api<RegistrationTrialSettingsView>('/admin/billing/registration-trial/settings'),
    );
  }, []);

  const loadPlans = useCallback(async () => {
    await Promise.all([
      api<AdminPlanView[]>('/admin/billing/plans').then(setPlans),
      loadTrialSettings(),
    ]);
  }, [loadTrialSettings]);

  const loadOrders = useCallback(
    async (page = orderPageNum, pageSize = orderPageSize) => {
      setOrdersPage(
        await api<BillingPageResult<OrderView>>(
          `/admin/billing/orders?page=${page}&pageSize=${pageSize}`,
        ),
      );
    },
    [orderPageNum, orderPageSize],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await Promise.all([loadPlans(), loadOrders(orderPageNum, orderPageSize)]);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, [loadPlans, loadOrders, orderPageNum, orderPageSize]);

  useEffect(() => {
    void loadAll();
  }, [orderPageNum, orderPageSize]);

  useEffect(() => {
    if (activeTab !== 'accounts') return;
    void api<{ items: UserView[] }>(
      `/admin/users?page=1${userSearch.trim() ? `&search=${encodeURIComponent(userSearch.trim())}` : ''}`,
    )
      .then((res) => setUserOptions(res.items))
      .catch(() => undefined);
  }, [activeTab, userSearch]);

  useEffect(() => {
    if (!selectedUserId) return;
    void Promise.all([
      api<BillingSummary>(`/admin/billing/users/${selectedUserId}/summary`),
      api<BillingPageResult<LedgerView>>(
        `/admin/billing/users/${selectedUserId}/ledger?page=${ledgerPage}&pageSize=20`,
      ),
    ])
      .then(([sum, led]) => {
        setUserSummary(sum);
        setUserLedger(led);
      })
      .catch((e) => setError(messageOf(e)));
  }, [selectedUserId, ledgerPage]);

  function openCreatePlan() {
    setEditingPlan(null);
    setPlanCode('');
    setPlanName('');
    setPlanPriceYuan('99.00');
    setPlanSale(planSaleDraft());
    setPlanCredits('1000.00');
    setPlanQuotaMode('default');
    setPlanQuotaGb(null);
    setBatchMode('default');
    setBatchLimit(null);
    setVideoEnabled(true);
    setPlanEnabled(false);
    setPlanKind('PAID');
    setAutomaticTrial(false);
    setLimitMode('unlimited');
    setDailyLimit(null);
    setPlanBenefits(null);
    setPlanError('');
    setPlanModalOpen(true);
  }

  function openEditPlan(plan: AdminPlanView) {
    setEditingPlan(plan);
    setPlanCode(plan.code);
    setPlanName(plan.name);
    setPlanPriceYuan(yuan(plan.priceMinor));
    setPlanSale(planSaleDraft(plan.sale));
    setPlanCredits(plan.periodCredits);
    const quota = plan.materialQuotaBytes;
    setPlanQuotaMode(quota ? 'custom' : 'default');
    setPlanQuotaGb(quota ? Number(quota) / BYTES_PER_GIB : null);
    const access = plan.features ?? DEFAULT_PLAN_FEATURES;
    const savedBatchLimit = access.batchRetouchLimit;
    setBatchMode(savedBatchLimit === null ? 'default' : savedBatchLimit === 0 ? 'off' : 'limited');
    setBatchLimit(savedBatchLimit === 0 ? null : savedBatchLimit);
    setVideoEnabled(access.videoEnabled);
    setPlanEnabled(plan.enabled);
    setPlanKind(plan.kind ?? 'PAID');
    const isTrialActive = trialSettings?.planId === plan.id;
    const limit = isTrialActive ? (trialSettings?.dailyLimit ?? null) : null;
    setAutomaticTrial(isTrialActive);
    setLimitMode(limit === null ? 'unlimited' : 'limited');
    setDailyLimit(limit);
    setPlanBenefits(plan.customBenefits?.map((text, index) => ({ id: index + 1, text })) ?? null);
    setPlanError('');
    setPlanModalOpen(true);
  }

  async function savePlan() {
    setBusy(true);
    setPlanError('');
    try {
      const creditsText = planCredits.trim();
      if (!/^\d+(\.\d{1,2})?$/.test(creditsText)) {
        throw new Error('请输入非负积分，最多两位小数');
      }
      if (planQuotaMode === 'custom' && planQuotaBytes === null) {
        throw new Error(`素材库容量须为 1 至 ${MAX_MATERIAL_QUOTA_GIB} GB 的整数`);
      }
      if (
        batchMode === 'limited' &&
        (batchLimit === null ||
          !Number.isInteger(batchLimit) ||
          batchLimit < 1 ||
          batchLimit > REFERENCE_MAX_FILES)
      ) {
        throw new Error(`每批张数须为 1 至 ${REFERENCE_MAX_FILES} 的整数`);
      }
      let registrationTrial;
      if (planKind === 'GIFT_ONLY') {
        if (!trialSettings) throw new Error('自动赠送配置未加载，请刷新后重试');
        if (
          automaticTrial &&
          limitMode === 'limited' &&
          (!dailyLimit ||
            dailyLimit < 1 ||
            !Number.isInteger(dailyLimit) ||
            dailyLimit > 2147483647)
        ) {
          throw new Error('请输入有效的每日发放上限');
        }
        registrationTrial = {
          automatic: automaticTrial,
          dailyLimit: automaticTrial && limitMode === 'limited' ? dailyLimit : null,
          expectedRevision: trialSettings.revision,
        };
      }
      const priceMinor = planKind === 'PAID' ? yuanToMinor(planPriceYuan) : undefined;
      let sale = null;
      if (priceMinor && planSale.enabled) {
        const { priceYuan, startsAt, endsAt, showCompareAtPrice } = planSale;
        const salePrice = yuanToMinor(priceYuan);
        if (BigInt(salePrice) >= BigInt(priceMinor)) throw new Error('活动价须低于每期价格');
        if (!startsAt || !endsAt || Date.parse(startsAt) >= Date.parse(endsAt))
          throw new Error('请填写活动起止时间，结束时间须晚于开始时间');
        sale = { priceMinor: salePrice, startsAt, endsAt, showCompareAtPrice };
      }
      const fields = {
        name: planName.trim(),
        kind: planKind,
        enabled: planKind === 'PAID' && planEnabled,
        periodCredits: creditsText,
        materialQuotaBytes: planQuotaMode === 'custom' ? planQuotaBytes : null,
        features,
        ...(priceMinor ? { priceMinor, sale } : { registrationTrial }),
        customBenefits: planBenefits?.map((benefit) => benefit.text) ?? null,
      };
      if (editingPlan) {
        const updated = await api<AdminPlanView[]>(
          `/admin/billing/plans/${editingPlan.id}`,
          'PATCH',
          {
            ...fields,
            expectedRevision: editingPlan.revision,
          },
        );
        setPlans(updated);
        toast.success(`已更新套餐「${planName.trim()}」`);
      } else {
        const created = await api<AdminPlanView[]>('/admin/billing/plans', 'POST', {
          code: planCode.trim(),
          ...fields,
        });
        setPlans(created);
        toast.success(`已创建套餐「${planName.trim()}」`);
      }
      setPlanModalOpen(false);
      if (registrationTrial) void loadTrialSettings().catch((cause) => setError(messageOf(cause)));
    } catch (e) {
      setPlanError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitOrderPayment() {
    if (!paymentAction) return;
    setBusy(true);
    setActionError('');
    try {
      const endpoint = paymentAction.refund
        ? `/admin/billing/orders/${paymentAction.order.id}/refund`
        : `/admin/billing/orders/${paymentAction.order.id}/confirm`;
      await api(endpoint, 'POST', {
        amountMinor: paymentAction.order.amountMinor,
        reason: actionReason.trim(),
      });
      toast.success(
        paymentAction.refund
          ? '已登记线下退款并撤销对应批次'
          : '已确认收款，订阅和积分已按周期发放。',
      );
      setPaymentAction(null);
      setActionReason('');
      await loadOrders(orderPageNum, orderPageSize);
    } catch (e) {
      setActionError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell
      title="套餐与积分"
      description="配置 30 天订阅套餐、管理订阅订单与用户积分。"
      actions={
        <Space wrap size={8}>
          <Button icon={<Icon name="wallet" size={14} />} onClick={onNavigatePayments}>
            微信支付与对账
          </Button>
          <Button type="primary" icon={<Icon name="plus" size={14} />} onClick={openCreatePlan}>
            新建套餐
          </Button>
        </Space>
      }
    >
      {error && <Alert type="error" showIcon message={error} />}

      <Tabs
        className="module-tabs"
        activeKey={activeTab}
        onChange={(next) => onSubTabChange?.(next)}
        items={[
          {
            key: 'plans',
            label: '套餐配置',
            children:
              loading && plans.length === 0 ? (
                <div className="module-loading">
                  <Spin />
                  <span>正在加载套餐…</span>
                </div>
              ) : (
                <Space direction="vertical" size={16} className="module-stack">
                  <p className="settings-note">
                    积分按每期 30 天的套餐周期管理，未使用积分到期作废，不结转。
                  </p>

                  <div className="plan-grid">
                    {plans.map((plan) => {
                      const giftOnly = plan.kind === 'GIFT_ONLY';
                      const automatic = giftOnly && trialSettings?.planId === plan.id;
                      const credits = plan.periodCredits;
                      const [whole = '0', frac] = credits.split('.');
                      return (
                        <article key={plan.id} className="plan-card" aria-label={plan.name}>
                          <div className="plan-card-header">
                            <div className="plan-icon">
                              <Icon name="credits" size={18} />
                            </div>
                            <div>
                              <h2>{plan.name}</h2>
                              <span className="plan-code">{plan.code}</span>
                            </div>
                            <StatusBadge tone={automatic || plan.enabled ? 'success' : 'neutral'}>
                              {giftOnly
                                ? automatic
                                  ? '自动赠送中'
                                  : '仅赠送'
                                : plan.enabled
                                  ? '上架'
                                  : '下架'}
                            </StatusBadge>
                          </div>

                          <div className="plan-price">
                            <strong>
                              {giftOnly ? '注册体验' : formatPriceYuan(plan.priceMinor)}
                            </strong>
                            <span>/ 30 天</span>
                          </div>

                          <div className="plan-credit">
                            <span>每期积分</span>
                            <strong>
                              {formatInteger(whole)}
                              {frac ? `.${frac}` : ''}
                            </strong>
                          </div>

                          <dl className="plan-detail">
                            <dt>素材库容量</dt>
                            <dd>
                              {plan.materialQuotaBytes
                                ? `${Number(plan.materialQuotaBytes) / BYTES_PER_GIB} GB`
                                : '继承平台默认'}
                            </dd>
                            <dt>功能权益</dt>
                            <dd>
                              <div>
                                {batchRetouchLabel(plan.features?.batchRetouchLimit ?? null)}
                              </div>
                              <div>{videoFeatureLabel(plan.features?.videoEnabled ?? true)}</div>
                            </dd>
                            {plan.sale && (
                              <>
                                <dt>限时优惠</dt>
                                <dd>
                                  <PlanSaleSummary sale={plan.sale} serverTime={plan.serverTime} />
                                </dd>
                              </>
                            )}
                            {automatic && trialSettings ? (
                              <>
                                <dt>今日发放</dt>
                                <dd>
                                  {trialSettings.issuedToday} / {trialSettings.dailyLimit ?? '不限'}
                                </dd>
                              </>
                            ) : !giftOnly ? (
                              <>
                                <dt>币种</dt>
                                <dd>人民币（CNY）</dd>
                              </>
                            ) : null}
                          </dl>

                          <div className="plan-footer">
                            <Button size="small" onClick={() => openEditPlan(plan)}>
                              编辑套餐
                            </Button>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  <Card
                    size="small"
                    title={<h3 style={{ margin: 0, fontSize: 15 }}>最近订阅</h3>}
                    extra={
                      <Button size="small" type="link" onClick={() => onSubTabChange?.('orders')}>
                        查看全部订单
                      </Button>
                    }
                  >
                    {ordersPage.items.length === 0 ? (
                      <p className="settings-note">暂无用户订阅订单记录。</p>
                    ) : (
                      <Table<OrderView>
                        rowKey="id"
                        size="small"
                        pagination={false}
                        dataSource={ordersPage.items.slice(0, 5)}
                        columns={[
                          {
                            title: '订单号',
                            key: 'orderNo',
                            render: (_, o) => <CopyableId value={o.orderNo} />,
                          },
                          { title: '用户', dataIndex: 'username', key: 'username' },
                          { title: '套餐', dataIndex: 'planName', key: 'planName' },
                          {
                            title: '金额',
                            dataIndex: 'amountMinor',
                            key: 'amountMinor',
                            render: (m: string) => formatPriceYuan(m),
                          },
                          {
                            title: '状态',
                            dataIndex: 'status',
                            key: 'status',
                            render: (s: OrderView['status']) => (
                              <StatusBadge
                                tone={
                                  s === 'PAID' ? 'success' : s === 'PENDING' ? 'warning' : 'neutral'
                                }
                              >
                                {orderStatusLabel[s] ?? s}
                              </StatusBadge>
                            ),
                          },
                        ]}
                      />
                    )}
                  </Card>
                </Space>
              ),
          },
          {
            key: 'orders',
            label: '订阅订单',
            children: (
              <div className="panel-surface list-panel">
                <Table<OrderView>
                  rowKey="id"
                  loading={loading}
                  dataSource={ordersPage.items}
                  pagination={{
                    current: orderPageNum,
                    pageSize: orderPageSize,
                    total: ordersPage.total,
                    pageSizeOptions: [...BILLING_PAGE_SIZES],
                    showSizeChanger: true,
                    showTotal: (t) => `共 ${t} 笔订单`,
                    onChange: (p, ps) => {
                      setOrderPageNum(p);
                      setOrderPageSize(ps);
                    },
                  }}
                  columns={[
                    {
                      title: '订单号',
                      key: 'orderNo',
                      render: (_, o) => <CopyableId value={o.orderNo} />,
                    },
                    { title: '用户', dataIndex: 'username', key: 'username' },
                    {
                      title: '套餐与金额',
                      key: 'plan',
                      render: (_, o) => (
                        <div>
                          <strong>{o.planName}</strong>
                          <div className="settings-note">
                            {formatPriceYuan(o.amountMinor)} · {o.periodCredits} 积分
                          </div>
                        </div>
                      ),
                    },
                    {
                      title: '支付方式',
                      dataIndex: 'paymentProvider',
                      key: 'paymentProvider',
                      width: 110,
                      render: (v: string | null) => (v === 'WECHAT' ? '微信扫码' : '线下人工'),
                    },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      key: 'status',
                      width: 110,
                      render: (s: OrderView['status']) => (
                        <StatusBadge
                          tone={s === 'PAID' ? 'success' : s === 'PENDING' ? 'warning' : 'neutral'}
                        >
                          {orderStatusLabel[s] ?? s}
                        </StatusBadge>
                      ),
                    },
                    {
                      title: '创建时间',
                      dataIndex: 'createdAt',
                      key: 'createdAt',
                      width: 165,
                      render: (v: string) => formatBeijingTime(v),
                    },
                    {
                      title: '操作',
                      key: 'actions',
                      width: 160,
                      render: (_, o) => (
                        <Space size={8}>
                          {o.status === 'PENDING' && o.paymentProvider !== 'WECHAT' && (
                            <Button
                              size="small"
                              type="primary"
                              disabled={busy}
                              onClick={() => {
                                setActionReason('');
                                setActionError('');
                                setPaymentAction({ order: o, refund: false });
                              }}
                            >
                              确认线下收款
                            </Button>
                          )}
                          {o.status === 'PAID' && (
                            <Button
                              size="small"
                              danger
                              disabled={busy}
                              onClick={() => {
                                setActionReason('');
                                setActionError('');
                                setPaymentAction({ order: o, refund: true });
                              }}
                            >
                              登记线下退款
                            </Button>
                          )}
                        </Space>
                      ),
                    },
                  ]}
                />
              </div>
            ),
          },
          {
            key: 'gifts',
            label: '赠送记录',
            children: activeTab === 'gifts' ? <SubscriptionGiftRecords /> : null,
          },
          {
            key: 'registration-trials',
            label: '注册赠送',
            children: activeTab === 'registration-trials' ? <RegistrationTrialRecords /> : null,
          },
          {
            key: 'check-in',
            label: '签到设置',
            children: activeTab === 'check-in' ? <DailyCheckInSettings /> : null,
          },
          {
            key: 'accounts',
            label: '用户账务',
            children: (
              <Space direction="vertical" size={14} className="module-stack">
                <div className="panel-surface">
                  <Space wrap size={12} align="center">
                    <span>选择用户：</span>
                    <Select
                      aria-label="选择账务查询用户"
                      className="billing-user-picker"
                      showSearch
                      filterOption={false}
                      placeholder="输入用户名搜索并选择…"
                      value={selectedUserId}
                      onSearch={setUserSearch}
                      onChange={(id) => {
                        setSelectedUserId(id);
                        setLedgerPage(1);
                      }}
                      options={userOptions.map((u) => ({
                        value: u.id,
                        label: `${u.username}${u.email ? `（${u.email}）` : ''}`,
                      }))}
                    />
                  </Space>
                </div>

                {userSummary && (
                  <div className="user360-stats">
                    <div className="user360-stat">
                      <span>可用余额</span>
                      <strong>{userSummary.available}</strong>
                    </div>
                    <div className="user360-stat">
                      <span>在途冻结</span>
                      <strong>{userSummary.held}</strong>
                    </div>
                    <div className="user360-stat">
                      <span>当前套餐</span>
                      <strong>{userSummary.subscription?.planName ?? '无有效订阅'}</strong>
                    </div>
                  </div>
                )}

                {userLedger && (
                  <div className="panel-surface list-panel">
                    <Table<LedgerView>
                      rowKey="id"
                      dataSource={userLedger.items}
                      pagination={{
                        current: ledgerPage,
                        total: userLedger.total,
                        pageSize: 20,
                        onChange: setLedgerPage,
                      }}
                      columns={[
                        {
                          title: '流水类型',
                          dataIndex: 'kind',
                          key: 'kind',
                          render: (_kind, row) => ledgerEntryLabel(row),
                        },
                        { title: '余额变动', dataIndex: 'deltaRemaining', key: 'deltaRemaining' },
                        { title: '冻结变动', dataIndex: 'deltaHeld', key: 'deltaHeld' },
                        { title: '摘要备注', dataIndex: 'reason', key: 'reason' },
                        {
                          title: '记账时间',
                          dataIndex: 'createdAt',
                          key: 'createdAt',
                          render: (v: string) => formatBeijingTime(v),
                        },
                      ]}
                    />
                  </div>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={editingPlan ? `编辑套餐 · ${editingPlan.name}` : '新增套餐'}
        open={planModalOpen}
        onCancel={() => {
          if (!busy) setPlanModalOpen(false);
        }}
        onOk={() => void savePlan()}
        okText="保存套餐"
        confirmLoading={busy}
        destroyOnHidden
      >
        {planError && (
          <Alert type="error" showIcon message={planError} style={{ marginBottom: 12 }} />
        )}
        <Form layout="vertical" component="div">
          {!editingPlan && (
            <Form.Item label="套餐标识" required>
              <Input
                aria-label="套餐标识"
                placeholder="如 pro-monthly"
                value={planCode}
                disabled={busy}
                onChange={(e) => setPlanCode(e.target.value)}
              />
            </Form.Item>
          )}
          <Form.Item label="套餐名称" required>
            <Input
              aria-label="套餐名称"
              placeholder="如 专业月卡"
              value={planName}
              disabled={busy}
              onChange={(e) => setPlanName(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="套餐类型" htmlFor="billing-plan-kind">
            <Select
              id="billing-plan-kind"
              value={planKind}
              disabled={busy || Boolean(editingPlan)}
              options={[
                { value: 'PAID', label: '正式销售' },
                { value: 'GIFT_ONLY', label: '仅赠送' },
              ]}
              onChange={setPlanKind}
            />
          </Form.Item>
          <div className="form-grid">
            {planKind === 'PAID' && (
              <Form.Item label="每期价格（人民币元）" required>
                <Input
                  aria-label="每期价格（人民币元）"
                  value={planPriceYuan}
                  disabled={busy}
                  onChange={(e) => setPlanPriceYuan(e.target.value)}
                />
              </Form.Item>
            )}
            <Form.Item label="每期积分" required>
              <Input
                aria-label="每期积分"
                value={planCredits}
                disabled={busy}
                onChange={(e) => setPlanCredits(e.target.value)}
              />
            </Form.Item>
          </div>
          {planKind === 'PAID' && (
            <PlanSaleEditor value={planSale} onChange={setPlanSale} disabled={busy} />
          )}
          <Form.Item label="素材库容量（GB）" htmlFor="billing-plan-material-quota-mode">
            <Select
              id="billing-plan-material-quota-mode"
              value={planQuotaMode}
              disabled={busy}
              options={[
                { value: 'default', label: '继承平台默认' },
                { value: 'custom', label: '自定义容量' },
              ]}
              onChange={setPlanQuotaMode}
            />
          </Form.Item>
          {planQuotaMode === 'custom' && (
            <Form.Item
              label="自定义素材库容量（GB）"
              htmlFor="billing-plan-material-quota"
              required
            >
              <InputNumber
                id="billing-plan-material-quota"
                min={1}
                max={MAX_MATERIAL_QUOTA_GIB}
                value={planQuotaGb}
                disabled={busy}
                onChange={setPlanQuotaGb}
              />
            </Form.Item>
          )}
          <Form.Item label="批量修图" htmlFor="billing-plan-batch-mode">
            <Select
              id="billing-plan-batch-mode"
              value={batchMode}
              disabled={busy}
              options={[
                { value: 'default', label: '沿用平台默认上限' },
                { value: 'limited', label: '限制每批张数' },
                { value: 'off', label: '关闭批量修图' },
              ]}
              onChange={setBatchMode}
            />
          </Form.Item>
          {batchMode === 'limited' && (
            <Form.Item label="每批最多张数" htmlFor="billing-plan-batch-limit" required>
              <InputNumber
                id="billing-plan-batch-limit"
                min={1}
                max={REFERENCE_MAX_FILES}
                value={batchLimit}
                disabled={busy}
                onChange={setBatchLimit}
              />
            </Form.Item>
          )}
          <Form.Item label="视频功能" htmlFor="billing-plan-video">
            <Switch
              id="billing-plan-video"
              aria-label="视频功能"
              checked={videoEnabled}
              disabled={busy}
              checkedChildren="开放"
              unCheckedChildren="关闭"
              onChange={setVideoEnabled}
            />
          </Form.Item>
          {planKind === 'PAID' ? (
            <Form.Item label="上架状态" htmlFor="billing-plan-enabled">
              <Select
                id="billing-plan-enabled"
                value={planEnabled}
                disabled={busy}
                options={[
                  { value: true, label: '上架' },
                  { value: false, label: '下架' },
                ]}
                onChange={setPlanEnabled}
              />
            </Form.Item>
          ) : (
            <>
              <Form.Item
                label="自动赠送给新注册用户"
                htmlFor="billing-plan-registration-trial"
                extra={
                  automaticTrial &&
                  trialSettings?.planId &&
                  trialSettings.planId !== editingPlan?.id
                    ? `保存后将替换当前启用的「${plans.find((plan) => plan.id === trialSettings.planId)?.name ?? '体验套餐'}」。`
                    : '注册成功后开通 30 天，每个账号一次。'
                }
              >
                <Switch
                  id="billing-plan-registration-trial"
                  checked={automaticTrial}
                  disabled={busy}
                  onChange={setAutomaticTrial}
                />
              </Form.Item>
              {automaticTrial && (
                <>
                  <Form.Item label="每日发放上限" htmlFor="billing-plan-cap-mode">
                    <Select
                      id="billing-plan-cap-mode"
                      value={limitMode}
                      disabled={busy}
                      options={[
                        { value: 'unlimited', label: '不限' },
                        { value: 'limited', label: '设置上限' },
                      ]}
                      onChange={setLimitMode}
                    />
                  </Form.Item>
                  {limitMode === 'limited' && (
                    <Form.Item label="每日最多发放人数" htmlFor="billing-plan-cap-value" required>
                      <InputNumber
                        id="billing-plan-cap-value"
                        min={1}
                        max={2147483647}
                        precision={0}
                        value={dailyLimit}
                        disabled={busy}
                        onChange={setDailyLimit}
                      />
                    </Form.Item>
                  )}
                </>
              )}
            </>
          )}
          <PlanBenefitsEditor
            value={planBenefits}
            onChange={setPlanBenefits}
            disabled={busy}
            quotaLabel={
              planQuotaMode === 'default' || planQuotaBytes
                ? planMaterialQuotaLabel(planQuotaMode === 'default' ? null : planQuotaBytes)
                : undefined
            }
            batchLabel={
              batchMode === 'limited' && batchLimit === null
                ? undefined
                : batchRetouchLabel(features.batchRetouchLimit)
            }
            videoLabel={videoFeatureLabel(videoEnabled)}
          />
        </Form>
      </Modal>

      <Modal
        title={paymentAction?.refund ? '登记线下退款' : '确认线下收款'}
        open={Boolean(paymentAction)}
        onCancel={() => {
          if (!busy) setPaymentAction(null);
        }}
        onOk={() => void submitOrderPayment()}
        okText={paymentAction?.refund ? '确认退款登记' : '确定'}
        confirmLoading={busy}
        destroyOnHidden
      >
        {paymentAction && (
          <Form layout="vertical" component="div">
            {actionError && (
              <Alert type="error" showIcon message={actionError} style={{ marginBottom: 12 }} />
            )}
            <p className="dialog-description">
              订单号 {paymentAction.order.orderNo} · 用户 {paymentAction.order.username} · 核对金额{' '}
              {formatPriceYuan(paymentAction.order.amountMinor)}
              {paymentAction.refund
                ? '。登记退款前请确认已完成线下退款。本操作会撤回该周期的套餐和签到积分。如有已用或冻结积分，无法登记全额退款。'
                : '。'}
            </p>
            <Form.Item label="收款或退款备注" required style={{ marginBottom: 0 }}>
              <Input.TextArea
                aria-label="收款或退款备注"
                rows={3}
                maxLength={300}
                placeholder="请填写线下对公流水号或退款凭证备注…"
                value={actionReason}
                disabled={busy}
                onChange={(e) => setActionReason(e.target.value)}
              />
            </Form.Item>
          </Form>
        )}
      </Modal>
    </PageShell>
  );
}

export default BillingPage;
