'use client';
import Link from 'next/link';
import { yuan } from '../../../../packages/contracts/src/billing';
import { date, ErrorNotice, FeatureCards, Icon, number, PageHeading, Skeleton } from '../ui';
import { useDashboard } from './shell';
import Usage from './usage';
import AnnouncementPreview from './announcement-preview';
export default function Dashboard() {
  const { user, summary, summaryError, refresh } = useDashboard();
  const subscription = summary?.subscription;
  const subscriptionHref = subscription ? '/dashboard/billing' : '/pricing';
  const subscriptionAction = subscription ? '管理订阅' : '查看套餐';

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
              <span>本期可用积分</span>
              <strong data-testid="available-credits">{number(summary.available)}</strong>
              <small>冻结中 {number(summary.held)}</small>
            </article>
            <article className="stat-card">
              <span>本期已用积分</span>
              <strong>{number(summary.periodUsed)}</strong>
              <small>本期已结算的实际消费</small>
            </article>
            <article className="stat-card current-plan-card" aria-labelledby="current-plan-label">
              <div className="current-plan-details">
                <span id="current-plan-label">当前套餐</span>
                <strong>{subscription?.planName ?? '尚未订阅'}</strong>
                <small>
                  {subscription
                    ? `¥${yuan(subscription.priceMinor).replace(/\.00$/, '')} / 30 天`
                    : '开通后获得 30 天积分额度'}
                </small>
              </div>
              <Link
                href={subscriptionHref}
                className={`current-plan-action ${subscription ? 'text-link' : 'button'}`}
              >
                {subscriptionAction} <Icon name="arrow" size={15} />
              </Link>
            </article>
          </div>
          <div className="overview-detail-grid">
            <div className="panel usage-panel">
              <h2>本期积分用量</h2>
              <Usage summary={summary} />
              <div className="usage-footnote">
                <small>
                  {summary.periodEndsAt
                    ? `本期积分于 ${date(summary.periodEndsAt)} 到期（北京时间）`
                    : '成功开通后积分有效 30 天'}
                </small>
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
              <AnnouncementPreview />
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
          {subscription
            ? `当前订阅有效至 ${date(subscription.paidThrough)}`
            : '从一个适合你的套餐，开始探索更多可能。'}
        </span>
        <Link href={subscriptionHref} className="text-link">
          {subscriptionAction} <Icon name="arrow" size={16} />
        </Link>
      </div>
    </section>
  );
}
