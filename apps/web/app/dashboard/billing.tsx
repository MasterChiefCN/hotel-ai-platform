'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import {
  ledgerKindLabel,
  orderStatusLabel,
  yuan,
  type BillingSummary,
  type LedgerView,
  type OrderView,
  type PageResult,
  type PlanView,
} from '../../../../packages/contracts/src/billing';
const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

export default function Billing() {
  const router = useRouter();
  const [summary, setSummary] = useState<BillingSummary>();
  const [plans, setPlans] = useState<PlanView[]>([]);
  const [orders, setOrders] = useState<PageResult<OrderView>>({ items: [], page: 1, total: 0 });
  const [ledger, setLedger] = useState<PageResult<LedgerView>>({ items: [], page: 1, total: 0 });
  const [orderPage, setOrderPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const keys = useRef(new Map<string, string>());
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  useEffect(() => {
    let canceled = false;
    Promise.all([
      api<BillingSummary>('/billing/summary'),
      api<PlanView[]>('/billing/plans'),
      api<PageResult<OrderView>>(`/billing/orders?page=${orderPage}`),
      api<PageResult<LedgerView>>(`/billing/ledger?page=${ledgerPage}`),
    ])
      .then(([s, p, o, l]) => {
        if (!canceled) {
          setSummary(s);
          setPlans(p);
          setOrders(o);
          setLedger(l);
        }
      })
      .catch((e) => {
        if (!canceled) {
          if (e instanceof ApiError && e.status === 401) router.replace('/login');
          else setError(messageOf(e));
        }
      });
    return () => {
      canceled = true;
    };
  }, [revision, orderPage, ledgerPage, router]);
  useEffect(() => {
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [refresh]);
  async function subscribe(plan: PlanView) {
    const version = plan.versions[0]!;
    setError('');
    setBusy(true);
    try {
      let key = keys.current.get(version.id);
      if (!key) {
        key = `sub_${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
        keys.current.set(version.id, key);
      }
      await api('/billing/orders', 'POST', {
        planVersionId: version.id,
        idempotencyKey: key,
        acceptCalendarMonth: accepted,
      });
      keys.current.delete(version.id);
      setNotice('订阅申请已提交，请联系管理员确认线下收款。确认前不会发放积分。');
      setOrderPage(1);
      refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function cancel(id: string) {
    setError('');
    setBusy(true);
    try {
      await api(`/billing/orders/${id}/cancel`, 'POST');
      setNotice('已取消订阅申请。');
      refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="panel" aria-labelledby="credits-title">
        <div className="row">
          <h2 id="credits-title">套餐与积分</h2>
          <button
            className="outline"
            onClick={() => {
              setNotice('');
              refresh();
            }}
            disabled={busy}
          >
            刷新积分
          </button>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && <p className="success">{notice}</p>}
        {summary ? (
          <>
            <div className="credit-overview">
              <div>
                <span className="muted">可用积分</span>
                <strong data-testid="available-credits">{summary.available}</strong>
                <small>冻结中 {summary.held} 积分</small>
              </div>
              <div>
                <h3>{summary.subscription?.planName ?? '尚未订阅套餐'}</h3>
                {summary.subscription ? (
                  <>
                    <p>
                      每月 {summary.subscription.monthlyCredits} 积分 · ¥
                      {yuan(summary.subscription.priceMinor)}/月
                    </p>
                    <p className="muted">本期到期：{date(summary.subscription.endsAt)}</p>
                  </>
                ) : (
                  <p className="muted">选择下方套餐，管理员确认收款后生效。</p>
                )}
                {summary.subscription?.nextPeriod && (
                  <p className="success">
                    已续订下个月：{summary.subscription.nextPeriod.monthlyCredits} 积分，
                    {date(summary.subscription.nextPeriod.startsAt)} 生效。
                  </p>
                )}
              </div>
            </div>
            <p className="muted">
              积分按北京时间自然月计算，月底未用完作废；下次重置：{date(summary.nextResetAt)}
              。未续订不会自动扣费或发放新积分。
            </p>
          </>
        ) : (
          <p>正在加载套餐与积分…</p>
        )}
        <div className="billing-policy">
          <b>订阅须知</b>
          <p>
            月中首次开通收取整月费用并发放完整积分，有效期至当月月底；积分不结转。有效期内可为同一套餐预购下个月，不能立即换套餐或重置积分。
          </p>
          <p>
            微信支付尚未接入，当前仅支持提交申请后由管理员确认线下收款。请先联系平台确认收款方式。
            申请须在 30 分钟内且当前月底前确认，超时请重新申请。
          </p>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            我已了解自然月计费、月中开通及月底积分作废规则
          </label>
        </div>
        <div className="plan-grid">
          {plans.map((p) => (
            <article className="plan-card" key={p.id}>
              <h3>{p.name}</h3>
              <p>
                <b>¥{yuan(p.versions[0]!.priceMinor)}</b> / 月
              </p>
              <p>{p.versions[0]!.monthlyCredits} 积分 / 月</p>
              <button
                disabled={
                  !accepted ||
                  busy ||
                  Boolean(summary?.subscription?.nextPeriod) ||
                  Boolean(summary?.subscription && summary.subscription.planId !== p.id)
                }
                onClick={() => subscribe(p)}
              >
                {summary?.subscription?.planId === p.id ? '续订' : '申请'}
                {p.name}
              </button>
            </article>
          ))}
        </div>
        {plans.length === 0 && <p className="muted">暂无上架套餐，请联系管理员。</p>}
      </section>
      <section className="panel">
        <h2>订阅订单</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>套餐 / 订单</th>
                <th>金额</th>
                <th>生效与到期（北京时间）</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {orders.items.map((o) => (
                <tr key={o.id}>
                  <td>
                    {o.planName}
                    <br />
                    <small>{o.orderNo}</small>
                  </td>
                  <td>¥{yuan(o.amountMinor)}</td>
                  <td>
                    {date(o.startsAt)}
                    <br />至 {date(o.endsAt)}
                  </td>
                  <td>{orderStatusLabel[o.status]}</td>
                  <td>
                    {o.status === 'PENDING' ? (
                      <button className="text-button" disabled={busy} onClick={() => cancel(o.id)}>
                        取消申请
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {orders.total === 0 && <p className="muted">暂无订阅订单。</p>}
        <Pagination page={orderPage} total={orders.total} onChange={setOrderPage} label="订单" />
      </section>
      <section className="panel">
        <h2>积分流水</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>类型</th>
                <th>余额变动</th>
                <th>冻结变动</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {ledger.items.map((l) => (
                <tr key={l.id}>
                  <td>{date(l.createdAt)}</td>
                  <td>{ledgerKindLabel[l.kind] ?? l.kind}</td>
                  <td>{l.deltaRemaining}</td>
                  <td>{l.deltaHeld}</td>
                  <td>{l.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {ledger.total === 0 && <p className="muted">暂无积分流水。</p>}
        <Pagination
          page={ledgerPage}
          total={ledger.total}
          onChange={setLedgerPage}
          label="积分流水"
        />
      </section>
    </>
  );
}
function Pagination({
  page,
  total,
  onChange,
  label,
}: {
  page: number;
  total: number;
  onChange(page: number): void;
  label: string;
}) {
  if (total <= 20) return null;
  return (
    <div className="row billing-pagination">
      <button
        className="outline"
        aria-label={`${label}上一页`}
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        上一页
      </button>
      <span>
        第 {page} 页 · 共 {total} 条
      </span>
      <button
        className="outline"
        aria-label={`${label}下一页`}
        disabled={page * 20 >= total}
        onClick={() => onChange(page + 1)}
      >
        下一页
      </button>
    </div>
  );
}
