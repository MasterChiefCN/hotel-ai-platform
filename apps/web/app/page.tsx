import Link from 'next/link';
import { FeatureCards, Geometry, Icon } from './ui';
export default function Home() {
  return (
    <div className="home-page">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">为酒店管理者与从业者打造</p>
          <h1>
            让酒店经营，
            <br />
            多一种可能。
          </h1>
          <p className="intro">连接 AI 能力，探索更高效的运营与创作。</p>
          <div className="actions">
            <Link className="button" href="/register">
              创建账号 <Icon name="arrow" size={19} />
            </Link>
            <Link className="plain-link" href="/pricing">
              查看套餐 <Icon name="external" size={17} />
            </Link>
          </div>
        </div>
        <div className="hero-art">
          <Geometry />
          <span className="art-caption">IDEAS INTO POSSIBILITIES</span>
        </div>
      </section>
      <section className="home-features">
        <p className="section-eyebrow">从想法，到更清晰的行动</p>
        <FeatureCards />
      </section>
      <section className="home-cta">
        <div>
          <h2>一个账号，管理订阅与积分。</h2>
          <p>登录后进入控制台，查看个人用量与订阅状态。</p>
        </div>
        <Link href="/pricing" className="text-link">
          了解月度套餐 <Icon name="arrow" size={18} />
        </Link>
      </section>
    </div>
  );
}
