'use client';
import Link from 'next/link';
import { yuan } from '../../../../packages/contracts/src/billing';
import { date, ErrorNotice, FeatureCards, Icon, number, PageHeading, Skeleton } from '../ui';
import { useDashboard } from './shell';
import Usage from './usage';
export default function Dashboard() {
  const { user, summary, summaryError, refresh } = useDashboard();
  return (
    <section className="overview-page">
      <PageHeading title={`你好，${user.username}`} description="在这里查看你的订阅与积分用量。">
        <span className="month-label">
          本月 ·{' '}
          {new Date().toLocaleDateString('zh-CN', {
            timeZone: 'Asia/Shanghai',
            year: 'numeric',
            month: 'long',
          })}
        </span>
      </PageHeading>
      {summaryError && <ErrorNotice message={summaryError} retry={() => void refresh()} />}
      {!summary && !summaryError && <Skeleton label="正在加载用量概览" />}
      {summary && (
        <>
          <div className="stats-grid">
            <article className="stat-card">
              <span>本月可用积分</span>
              <strong data-testid="available-credits">{number(summary.available)}</strong>
              <small>冻结中 {number(summary.held)}</small>
            </article>
            <article className="stat-card">
              <span>本月已用积分</span>
              <strong>{number(summary.monthUsed)}</strong>
              <small>本月已结算的实际消费</small>
            </article>
            <article className="stat-card">
              <span>当前套餐</span>
              <strong className="plan-stat">{summary.subscription?.planName ?? '尚未订阅'}</strong>
              <small>
                {summary.subscription
                  ? `¥${yuan(summary.subscription.priceMinor).replace(/\.00$/, '')} / 月`
                  : '选择适合你的月度套餐'}
              </small>
            </article>
          </div>
          <div className="overview-detail-grid">
            <div className="panel usage-panel">
              <h2>本月积分用量</h2>
              <Usage summary={summary} />
              <div className="usage-footnote">
                <small>本期积分于 {date(summary.nextResetAt)} 到期（北京时间）</small>
                <Link href="/dashboard/billing" className="text-link">
                  查看积分明细 <Icon name="arrow" size={16} />
                </Link>
              </div>
            </div>
            <section className="panel announcement">
              <h2>
                <Icon name="speaker" size={21} />
                系统公告
              </h2>
              <div className="empty-state">
                <Icon name="document" size={32} />
                <h3>暂无公告</h3>
                <p>平台通知将在这里显示。</p>
              </div>
            </section>
          </div>
        </>
      )}
      <section className="dashboard-features">
        <h2>平台功能</h2>
        <FeatureCards dashboard />
      </section>
      <div className="subscription-strip">
        <Icon name="card" />
        <span>
          {summary?.subscription
            ? `当前订阅有效至 ${date(summary.subscription.paidThrough)}`
            : '从一个适合你的套餐，开始探索更多可能。'}
        </span>
        <Link
          href={summary?.subscription ? '/dashboard/billing' : '/pricing'}
          className="text-link"
        >
          {summary?.subscription ? '管理订阅' : '查看套餐'} <Icon name="arrow" size={16} />
        </Link>
      </div>
    </section>
  );
}
