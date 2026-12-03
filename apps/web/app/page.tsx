import Link from 'next/link';
import { HomePrimaryAction } from './chrome';
import { HomeBottomCta, HomeHeroBadges } from './home/hero-meta';
import { HeroSandbox } from './home/hero-sandbox';
import { ModuleShowcase } from './home/module-showcase';
import { PricingPreview } from './home/pricing-preview';
import { ScenarioGrid } from './home/scenario-grid';
import { Icon } from './ui';
import './home/home.css';

const TRUST_HIGHLIGHTS = [
  { title: '全平台统一模型', detail: '无需选模型或配参数' },
  { title: '30 组实景动作卡', detail: '支持 30 张批量修图' },
  { title: 'OTA 四平台覆盖', detail: '携程 / 美团 / 飞猪 / 抖音' },
  { title: '失败免收积分', detail: '30 天透明滚动计费' },
] as const;

const ONBOARDING_STEPS = [
  {
    step: 'STEP 01',
    note: '一次配置，长期沿用',
    title: '登录并建好酒店档案',
    description:
      '支持账号密码或微信扫码登录；3 步填写酒店名称、地区、核心卖点、客群调性与可选 Logo。',
  },
  {
    step: 'STEP 02',
    note: '不用学写提示词',
    title: '发需求或选动作卡直接出活',
    description:
      '在助手里直接说业务目标，或在视图工厂 / OTA 选择对应动作卡上传实拍图，系统自动匹配能力完成任务。',
  },
  {
    step: 'STEP 03',
    note: '资产沉淀可复用',
    title: '对比精调并沉淀个人素材库',
    description:
      '成图支持原图滑块对照与多版本继续调整，全部成果自动归入 1 GiB 个人素材库随时下载原图或跨模块复用。',
  },
] as const;

export default function Home() {
  return (
    <div className="home-page">
      <section className="hero hp-hero">
        <div className="hp-hero-copy">
          <HomeHeroBadges />
          <h1>
            让酒店经营，
            <br />
            多一种可能。
          </h1>
          <p className="hp-hero-intro">
            面向酒店日常运营的一站式 AI 工作台：一个入口串联
            <strong>智能运营助手</strong>、<strong>30+ 酒店场景视觉修图</strong>、
            <strong>OTA 差评申诉与免费长图排版</strong>及 <strong>1 GiB 个人素材库</strong>
            ，无需配置复杂参数，打开即用。
          </p>
          <div className="hp-hero-actions">
            <HomePrimaryAction />
            <Link className="plain-link" href="/pricing">
              查看套餐 <Icon name="external" size={16} />
            </Link>
          </div>
          <div className="hp-trust-strip">
            {TRUST_HIGHLIGHTS.map((item) => (
              <div key={item.title} className="hp-trust-item">
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
              </div>
            ))}
          </div>
        </div>
        <HeroSandbox />
      </section>

      <ModuleShowcase />
      <ScenarioGrid />

      <section className="hp-section" aria-labelledby="hp-steps-title">
        <div className="hp-section-head">
          <div>
            <p className="hp-section-kicker">3 分钟即可上手</p>
            <h2 id="hp-steps-title" className="hp-section-title">
              三步跑通你的酒店 AI 运营流
            </h2>
          </div>
        </div>
        <div className="hp-steps-grid">
          {ONBOARDING_STEPS.map((item) => (
            <article key={item.step} className="hp-step-card">
              <div className="hp-step-top">
                <span className="hp-step-num">{item.step}</span>
                <span className="muted">{item.note}</span>
              </div>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </article>
          ))}
        </div>
      </section>

      <PricingPreview />
      <HomeBottomCta />
    </div>
  );
}
