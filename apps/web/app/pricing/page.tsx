'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import { yuan, type PlanView } from '../../../../packages/contracts/src/billing';
import { ErrorNotice, Icon, number, Skeleton } from '../ui';
import { rememberPlan } from '../subscription-intent';

export default function Pricing() {
  const router = useRouter();
  const [plans, setPlans] = useState<PlanView[]>();
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api<PlanView[]>('/public/billing/plans')
      .then((value) => {
        if (active) {
          setPlans(
            value
              .filter((p) => p.versions.length)
              .sort((a, b) =>
                BigInt(a.versions[0]!.priceMinor) < BigInt(b.versions[0]!.priceMinor) ? -1 : 1,
              ),
          );
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    api('/auth/me')
      .then(() => {
        if (active) setSignedIn(true);
      })
      .catch(() => {
        if (active) setSignedIn(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  async function select(plan: PlanView) {
    setBusy(plan.id);
    setError('');
    try {
      await api('/auth/me');
      rememberPlan(plan.id);
      router.push('/dashboard');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        rememberPlan(plan.id);
        router.push('/login');
      } else setError(messageOf(cause));
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <div className="pricing-page">
      <div className="pricing-heading">
        <p className="eyebrow">按需选择，从容开始</p>
        <h1>简单的套餐，清晰的额度。</h1>
        <p>每期 30 天，按需选择。未登录也可查看全部价格。</p>
        <span className="currency-note">人民币 · 每期 30 天</span>
      </div>
      {error && <ErrorNotice message={error} retry={() => setRevision((v) => v + 1)} />}
      {!plans && !error && <Skeleton label="正在加载套餐价格" />}
      {plans?.length === 0 && (
        <div className="empty-state panel">
          <Icon name="card" size={32} />
          <h2>暂无可订阅套餐</h2>
          <p>套餐上架后将在这里显示，请稍后再来。</p>
        </div>
      )}
      <div className="pricing-grid">
        {plans?.map((plan, index) => {
          const version = plan.versions[0]!;
          return (
            <article
              aria-label={plan.name}
              key={plan.id}
              className={`pricing-card ${index === 1 ? 'featured' : ''}`}
            >
              <div className="plan-title">
                <h2>{plan.name}</h2>
                {index === 1 && <span className="badge">更多可能</span>}
              </div>
              <p className="muted">
                {index === 0 ? '为日常探索，轻量开始。' : '为更多想法，留足空间。'}
              </p>
              <p className="plan-price">
                <span>¥</span>
                <strong>{yuan(version.priceMinor).replace(/\.00$/, '')}</strong>
                <span>/ 30 天</span>
              </p>
              <p className="plan-credits">
                <strong>{number(version.periodCredits)}</strong> 积分 / 30 天
              </p>
              <ul className="plan-benefits">
                {['个人独立积分账户', '用量与积分明细', '30 天有效，到期不结转'].map((text) => (
                  <li key={text}>
                    <Icon name="check" size={19} />
                    {text}
                  </li>
                ))}
              </ul>
              <button
                className={index === 1 ? '' : 'outline'}
                disabled={Boolean(busy)}
                onClick={() => void select(plan)}
              >
                {busy === plan.id ? '正在进入…' : signedIn ? '订阅此套餐' : '登录后订阅'}
                <Icon name="arrow" size={17} />
              </button>
            </article>
          );
        })}
      </div>
      <section className="pricing-rules">
        <h2>订阅前，请先了解</h2>
        <div className="rule-grid">
          {[
            '成功开通起有效 30 天（720 小时），不按月末清零。',
            '每期发放完整积分，到期作废；升级替换积分并重新计算 30 天。',
            '提交订阅申请，由管理员确认线下收款；不自动扣费。',
          ].map((text, i) => (
            <div className="rule" key={text}>
              <span>{i + 1}</span>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="pricing-faq">
        <div>
          <h3>必须登录才能购买吗？</h3>
          <p>查看无需登录，提交订阅申请时需先登录。</p>
        </div>
        <div>
          <h3>积分会累积吗？</h3>
          <p>不会，本期结束时到期。同套餐可预购下一期；有效期内可升级，降级须等套餐到期。</p>
        </div>
      </section>
    </div>
  );
}
