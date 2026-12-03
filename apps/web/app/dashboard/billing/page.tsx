'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  yuan,
  type LedgerView,
  type OrderView,
  type BillingPageResult,
  type PlanView,
  type SubscriptionGiftView,
} from '../../../../../packages/contracts/src/billing';
import type { PaymentCapability } from '../../../../../packages/contracts/src/payments';
import { ErrorNotice, Icon, number, Skeleton } from '../../ui';
import { PlanBenefits } from '../../plan-benefits';
import {
  PlanSaleBanner,
  PlanSaleCompare,
  PlanSaleSavingsPill,
  planPrice,
  usePlanTime,
} from '../../plan-sale';
import { creditUsageStats } from '../overview/helpers';
import { useDashboard } from '../shell';
import { compactDate, cycleProgress, LEDGER_FILTER_OPTIONS, type LedgerFilterKey } from './format';
import BillingOverview from './overview';
import PlanDrawer from './plan-drawer';
import BillingRecords, { type BillingRecordsTab } from './records';
import DailyCheckInCard from './daily-check-in-card';
import './styles.css';

export default function Billing() {
  const router = useRouter();
  const {
    isGuest,
    registrationTrialEnabled,
    summary,
    summaryError,
    refresh,
    revision,
    openSubscription,
    openPayment,
    requireAuth,
  } = useDashboard();
  const [tab, setTab] = useState<BillingRecordsTab>('ledger');
  const [publicPlans, setPublicPlans] = useState<PlanView[]>();
  const [publicPlansError, setPublicPlansError] = useState('');
  const [orders, setOrders] = useState<BillingPageResult<OrderView>>();
  const [ledger, setLedger] = useState<BillingPageResult<LedgerView>>();
  const [gifts, setGifts] = useState<BillingPageResult<SubscriptionGiftView>>();
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilterKey>('ALL');
  const [orderPage, setOrderPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [giftPage, setGiftPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(10);
  const [ledgerPageSize, setLedgerPageSize] = useState(10);
  const [giftPageSize, setGiftPageSize] = useState(10);
  const [error, setError] = useState('');
  const [giftError, setGiftError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [giftsLoading, setGiftsLoading] = useState(true);
  const [capability, setCapability] = useState<PaymentCapability>();
  const [rulesOpen, setRulesOpen] = useState(false);
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);

  const rulesWrapRef = useRef<HTMLDivElement>(null);
  const rulesBtnRef = useRef<HTMLButtonElement>(null);
  const now = usePlanTime(publicPlans);

  useEffect(() => {
    if (!isGuest) return;
    let active = true;
    api<PlanView[]>('/public/billing/plans')
      .then((value) => {
        if (!active) return;
        setPublicPlans(
          value.sort((a, b) => (BigInt(a.priceMinor) < BigInt(b.priceMinor) ? -1 : 1)),
        );
        setPublicPlansError('');
      })
      .catch((cause) => {
        if (active) setPublicPlansError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [isGuest, revision]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'orders') setTab('orders');
    if (params.get('plans') === '1') setPlanDrawerOpen(true);
  }, []);

  useEffect(() => {
    if (!rulesOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (rulesWrapRef.current && !rulesWrapRef.current.contains(event.target as Node)) {
        setRulesOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setRulesOpen(false);
        rulesBtnRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [rulesOpen]);

  useEffect(() => {
    if (isGuest) return;
    let active = true;
    api<PaymentCapability>('/billing/payments')
      .then((value) => {
        if (active) setCapability(value);
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [revision, isGuest]);

  useEffect(() => {
    if (isGuest) return;
    let active = true;
    setOrdersLoading(true);
    api<BillingPageResult<OrderView>>(`/billing/orders?page=${orderPage}&pageSize=${orderPageSize}`)
      .then((value) => {
        if (active) {
          setOrders(value);
          setError('');
        }
      })
      .catch((cause) => {
        if (active) {
          if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
          else setError(messageOf(cause));
        }
      })
      .finally(() => {
        if (active) setOrdersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision, orderPage, orderPageSize, router, isGuest]);

  useEffect(() => {
    if (isGuest) return;
    let active = true;
    setLedgerLoading(true);
    const kinds = LEDGER_FILTER_OPTIONS.find((item) => item.key === ledgerFilter)?.kinds ?? '';
    const kindQuery = kinds ? `&kind=${kinds}` : '';
    api<BillingPageResult<LedgerView>>(
      `/billing/ledger?page=${ledgerPage}&pageSize=${ledgerPageSize}${kindQuery}`,
    )
      .then((value) => {
        if (active) {
          setLedger(value);
          setError('');
        }
      })
      .catch((cause) => {
        if (active) {
          if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
          else setError(messageOf(cause));
        }
      })
      .finally(() => {
        if (active) setLedgerLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision, ledgerPage, ledgerPageSize, ledgerFilter, router, isGuest]);

  useEffect(() => {
    if (isGuest || tab !== 'gifts') return;
    let active = true;
    setGiftsLoading(true);
    setGiftError('');
    api<BillingPageResult<SubscriptionGiftView>>(
      `/billing/gifts?page=${giftPage}&pageSize=${giftPageSize}`,
    )
      .then((value) => {
        if (active) setGifts(value);
      })
      .catch((cause) => {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
        else setGiftError(messageOf(cause));
      })
      .finally(() => {
        if (active) setGiftsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, revision, giftPage, giftPageSize, router, isGuest]);

  async function cancel(order: OrderView) {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await api(`/billing/orders/${order.id}/cancel`, 'POST');
      setNotice('订阅申请已取消。');
      await refresh();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }

  const pending = orders?.items.find((order) => order.status === 'PENDING');
  const pendingWechat = Boolean(
    capability?.wechat.enabled || pending?.paymentProvider === 'WECHAT',
  );

  const subscription = summary?.subscription;
  const cycle = subscription ? cycleProgress(subscription.startsAt, subscription.endsAt) : null;
  const stats = summary ? creditUsageStats(summary) : null;
  const isExpiringWithSurplus = Boolean(
    !pending &&
    subscription &&
    !subscription.nextPeriod &&
    cycle &&
    cycle.remainingDays <= 5 &&
    stats &&
    stats.remainingPercent >= 30,
  );

  function changePage(page: number) {
    if (tab === 'ledger') setLedgerPage(page);
    else if (tab === 'orders') setOrderPage(page);
    else setGiftPage(page);
  }

  function changePageSize(pageSize: number) {
    if (tab === 'ledger') {
      setLedgerPageSize(pageSize);
      setLedgerPage(1);
    } else if (tab === 'orders') {
      setOrderPageSize(pageSize);
      setOrderPage(1);
    } else {
      setGiftPageSize(pageSize);
      setGiftPage(1);
    }
  }

  function changeLedgerFilter(filter: LedgerFilterKey) {
    setLedgerFilter(filter);
    setLedgerPage(1);
  }

  const rulesPopover = rulesOpen && (
    <div
      id="billing-rules-popover"
      className="billing-rules-popover"
      role="region"
      aria-label="计费规则说明"
    >
      <div className="billing-rules-popover-head">
        <strong>计费与周期规则</strong>
        <button
          type="button"
          className="icon-button"
          aria-label="关闭计费规则"
          onClick={() => {
            setRulesOpen(false);
            rulesBtnRef.current?.focus();
          }}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="billing-rules-list">
        <div>
          <strong>周期与清零</strong>
          <span>每期固定 30 天（720 小时），不自动扣费；未用完积分到期作废，不结转。</span>
        </div>
        <div>
          <strong>续订与升级</strong>
          <span>
            升级保留旧积分至原到期时间，扣费时先用最早到期的积分。新额度从开通起算 30
            天，已安排的下期顺延。
          </span>
        </div>
        <div>
          <strong>付款方式</strong>
          <span>
            {isGuest
              ? '支持平台开通套餐流程（支持扫码或管理员核对开通，以结算页为准）。'
              : capability?.wechat.enabled
                ? '支持微信扫码支付，确认到账后自动开通套餐。'
                : '当前需管理员核对线下收款后开通，微信支付暂未开放。'}
          </span>
        </div>
        <div>
          <strong>异常保护与时间标准</strong>
          <span>模型或搜索失败调用免收积分；页面时间均以北京时间为准。</span>
        </div>
      </div>
    </div>
  );

  if (isGuest) {
    return (
      <section className="billing-page">
        <header className="bl-header">
          <div className="bl-header-copy">
            <h1>订阅与积分</h1>
            <p className="bl-subtitle">
              查看当前上架的 30
              天周期套餐与计费规则；登录后可开通套餐、参与每日签到与查看个人积分明细。
            </p>
          </div>
          <div className="bl-header-actions" ref={rulesWrapRef}>
            <button
              ref={rulesBtnRef}
              type="button"
              className="outline billing-rules-toggle"
              aria-expanded={rulesOpen}
              aria-controls="billing-rules-popover"
              onClick={() => setRulesOpen((open) => !open)}
            >
              <Icon name="info" size={16} />
              计费规则
            </button>
            <button
              type="button"
              className="outline"
              onClick={() =>
                requireAuth({
                  actionLabel: '参与每日签到领取积分',
                  returnTo: '/dashboard/billing',
                })
              }
            >
              <Icon name="sparkle" size={16} />
              每日签到（需登录）
            </button>
            {rulesPopover}
          </div>
        </header>

        {registrationTrialEnabled && (
          <div className="info-notice" role="status">
            <Icon name="sparkle" />
            <div>
              <strong>新用户注册体验积分已开启</strong>
              <p>注册账号即可获得体验积分，无需先购买正式套餐即可试用生成功能。</p>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                requireAuth({
                  actionLabel: '注册领取新用户体验积分',
                  returnTo: '/dashboard/billing',
                })
              }
            >
              注册领取 →
            </button>
          </div>
        )}

        {publicPlansError && (
          <ErrorNotice message={publicPlansError} retry={() => void refresh()} />
        )}
        {!publicPlans && !publicPlansError && <Skeleton label="正在加载公开套餐目录" />}

        {publicPlans && publicPlans.length === 0 && (
          <div className="panel empty-state">
            <Icon name="card" size={28} />
            <h3>暂无已上架套餐</h3>
            <p>管理员上架套餐后将在这里实时展示真实价格与额度。</p>
          </div>
        )}

        {publicPlans && publicPlans.length > 0 && (
          <div className="pricing-grid">
            {publicPlans.map((plan, index) => {
              const price = planPrice(plan, now);
              return (
                <article
                  aria-label={plan.name}
                  key={plan.id}
                  className={`pricing-card ${index === 1 ? 'featured' : ''}`}
                >
                  <div className="plan-card-head">
                    <div className="plan-title">
                      <h2>{plan.name}</h2>
                      {index === 1 && <span className="badge">推荐</span>}
                    </div>
                    {price.sale && (
                      <PlanSaleSavingsPill sale={price.sale} regularPriceMinor={plan.priceMinor} />
                    )}
                  </div>
                  <div className="plan-price-block">
                    <div className="plan-price-row">
                      <p className="plan-price">
                        <span>¥</span>
                        <strong>{yuan(price.amountMinor).replace(/\.00$/, '')}</strong>
                        <span>/ 30 天</span>
                      </p>
                      {price.sale && (
                        <PlanSaleCompare
                          sale={price.sale}
                          regularPriceMinor={plan.priceMinor}
                          showSavings={false}
                          className="plan-price-compare"
                        />
                      )}
                    </div>
                    {price.sale && <PlanSaleBanner sale={price.sale} now={now} />}
                  </div>
                  <p className="plan-credits">
                    <strong>{number(plan.periodCredits)}</strong> 积分 / 30 天
                  </p>
                  <PlanBenefits
                    benefits={plan.benefits}
                    materialQuotaBytes={plan.materialQuotaBytes}
                  />
                  <button
                    type="button"
                    className={index === 1 ? '' : 'outline'}
                    onClick={() => openSubscription(plan.id)}
                  >
                    选择此套餐（登录后开通）
                    <Icon name="arrow" size={17} />
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="billing-page">
      <header className="bl-header">
        <div className="bl-header-copy">
          <h1>订阅与积分</h1>
          <p className="bl-subtitle">
            {subscription && cycle
              ? `${subscription.planName}使用中 · 本期剩余 ${cycle.remainingDays} 天（${compactDate(subscription.endsAt)} 到期）`
              : '开通 30 天周期套餐后即可使用智能助手、视图工厂与 OTA 运营工具。'}
          </p>
        </div>
        <div className="bl-header-actions" ref={rulesWrapRef}>
          <button
            ref={rulesBtnRef}
            type="button"
            className="outline billing-rules-toggle"
            aria-expanded={rulesOpen}
            aria-controls="billing-rules-popover"
            onClick={() => setRulesOpen((open) => !open)}
          >
            <Icon name="info" size={16} />
            计费规则
          </button>
          <button
            type="button"
            className="outline billing-refresh-btn"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <Icon name="refresh" size={15} />
            刷新积分
          </button>
          {rulesOpen && (
            <div
              id="billing-rules-popover"
              className="billing-rules-popover"
              role="region"
              aria-label="计费规则说明"
            >
              <div className="billing-rules-popover-head">
                <strong>计费与周期规则</strong>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="关闭计费规则"
                  onClick={() => {
                    setRulesOpen(false);
                    rulesBtnRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
              <div className="billing-rules-list">
                <div>
                  <strong>周期与清零</strong>
                  <span>每期固定 30 天（720 小时），不自动扣费；未用完积分到期作废，不结转。</span>
                </div>
                <div>
                  <strong>续订与升级</strong>
                  <span>
                    升级保留旧积分至原到期时间，扣费时先用最早到期的积分。新额度从开通起算 30
                    天，已安排的下期顺延。
                  </span>
                </div>
                <div>
                  <strong>付款方式</strong>
                  <span>
                    {capability?.wechat.enabled
                      ? '支持微信扫码支付，确认到账后自动开通套餐。'
                      : '当前需管理员核对线下收款后开通，微信支付暂未开放。'}
                  </span>
                </div>
                <div>
                  <strong>异常保护与时间标准</strong>
                  <span>模型或搜索失败调用免收积分；页面时间均以北京时间为准。</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {summaryError && <ErrorNotice message={summaryError} retry={() => void refresh()} />}
      {error && <ErrorNotice message={error} retry={() => void refresh()} />}
      {tab === 'gifts' && giftError && (
        <ErrorNotice message={giftError} retry={() => void refresh()} />
      )}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}

      {pending && (
        <div className="info-notice billing-pending-banner">
          <Icon name="info" />
          <div>
            <strong>{pendingWechat ? '订阅订单待付款' : '订阅申请待确认收款'}</strong>
            <p>
              {pending.planName} · 截止 {compactDate(pending.expiresAt)}
              {pendingWechat ? ' · 到账自动开通' : ' · 请联系管理员核对线下收款'}
            </p>
          </div>
          <button
            className="text-button"
            onClick={() => (pendingWechat ? openPayment(pending.id) : setTab('orders'))}
          >
            {pendingWechat ? '微信扫码支付 →' : '查看订单 →'}
          </button>
        </div>
      )}

      {isExpiringWithSurplus && summary && subscription && cycle && stats && (
        <div className="info-notice billing-expiring-banner">
          <Icon name="info" />
          <div>
            <strong>周期临期提醒</strong>
            <p>
              本期将于 {cycle.remainingDays} 天后（{compactDate(subscription.endsAt)}
              ）到期，当前仍剩余 {stats.remainingPercent}% 积分，到期不结转，建议提前安排客房修图或
              OTA 文案任务。
            </p>
          </div>
          <Link href="/dashboard/visual-factory" className="text-link">
            去使用积分 →
          </Link>
        </div>
      )}

      {!summary && !summaryError && <Skeleton />}
      {summary && (
        <BillingOverview
          summary={summary}
          pending={pending}
          onRenew={(planId) => openSubscription(planId)}
          onOpenPlans={() => setPlanDrawerOpen(true)}
          footer={
            subscription ? (
              <DailyCheckInCard
                revision={revision}
                onClaim={async () => {
                  changeLedgerFilter('ALL');
                  await refresh();
                }}
              />
            ) : null
          }
        />
      )}

      <BillingRecords
        tab={tab}
        onTabChange={setTab}
        ledger={ledger}
        orders={orders}
        gifts={gifts}
        ledgerFilter={ledgerFilter}
        onLedgerFilterChange={changeLedgerFilter}
        ledgerPage={ledgerPage}
        orderPage={orderPage}
        giftPage={giftPage}
        onPageChange={changePage}
        pageSize={{ ledger: ledgerPageSize, orders: orderPageSize, gifts: giftPageSize }[tab]}
        onPageSizeChange={changePageSize}
        loading={{ ledger: ledgerLoading, orders: ordersLoading, gifts: giftsLoading }[tab]}
        busy={busy}
        wechatEnabled={Boolean(capability?.wechat.enabled)}
        onOpenPayment={openPayment}
        onCancelOrder={(order) => void cancel(order)}
      />

      {planDrawerOpen && (
        <PlanDrawer
          subscription={summary?.subscription ?? null}
          pending={pending}
          onClose={() => setPlanDrawerOpen(false)}
          onSelectPlan={(planId) => {
            setPlanDrawerOpen(false);
            openSubscription(planId);
          }}
          onViewPending={() => setTab('orders')}
        />
      )}
    </section>
  );
}
