'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import type {
  LedgerView,
  OrderView,
  BillingPageResult,
} from '../../../../../packages/contracts/src/billing';
import type { PaymentCapability } from '../../../../../packages/contracts/src/payments';
import { ErrorNotice, Icon, PageHeading, Skeleton } from '../../ui';
import { useDashboard } from '../shell';
import { compactDate } from './format';
import BillingOverview from './overview';
import PlanDrawer from './plan-drawer';
import BillingRecords from './records';
import './styles.css';

export default function Billing() {
  const router = useRouter();
  const { summary, summaryError, refresh, revision, openSubscription, openPayment } =
    useDashboard();
  const [tab, setTab] = useState<'ledger' | 'orders'>('ledger');
  const [orders, setOrders] = useState<BillingPageResult<OrderView>>();
  const [ledger, setLedger] = useState<BillingPageResult<LedgerView>>();
  const [orderPage, setOrderPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(10);
  const [ledgerPageSize, setLedgerPageSize] = useState(10);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [capability, setCapability] = useState<PaymentCapability>();
  const [rulesOpen, setRulesOpen] = useState(false);
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);

  useEffect(() => {
    const initialTab = new URLSearchParams(window.location.search).get('tab');
    if (initialTab === 'orders') setTab('orders');
  }, []);

  useEffect(() => {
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
  }, [revision]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api<BillingPageResult<OrderView>>(
        `/billing/orders?page=${orderPage}&pageSize=${orderPageSize}`,
      ),
      api<BillingPageResult<LedgerView>>(
        `/billing/ledger?page=${ledgerPage}&pageSize=${ledgerPageSize}`,
      ),
    ])
      .then(([o, l]) => {
        if (active) {
          setOrders(o);
          setLedger(l);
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
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision, orderPage, ledgerPage, orderPageSize, ledgerPageSize, router]);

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

  const pending = orders?.items.find((order) => order.status === 'PENDING');
  const pendingWechat = Boolean(
    capability?.wechat.enabled || pending?.paymentProvider === 'WECHAT',
  );

  function changePage(page: number) {
    if (tab === 'ledger') setLedgerPage(page);
    else setOrderPage(page);
  }

  function changePageSize(pageSize: number) {
    if (tab === 'ledger') {
      setLedgerPageSize(pageSize);
      setLedgerPage(1);
    } else {
      setOrderPageSize(pageSize);
      setOrderPage(1);
    }
  }

  return (
    <section className="billing-page">
      <PageHeading title="订阅与积分">
        <button
          type="button"
          className="outline billing-rules-toggle"
          aria-expanded={rulesOpen}
          aria-controls="billing-rules-panel"
          onClick={() => setRulesOpen((open) => !open)}
        >
          <Icon name="info" size={16} />
          计费规则
        </button>
      </PageHeading>

      {rulesOpen && (
        <div id="billing-rules-panel" className="billing-rules-panel">
          <div>
            <strong>周期与清零</strong>
            <span>每期固定 30 天（720 小时），不自动扣费；未用完积分到期作废，不结转。</span>
          </div>
          <div>
            <strong>续订与升级</strong>
            <span>
              已付下期于本期结束后生效；有效期内升级立即置换积分并重算 30 天（已付下期顺延）。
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
            <strong>时间标准</strong>
            <span>页面中展示的周期、申请与流水时间均以北京时间为准。</span>
          </div>
        </div>
      )}

      {summaryError && <ErrorNotice message={summaryError} retry={() => void refresh()} />}
      {error && <ErrorNotice message={error} retry={() => void refresh()} />}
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

      {!summary && !summaryError && <Skeleton />}
      {summary && (
        <BillingOverview
          summary={summary}
          pending={pending}
          onRenew={(planId) => openSubscription(planId)}
          onOpenPlans={() => setPlanDrawerOpen(true)}
        />
      )}

      <BillingRecords
        tab={tab}
        onTabChange={setTab}
        ledger={ledger}
        orders={orders}
        ledgerPage={ledgerPage}
        orderPage={orderPage}
        onPageChange={changePage}
        pageSize={tab === 'ledger' ? ledgerPageSize : orderPageSize}
        onPageSizeChange={changePageSize}
        loading={loading}
        busy={busy}
        wechatEnabled={Boolean(capability?.wechat.enabled)}
        onRefresh={() => void refresh()}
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
