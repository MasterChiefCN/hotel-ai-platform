'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import type { DashboardOverview } from '../../../../packages/contracts/src/dashboard';
import { ErrorNotice, Icon, Skeleton } from '../ui';
import AnnouncementPreview from './announcement-preview';
import AssetStrip from './overview/asset-strip';
import CreditLedgerCard from './overview/credit-ledger-card';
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
              游客可自由浏览核心工作台、视图模板与最新公告；登录后启用个人酒店档案与 AI 创作。
            </p>
          </div>
          <div className="ov-header-actions">
            <button
              type="button"
              className="ov-refresh-btn"
              onClick={() => requireAuth({ actionLabel: '同步个人积分与资产概览' })}
            >
              <Icon name="shield" size={15} />
              <span>登录查看个人资产</span>
            </button>
            <Link href="/dashboard/agent" className="ov-primary-cta">
              <Icon name="bulb" size={15} />
              <span>体验智能助手</span>
            </Link>
          </div>
        </div>

        <div className="ov-asset-strip">
          <article className="ov-card ov-asset-card">
            <div className="ov-card-head">
              <h2>可用积分</h2>
              <span className="ov-section-note">未登录</span>
            </div>
            <strong className="ov-metric">—</strong>
            <p className="ov-muted">
              {registrationTrialEnabled
                ? '平台已开启新用户注册体验积分，注册后即可免费试用创作。'
                : '账号独立持有积分与订阅权益，支持透明按量扣费。'}
            </p>
          </article>
          <article className="ov-card ov-asset-card">
            <div className="ov-card-head">
              <h2>素材库与酒店档案</h2>
              <span className="ov-section-note">私有隔离</span>
            </div>
            <strong className="ov-metric">1 GiB 容量</strong>
            <p className="ov-muted">上传实拍与 AI 成图长期保存，各账号独立隔离不互通。</p>
          </article>
          <article className="ov-card ov-asset-card">
            <div className="ov-card-head">
              <h2>当前套餐</h2>
              <Link href="/dashboard/billing" className="text-link ov-head-link">
                查看套餐 <Icon name="arrow" size={14} />
              </Link>
            </div>
            <strong className="ov-metric">30 天滚动套餐</strong>
            <p className="ov-muted">按 720 小时精确计期，升级保留旧积分至原到期时间。</p>
          </article>
        </div>

        <div className="ov-workspace-grid">
          <div className="ov-col-stack">
            <WorkspaceTools />
            <section className="ov-card">
              <div className="ov-card-head">
                <h2>3 步快速开始</h2>
                <span className="ov-section-note">游客引导</span>
              </div>
              <ol className="ov-guest-steps">
                <li>先在「视图工厂」「OTA 运营」「智能助手」预览场景模板与示例交付。</li>
                <li>
                  点击页面右上或弹窗按钮注册账号
                  {registrationTrialEnabled ? '（自动领取体验积分）' : ''}。
                </li>
                <li>完善酒店基础档案与品牌偏好后，即可一键生成海报与运营方案。</li>
              </ol>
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
                  className="text-button"
                  onClick={() => requireAuth({ actionLabel: '查看个人积分流水明细' })}
                >
                  登录后查看 →
                </button>
              </div>
              <p className="ov-muted">
                登录后可在此实时查看每笔模型用量、图片张数扣费与签到赠送流水。
              </p>
            </section>
          </div>
        </div>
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
    </section>
  );
}
