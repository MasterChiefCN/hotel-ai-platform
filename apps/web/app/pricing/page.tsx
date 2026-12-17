'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import { yuan, type PlanView } from '../../../../packages/contracts/src/billing';
import { ErrorNotice, Icon, number, Skeleton } from '../ui';
import { rememberPlan } from '../subscription-intent';
import { PlanBenefits } from '../plan-benefits';
import {
  PlanSaleBanner,
  PlanSaleCompare,
  PlanSaleSavingsPill,
  planPrice,
  usePlanTime,
} from '../plan-sale';

const PRICING_RULES = [
  {
    icon: 'clock',
    title: '30 天滚动有效',
    description: '成功开通起生效，按 720 小时精确计算，不随自然月清零。',
  },
  {
    icon: 'up',
    title: '升级保留旧积分',
    description: '旧积分保留至原到期时间并优先使用，新积分开通起有效 30 天。',
  },
  {
    icon: 'shield',
    title: '线上支付',
    description: '下单后可用微信扫码付款。确认到账后自动开通，到期不自动续费。',
  },
] as const;

export default function Pricing() {
  const router = useRouter();
  const [plans, setPlans] = useState<PlanView[]>();
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>();
  const [revision, setRevision] = useState(0);
  const now = usePlanTime(plans);
  useEffect(() => {
    let active = true;
    api<PlanView[]>('/public/billing/plans')
      .then((value) => {
        if (active) {
          setPlans(value.sort((a, b) => (BigInt(a.priceMinor) < BigInt(b.priceMinor) ? -1 : 1)));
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
      router.push('/dashboard/billing');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        rememberPlan(plan.id);
        router.push('/?auth=login#home-access');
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
                  {index === 1 && <span className="badge">更多可能</span>}
                </div>
                {price.sale && (
                  <PlanSaleSavingsPill sale={price.sale} regularPriceMinor={plan.priceMinor} />
                )}
              </div>
              <p className="muted">
                {index === 0 ? '为日常探索，轻量开始。' : '为更多想法，留足空间。'}
              </p>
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
                features={plan.features}
              />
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
      <section className="pricing-rules" aria-labelledby="pricing-rules-title">
        <div className="pricing-rules-head">
          <h2 id="pricing-rules-title">订阅须知</h2>
          <span className="pricing-rules-note">按期计费 · 规则透明</span>
        </div>
        <ul className="rule-grid">
          {PRICING_RULES.map((rule) => (
            <li className="rule" key={rule.title}>
              <div className="rule-head">
                <span className="rule-icon" aria-hidden="true">
                  <Icon name={rule.icon} size={15} />
                </span>
                <h3>{rule.title}</h3>
              </div>
              <p>{rule.description}</p>
            </li>
          ))}
        </ul>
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
