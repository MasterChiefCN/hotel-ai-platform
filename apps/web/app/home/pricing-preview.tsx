'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../../../../packages/client/src';
import { yuan, type PlanView } from '../../../../packages/contracts/src/billing';
import { usePublicSession } from '../chrome';
import { PlanBenefits } from '../plan-benefits';
import {
  PlanSaleBanner,
  PlanSaleCompare,
  PlanSaleSavingsPill,
  planPrice,
  usePlanTime,
} from '../plan-sale';
import { rememberPlan } from '../subscription-intent';
import { Icon, number } from '../ui';

const GUARANTEES = [
  {
    title: '30 天滚动有效',
    description: '成功开通起计满 720 小时，不按自然月清零',
  },
  {
    title: '失败调用全额免收',
    description: '网络或上游异常不扣积分，不欠费、不追扣下期',
  },
  {
    title: '升级保留旧积分',
    description: '旧批次保留至原到期时间并优先扣完，新额度满 30 天',
  },
  {
    title: '到期不自动续费',
    description: '支持微信扫码付款即时开通，用量流水随时可查',
  },
] as const;

export function PricingPreview() {
  const router = useRouter();
  const { user } = usePublicSession();
  const [plans, setPlans] = useState<PlanView[]>();
  const [failed, setFailed] = useState(false);
  const now = usePlanTime(plans);

  useEffect(() => {
    let active = true;
    api<PlanView[]>('/public/billing/plans')
      .then((list) => {
        if (!active) return;
        const sorted = [...list].sort((a, b) =>
          BigInt(a.priceMinor) < BigInt(b.priceMinor) ? -1 : 1,
        );
        setPlans(sorted.slice(0, 2));
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  function selectPlan(planId: string) {
    rememberPlan(planId);
    router.push(user ? '/dashboard/billing' : '/login');
  }

  return (
    <section id="pricing-preview" className="hp-section" aria-labelledby="hp-pricing-title">
      <div className="hp-pricing-layout">
        <div>
          <p className="hp-section-kicker">透明计费 · 无套路</p>
          <h2 id="hp-pricing-title" className="hp-section-title">
            按 30 天滚动订阅，用多少清清楚楚
          </h2>
          <p className="hp-section-desc">
            页面同步平台当前上架套餐与限时活动价，无需先登录也能查看全部价格与规则。
          </p>
          <div className="hp-guarantees">
            {GUARANTEES.map((item) => (
              <div key={item.title} className="hp-guarantee-item">
                <strong>{item.title}</strong>
                <span>{item.description}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          {!plans && !failed && (
            <div className="hp-plan-cards" aria-label="正在加载套餐">
              <div className="hp-plan-card">
                <div className="skeleton" style={{ height: 22, width: '55%' }} />
                <div className="skeleton" style={{ height: 34, width: '70%' }} />
                <div className="skeleton" style={{ height: 42, width: '100%' }} />
              </div>
              <div className="hp-plan-card">
                <div className="skeleton" style={{ height: 22, width: '55%' }} />
                <div className="skeleton" style={{ height: 34, width: '70%' }} />
                <div className="skeleton" style={{ height: 42, width: '100%' }} />
              </div>
            </div>
          )}

          {plans && plans.length > 0 && (
            <div className="hp-plan-cards">
              {plans.map((plan, index) => {
                const price = planPrice(plan, now);
                const featured = plans.length > 1 && index === 1;
                return (
                  <article
                    key={plan.id}
                    aria-label={plan.name}
                    className={`hp-plan-card${featured ? ' is-featured' : ''}`}
                  >
                    <div>
                      <div className="hp-plan-card-head">
                        <h3>{plan.name}</h3>
                        {price.sale ? (
                          <PlanSaleSavingsPill
                            sale={price.sale}
                            regularPriceMinor={plan.priceMinor}
                          />
                        ) : (
                          featured && <span className="badge">更多可能</span>
                        )}
                      </div>
                      <div className="hp-plan-price-row" style={{ marginTop: 10 }}>
                        <p className="hp-plan-price">
                          <span>¥</span>
                          <strong>{yuan(price.amountMinor).replace(/\.00$/, '')}</strong>
                          <span>/ {plan.billingDays} 天</span>
                        </p>
                        {price.sale && (
                          <PlanSaleCompare
                            sale={price.sale}
                            regularPriceMinor={plan.priceMinor}
                            showSavings={false}
                          />
                        )}
                      </div>
                      {price.sale && (
                        <div style={{ marginTop: 8 }}>
                          <PlanSaleBanner sale={price.sale} now={now} compact />
                        </div>
                      )}
                      <p className="hp-plan-credits" style={{ marginTop: 10 }}>
                        {number(plan.periodCredits)} 积分 / {plan.billingDays} 天
                      </p>
                      <div style={{ marginTop: 12 }}>
                        <PlanBenefits
                          benefits={plan.benefits.slice(0, 3)}
                          materialQuotaBytes={plan.materialQuotaBytes}
                          features={plan.features}
                          compact
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      className={featured ? '' : 'outline'}
                      onClick={() => selectPlan(plan.id)}
                    >
                      {user ? '订阅此套餐' : '登录后订阅'} <Icon name="arrow" size={15} />
                    </button>
                  </article>
                );
              })}
            </div>
          )}

          {(failed || (plans && plans.length === 0)) && (
            <div className="hp-plan-fallback">
              <h3>灵活按期订阅，透明明细可查</h3>
              <p>
                所有套餐均以人民币按 30 天（720
                小时）计期，文本按实际用量结算、图片按张固定计价、OTA
                长图排版免费导出。前往价格页可查看平台最新上架方案。
              </p>
              <div>
                <Link href="/pricing" className="button outline small-button">
                  查看套餐与计费规则 <Icon name="arrow" size={15} />
                </Link>
              </div>
            </div>
          )}

          <div className="hp-pricing-foot">
            <span>实际积分单价与权益以平台实时公布为准</span>
            <Link href="/pricing" className="text-link">
              查看完整套餐与计费规则 <Icon name="arrow" size={14} />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
