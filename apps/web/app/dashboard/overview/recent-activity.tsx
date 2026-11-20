'use client';
import Link from 'next/link';
import { useState } from 'react';
import type {
  DashboardOverview,
  DashboardRecentItem,
  DashboardRecentModule,
} from '../../../../../packages/contracts/src/dashboard';
import { BrandMark, ErrorNotice, Icon } from '../../ui';
import { formatRelativeTime, moduleLabel, recentStatusMeta, sceneLabel } from './helpers';

type FilterValue = 'all' | DashboardRecentModule;

const filters: { id: FilterValue; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'agent', label: '智能助手' },
  { id: 'visual', label: '视图工厂' },
  { id: 'ota', label: 'OTA 运营' },
];

function RecentThumb({ item }: { item: DashboardRecentItem }) {
  const [broken, setBroken] = useState(false);

  if (item.module === 'visual' && item.thumbnailUrl && !broken) {
    return (
      <span className="ov-work-thumb">
        <img src={item.thumbnailUrl} alt="" loading="lazy" onError={() => setBroken(true)} />
      </span>
    );
  }
  if (item.module === 'visual') {
    return (
      <span className="ov-work-thumb ov-work-thumb-brand">
        <BrandMark size={20} />
      </span>
    );
  }
  return (
    <span className="ov-work-thumb">
      <Icon name={item.module === 'agent' ? 'bulb' : 'document'} size={18} />
    </span>
  );
}

function OnboardingChecklist({ overview }: { overview: DashboardOverview }) {
  const profileReady = overview.hotelProfile.readiness === 'READY';
  const hasMaterials = overview.materials.count > 0;
  const hasCreations = overview.recentItems.length > 0;

  const steps = [
    {
      num: '1',
      done: profileReady,
      title: '完善「酒店资料与品牌偏好」',
      description: profileReady
        ? `已完成资料建档（${overview.hotelProfile.name || '已就绪'}），将自动应用到助手创作。`
        : `填写酒店名称、地区、卖点与客群等必填项（当前还差 ${overview.hotelProfile.missingFields.length} 项）。`,
      cta: profileReady ? '管理资料' : '去填写资料',
      href: '/dashboard/agent?profile=1',
    },
    {
      num: '2',
      done: hasMaterials,
      title: '上传酒店实景照至素材库',
      description: hasMaterials
        ? `已入库 ${overview.materials.count} 张图片，可在视图工厂与智能助手中直接复用。`
        : '上传客房、大堂或菜品原图，视图工厂与 OTA 详情页长图可直接选取复用。',
      cta: hasMaterials ? '查看素材' : '去上传素材',
      href: '/dashboard/materials',
    },
    {
      num: '3',
      done: hasCreations,
      title: '发起首次 AI 创作或体验 OTA 工具',
      description: '尝试一次客房光影增强、文案策划或针对住客评价生成差评回复草案。',
      cta: '去视图工厂',
      href: '/dashboard/visual-factory',
    },
  ];

  return (
    <section className="ov-card" aria-labelledby="ov-onboarding-heading">
      <div className="ov-card-head">
        <div className="ov-heading-with-pill">
          <h2 id="ov-onboarding-heading">3 步快速上手指南</h2>
          <span className="ov-pill ov-pill-blue">新手引导</span>
        </div>
        <span className="ov-section-note">基于真实进度同步</span>
      </div>
      <div className="ov-step-list">
        {steps.map((step) => (
          <div key={step.num} className={`ov-step-row ${step.done ? 'done' : ''}`}>
            <div className="ov-step-main">
              <span className="ov-step-badge" aria-hidden="true">
                {step.done ? <Icon name="check" size={14} /> : step.num}
              </span>
              <div className="ov-step-copy">
                <strong>{step.title}</strong>
                <p>{step.description}</p>
              </div>
            </div>
            <Link href={step.href} className="text-link ov-step-cta">
              {step.cta} <Icon name="arrow" size={14} />
            </Link>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function RecentActivity({
  overview,
  overviewError,
  onRetry,
}: {
  overview?: DashboardOverview;
  overviewError: string;
  onRetry(): void;
}) {
  const [filter, setFilter] = useState<FilterValue>('all');

  if (overviewError && !overview) {
    return (
      <section className="ov-card" aria-labelledby="ov-recent-heading">
        <div className="ov-card-head">
          <h2 id="ov-recent-heading">最近工作续接</h2>
        </div>
        <ErrorNotice message={overviewError} retry={onRetry} />
      </section>
    );
  }

  if (!overview) {
    return (
      <section className="ov-card" aria-label="正在加载最近工作">
        <div className="ov-card-head">
          <h2>最近工作续接</h2>
        </div>
        <div className="ov-recent-skeleton">
          <div className="ov-skel ov-skel-row" />
          <div className="ov-skel ov-skel-row" />
          <div className="ov-skel ov-skel-row" />
        </div>
      </section>
    );
  }

  if (!overview.recentItems.length) {
    return <OnboardingChecklist overview={overview} />;
  }

  const visible = overview.recentItems
    .filter((item) => filter === 'all' || item.module === filter)
    .slice(0, 5);

  const emptyTargetHref =
    filter === 'visual'
      ? '/dashboard/visual-factory'
      : filter === 'ota'
        ? '/dashboard/ota'
        : '/dashboard/agent';

  return (
    <section className="ov-card" aria-labelledby="ov-recent-heading">
      <div className="ov-card-head ov-recent-head">
        <h2 id="ov-recent-heading">最近工作续接</h2>
        <div className="ov-filter-bar" role="group" aria-label="按模块筛选最近工作">
          {filters.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              className={`ov-filter-btn ${filter === item.id ? 'active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {visible.length ? (
        <div className="ov-work-list">
          {visible.map((item) => {
            const meta = recentStatusMeta(item);
            const scene = sceneLabel(item);
            return (
              <Link key={`${item.module}-${item.id}`} href={item.href} className="ov-work-row">
                <RecentThumb item={item} />
                <div className="ov-work-copy">
                  <div className="ov-work-meta">
                    <span className="ov-work-mod">
                      {moduleLabel(item.module)}
                      {scene ? ` · ${scene}` : ''}
                    </span>
                    <span className={`ov-pill ov-pill-${meta.tone}`}>{meta.label}</span>
                    <span className="ov-work-time">{formatRelativeTime(item.updatedAt)}</span>
                  </div>
                  <strong className="ov-work-title">{item.title}</strong>
                </div>
                <span className="ov-work-go">
                  继续 <Icon name="arrow" size={14} />
                </span>
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="ov-recent-empty">
          <p>该模块暂无最近记录。</p>
          <Link href={emptyTargetHref} className="text-link">
            前往发起首次创作 <Icon name="arrow" size={14} />
          </Link>
        </div>
      )}
    </section>
  );
}
