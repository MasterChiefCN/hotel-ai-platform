'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import type { DashboardOverview } from '../../../../packages/contracts/src/dashboard';
import { ErrorNotice, Icon, Skeleton } from '../ui';
import AnnouncementPreview from './announcement-preview';
import AssetStrip from './overview/asset-strip';
import CreditLedgerCard from './overview/credit-ledger-card';
import OverviewHelp from './overview/overview-help';
import RecentActivity from './overview/recent-activity';
import StatusBanner from './overview/status-banner';
import WorkspaceTools from './overview/workspace-tools';
import { useDashboard } from './shell';
import './overview/styles.css';

export default function Dashboard() {
  const {
    user,
    isGuest,
    registrationTrialEnabled,
    summary,
    summaryError,
    refresh,
    revision,
    requireAuth,
  } = useDashboard();
  const [overview, setOverview] = useState<DashboardOverview>();
  const [overviewError, setOverviewError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const overviewSeq = useRef(0);

  const loadOverview = useCallback(async () => {
    if (isGuest) return;
    const seq = ++overviewSeq.current;
    try {
      const next = await api<DashboardOverview>('/dashboard/overview');
      if (seq !== overviewSeq.current) return;
      setOverview(next);
      setOverviewError('');
    } catch (cause) {
      if (seq === overviewSeq.current) {
        setOverviewError(messageOf(cause));
      }
    }
  }, [isGuest]);

  useEffect(() => {
    if (isGuest) return;
    void loadOverview();
    return () => {
      overviewSeq.current++;
    };
  }, [isGuest, loadOverview, revision]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([refresh(), loadOverview()]);
    } finally {
      setRefreshing(false);
    }
  }

  if (isGuest) {
    return (
      <section className="ov-page">
        <div className="ov-header">
          <div className="ov-header-copy">
            <h1>你好，欢迎体验智宿AI</h1>
            <p className="ov-subtitle">
              浏览核心工作台、视图模板与最新公告，随时开启酒店 AI 创作。
            </p>
          </div>
          <div className="ov-header-actions">
            <Link href="/dashboard/agent" className="ov-primary-cta">
              <Icon name="plus" size={15} />
              <span>新建助手对话</span>
            </Link>
          </div>
        </div>

        <div className="ov-asset-strip">
          <div className="ov-asset-pair">
            <article className="ov-card ov-credits-card">
              <div>
                <div className="ov-card-head ov-credits-head">
                  <span className="ov-eyebrow">可用积分</span>
                  <span className="ov-pill ov-pill-neutral">未登录</span>
                </div>
                <div className="ov-credits-main">
                  <strong className="ov-credits-value ov-num">—</strong>
                </div>
                <div className="ov-track" aria-hidden="true">
                  <div className="ov-bar-used" style={{ width: '0%' }} />
                </div>
              </div>
              <div className="ov-credits-foot">
                <span>
                  {registrationTrialEnabled
                    ? '新用户注册即送体验积分'
                    : '账号独立持有积分与订阅权益'}
                </span>
                <div className="ov-credits-foot-right">
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => requireAuth({ actionLabel: '查看可用积分余额' })}
                  >
                    登录查看 <Icon name="arrow" size={14} />
                  </button>
                </div>
              </div>
            </article>

            <article className="ov-card ov-assets-card">
              <div>
                <div className="ov-assets-row-top">
                  <span className="ov-eyebrow">素材库空间</span>
                  <Link href="/dashboard/materials" className="text-link ov-assets-count">
                    查看 <Icon name="arrow" size={14} />
                  </Link>
                </div>
                <div className="ov-assets-size ov-num">
                  <strong>0 B</strong>
                  <span>/ 1 GiB（默认容量）</span>
                </div>
                <div className="ov-track ov-track-thin" aria-hidden="true">
                  <div className="ov-bar-mat" style={{ width: '0%' }} />
                </div>
              </div>
              <div className="ov-hotel-row">
                <div className="ov-hotel-meta">
                  <span className="ov-eyebrow">酒店档案状态</span>
                  <strong>尚未填写酒店档案</strong>
                </div>
                <button
                  type="button"
                  className="ov-pill ov-pill-neutral"
                  onClick={() =>
                    requireAuth({
                      actionLabel: '配置专属酒店档案与创作偏好',
                      returnTo: '/dashboard/agent?profile=1',
                    })
                  }
                >
                  去完善
                </button>
              </div>
            </article>
          </div>

          <article className="ov-card ov-plan-card" aria-labelledby="guest-current-plan-label">
            <div className="ov-plan-details">
              <div className="ov-plan-label-row">
                <span id="guest-current-plan-label">当前套餐</span>
                <span className="ov-pill ov-pill-neutral">未开通</span>
              </div>
              <strong>尚未订阅</strong>
              <small>30 天滚动计期，升级保留旧积分</small>
            </div>
            <Link href="/dashboard/billing" className="ov-plan-action text-link">
              查看套餐 <Icon name="arrow" size={15} />
            </Link>
          </article>
        </div>

        <div className="ov-workspace-grid">
          <div className="ov-col-stack">
            <WorkspaceTools />
            <section className="ov-card" aria-labelledby="ov-guest-onboarding-heading">
              <div className="ov-card-head">
                <h2 id="ov-guest-onboarding-heading">快速上手指南</h2>
                <span className="ov-section-note">3 步开始体验</span>
              </div>
              <div className="ov-step-list">
                <div className="ov-step-row">
                  <div className="ov-step-main">
                    <span className="ov-step-badge" aria-hidden="true">
                      1
                    </span>
                    <div className="ov-step-copy">
                      <strong>浏览示范对话与场景模板</strong>
                      <p>在智能助手、视图工厂与 OTA 运营查看完整方案与前后对比效果。</p>
                    </div>
                  </div>
                  <Link href="/dashboard/agent" className="text-link ov-step-cta">
                    去智能助手 <Icon name="arrow" size={14} />
                  </Link>
                </div>
                <div className="ov-step-row">
                  <div className="ov-step-main">
                    <span className="ov-step-badge" aria-hidden="true">
                      2
                    </span>
                    <div className="ov-step-copy">
                      <strong>注册或登录工作台账号</strong>
                      <p>
                        {registrationTrialEnabled
                          ? '完成注册即可领取体验积分，随时开启真实生成。'
                          : '登录后自动启用独立素材库、生成记录与订阅账本。'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="text-link ov-step-cta"
                    onClick={() => requireAuth({ actionLabel: '注册或登录工作台账号' })}
                  >
                    立即登录 <Icon name="arrow" size={14} />
                  </button>
                </div>
                <div className="ov-step-row">
                  <div className="ov-step-main">
                    <span className="ov-step-badge" aria-hidden="true">
                      3
                    </span>
                    <div className="ov-step-copy">
                      <strong>完善酒店档案并生成作品</strong>
                      <p>配置酒店名称、卖点与品牌 Logo 后，一键产出海报与运营文案。</p>
                    </div>
                  </div>
                  <Link href="/dashboard/visual-factory" className="text-link ov-step-cta">
                    视图工厂 <Icon name="arrow" size={14} />
                  </Link>
                </div>
              </div>
            </section>
          </div>
          <div className="ov-col-stack">
            <section className="ov-card announcement">
              <div className="ov-card-head">
                <h2>
                  <Icon name="speaker" size={19} />
                  系统公告
                </h2>
                <Link href="/dashboard/announcements" className="text-link ov-head-link">
                  全部公告 <Icon name="arrow" size={14} />
                </Link>
              </div>
              <AnnouncementPreview showMoreLink={false} />
            </section>
            <section className="ov-card">
              <div className="ov-card-head">
                <h2>近期积分变动</h2>
                <button
                  type="button"
                  className="text-link ov-head-link"
                  onClick={() => requireAuth({ actionLabel: '查看个人积分流水明细' })}
                >
                  登录后查看 <Icon name="arrow" size={14} />
                </button>
              </div>
              <p className="ov-muted">登录后可在此查看模型用量、图片生成扣费与每日签到赠送流水。</p>
            </section>
          </div>
        </div>
        <OverviewHelp isGuest />
      </section>
    );
  }

  const profile = overview?.hotelProfile;
  const hotelTags = profile?.types.join(' · ');
  const subtitle =
    profile?.readiness === 'READY'
      ? `当前酒店：${profile.name}${hotelTags ? `（${hotelTags}）` : ''}`
      : '在这里管理你的订阅积分、酒店工作台与最近任务。';

  return (
    <section className="ov-page">
      <div className="ov-header">
        <div className="ov-header-copy">
          <h1>你好，{user?.username}</h1>
          <p className="ov-subtitle">{subtitle}</p>
        </div>
        <div className="ov-header-actions">
          <button
            type="button"
            className="ov-refresh-btn"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <Icon name="refresh" size={15} />
            <span>{refreshing ? '刷新中…' : '刷新'}</span>
          </button>
          <Link href="/dashboard/agent" className="ov-primary-cta">
            <Icon name="plus" size={15} />
            <span>新建助手对话</span>
          </Link>
        </div>
      </div>

      {summaryError && <ErrorNotice message={summaryError} retry={() => void refresh()} />}
      {!summary && !summaryError && <Skeleton label="正在加载用量概览" />}

      {summary && (
        <>
          <StatusBanner summary={summary} overview={overview} />
          <AssetStrip
            summary={summary}
            overview={overview}
            overviewError={overviewError}
            onRetryOverview={() => void loadOverview()}
          />
          <div className="ov-workspace-grid">
            <div className="ov-col-stack">
              <WorkspaceTools overview={overview} />
              <RecentActivity
                overview={overview}
                overviewError={overviewError}
                onRetry={() => void loadOverview()}
              />
            </div>
            <div className="ov-col-stack">
              <section className="ov-card announcement">
                <div className="ov-card-head">
                  <h2>
                    <Icon name="speaker" size={19} />
                    系统公告
                  </h2>
                  <Link href="/dashboard/announcements" className="text-link ov-head-link">
                    全部公告 <Icon name="arrow" size={14} />
                  </Link>
                </div>
                <AnnouncementPreview showMoreLink={false} />
              </section>
              <CreditLedgerCard
                overview={overview}
                overviewError={overviewError}
                onRetry={() => void loadOverview()}
              />
            </div>
          </div>
        </>
      )}
      <OverviewHelp isGuest={false} />
    </section>
  );
}
