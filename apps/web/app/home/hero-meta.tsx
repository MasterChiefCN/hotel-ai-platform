'use client';

import Link from 'next/link';
import { usePublicSession } from '../chrome';
import { Icon } from '../ui';

export function HomeHeroBadges() {
  const { options } = usePublicSession();
  return (
    <div className="hp-hero-badges">
      <span className="hp-pill">
        <span className="hp-pill-dot" aria-hidden="true" />
        为酒店管理者与从业者打造
      </span>
      {options?.registrationTrialEnabled && (
        <span className="hp-pill hp-pill-accent">新用户注册赠体验积分</span>
      )}
    </div>
  );
}

export function HomeBottomCta() {
  const { user, options } = usePublicSession();
  const guestEnabled = Boolean(!user && options?.guestModeEnabled);
  const trialEnabled = Boolean(options?.registrationTrialEnabled);

  const summary = user
    ? '已登录账号，可随时进入控制台继续你的酒店创作与运营任务。'
    : trialEnabled
      ? '新用户注册即赠体验积分，零门槛体验智能助手、视图工厂与 OTA 运营工作台。'
      : '一个账号统一管理智能助手、视图工厂、OTA 运营与 1 GiB 个人素材库。';

  return (
    <section className="hp-bottom-cta" aria-labelledby="hp-bottom-cta-title">
      <div className="hp-cta-box">
        <div className="hp-cta-copy">
          <h2 id="hp-bottom-cta-title">现在就让 AI 接手你的酒店日常运营</h2>
          <p>{summary}</p>
        </div>
        <div className="hp-cta-actions">
          {user ? (
            <>
              <Link href="/dashboard/agent" className="hp-cta-primary">
                进入控制台 <Icon name="arrow" size={16} />
              </Link>
              <Link href="/pricing" className="hp-cta-secondary">
                查看套餐
              </Link>
            </>
          ) : (
            <>
              <Link href="/register" className="hp-cta-primary">
                立即免费注册 <Icon name="arrow" size={16} />
              </Link>
              {guestEnabled ? (
                <Link href="/dashboard/agent" className="hp-cta-secondary">
                  免注册预览控制台
                </Link>
              ) : (
                <Link href="/login" className="hp-cta-secondary">
                  登录账号
                </Link>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
