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
  const { user, summary, summaryError, refresh, revision } = useDashboard();
  const [overview, setOverview] = useState<DashboardOverview>();
  const [overviewError, setOverviewError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const overviewSeq = useRef(0);

  const loadOverview = useCallback(async () => {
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
  }, []);

  useEffect(() => {
    void loadOverview();
    return () => {
      overviewSeq.current++;
    };
  }, [loadOverview, revision]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([refresh(), loadOverview()]);
    } finally {
      setRefreshing(false);
    }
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
          <h1>你好，{user.username}</h1>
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
