import { useEffect, useState } from 'react';
import { Alert, Button, Card, Spin } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  AdminOverview,
  AdminServiceState,
} from '../../../../../packages/contracts/src/admin-overview';
import type { AdminModuleKey } from '../../app/navigation';
import { parseAdminHash } from '../../app/router';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge, type StatusTone } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime, formatInteger, formatPriceYuan } from '../../shared/format';

const SERVICE_STATUS: Record<AdminServiceState, { label: string; tone: StatusTone }> = {
  READY: { label: '已就绪', tone: 'success' },
  PENDING_TEST: { label: '待测试', tone: 'warning' },
  INACTIVE: { label: '未启用', tone: 'neutral' },
};

const QUICK_LINKS: {
  label: string;
  icon: 'activity' | 'channels' | 'speaker' | 'template' | 'sparkle';
  module: AdminModuleKey;
  sub?: string;
}[] = [
  { label: '查看 AI 调用日志', icon: 'activity', module: 'call-logs' },
  { label: '配置模型渠道', icon: 'channels', module: 'channels' },
  { label: '发布系统公告', icon: 'speaker', module: 'announcements' },
  { label: '管理创作模板', icon: 'template', module: 'visual-factory' },
  { label: '管理助手技能', icon: 'sparkle', module: 'agent', sub: 'skills' },
];

export function OverviewPage({
  onNavigate,
}: {
  onNavigate: (module: AdminModuleKey, sub?: string) => void;
}) {
  const [data, setData] = useState<AdminOverview>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      setData(await api<AdminOverview>('/admin/overview'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function jump(route: string) {
    const parsed = parseAdminHash(route.startsWith('#') ? route : `#${route}`);
    onNavigate(parsed.module, parsed.sub);
  }

  const helpfulRate =
    data && data.feedback.total > 0
      ? Math.round((data.feedback.helpful / data.feedback.total) * 100)
      : 0;
  const maxReasonCount = Math.max(1, ...(data?.feedback.topReasons.map((r) => r.count) ?? [0]));
  const maxSkillCount = Math.max(1, ...(data?.feedback.topSkills.map((s) => s.count) ?? [0]));

  return (
    <PageShell
      title="运营总览"
      description="查看核心服务就绪度、平台关键指标、待处理运维事项与助手反馈趋势。"
      actions={
        <Button
          icon={<Icon name="refresh" size={15} />}
          loading={loading}
          onClick={() => void load()}
        >
          刷新概览
        </Button>
      }
    >
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            <Button size="small" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      )}

      {loading && !data ? (
        <div className="module-loading">
          <Spin />
          <span>正在加载运营总览…</span>
        </div>
      ) : data ? (
        <>
          <section aria-label="核心服务就绪度" className="overview-readiness-bar">
            {data.services.map((service) => {
              const status = SERVICE_STATUS[service.state];
              return (
                <button
                  key={service.key}
                  type="button"
                  className="overview-service-pill"
                  onClick={() => jump(service.route)}
                >
                  <div>
                    <strong>{service.label}</strong>
                    <small>{service.detail}</small>
                  </div>
                  <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                </button>
              );
            })}
          </section>

          <section aria-label="平台运行指标" className="overview-kpi-grid">
            <button type="button" className="overview-kpi-card" onClick={() => onNavigate('users')}>
              <div className="overview-kpi-label">
                <span>平台用户</span>
                <Icon name="users" size={15} />
              </div>
              <div className="overview-kpi-value">
                {formatInteger(String(data.metrics.totalUsers))}
              </div>
              <div className="overview-kpi-sub">
                已启用 {data.metrics.activeUsers} · 近 7 日新增 {data.metrics.recentUsers7d}
              </div>
            </button>

            <button
              type="button"
              className="overview-kpi-card"
              onClick={() => onNavigate('billing', 'orders')}
            >
              <div className="overview-kpi-label">
                <span>有效订阅与待收款</span>
                <Icon name="credits" size={15} />
              </div>
              <div className="overview-kpi-value">
                {formatInteger(String(data.metrics.activeSubscriptions))}
              </div>
              <div className="overview-kpi-sub">
                待确认线下单 {data.metrics.pendingOfflineOrders} 笔 ·{' '}
                {formatPriceYuan(data.metrics.pendingOfflineAmountMinor)}
              </div>
            </button>

            <button
              type="button"
              className="overview-kpi-card"
              onClick={() =>
                onNavigate(
                  'channels',
                  data.metrics.pendingReconciliations > 0 ? 'reconciliation' : undefined,
                )
              }
            >
              <div className="overview-kpi-label">
                <span>AI 能力与核对</span>
                <Icon name="channels" size={15} />
              </div>
              <div className="overview-kpi-value">
                {data.metrics.enabledChannels} 渠道 / {data.metrics.enabledSkills} 技能
              </div>
              <div className="overview-kpi-sub">
                已发布公告 {data.metrics.publishedAnnouncements} · 超时待核对{' '}
                {data.metrics.pendingReconciliations}
              </div>
            </button>

            <button
              type="button"
              className="overview-kpi-card"
              onClick={() => onNavigate('materials')}
            >
              <div className="overview-kpi-label">
                <span>满额受限用户</span>
                <Icon name="folder" size={15} />
              </div>
              <div className="overview-kpi-value">
                {formatInteger(String(data.metrics.fullStorageUsers))}
              </div>
              <div className="overview-kpi-sub">素材占用已达到个人容量上限</div>
            </button>
          </section>

          <section className="overview-bento" aria-label="运维重点与效果">
            <Card title={`优先待办（${data.todos.length}）`}>
              {data.todos.length === 0 ? (
                <p className="settings-note">
                  当前没有急需处理的核对异常、待确认线下订单或满额账号。
                </p>
              ) : (
                <div className="overview-todo-list">
                  {data.todos.map((todo) => (
                    <div key={todo.id} className="overview-todo-row">
                      <div>
                        <strong>
                          <StatusBadge tone={todo.severity === 'error' ? 'error' : 'warning'}>
                            {todo.severity === 'error' ? '异常' : '待处理'}
                          </StatusBadge>
                          <span>{todo.title}</span>
                        </strong>
                        <p>{todo.subtitle}</p>
                      </div>
                      <Button size="small" onClick={() => jump(todo.route)}>
                        {todo.actionLabel}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <div className="overview-quick-grid">
                {QUICK_LINKS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="overview-quick-btn"
                    onClick={() => onNavigate(item.module, item.sub)}
                  >
                    <span>{item.label}</span>
                    <Icon name={item.icon} size={15} />
                  </button>
                ))}
              </div>
            </Card>

            <Card
              title="智能助手效果反馈"
              extra={
                <Button type="link" size="small" onClick={() => onNavigate('agent', 'feedback')}>
                  查看明细
                </Button>
              }
            >
              {data.feedback.total === 0 ? (
                <p className="settings-note">
                  暂无用户评价反馈。用户使用智能助手并提交满意度评价后将在此聚合展示。
                </p>
              ) : (
                <div className="feedback-bars">
                  <div>
                    <div className="feedback-bar-head">
                      <span>
                        有帮助（{data.feedback.helpful} / {data.feedback.total}）
                      </span>
                      <strong>{helpfulRate}%</strong>
                    </div>
                    <div className="feedback-bar-track">
                      <div
                        className="feedback-bar-fill is-success"
                        style={{ width: `${helpfulRate}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="feedback-bar-head">
                      <span>
                        需要改进（{data.feedback.notHelpful} / {data.feedback.total}）
                      </span>
                      <strong>{100 - helpfulRate}%</strong>
                    </div>
                    <div className="feedback-bar-track">
                      <div
                        className="feedback-bar-fill is-warning"
                        style={{ width: `${100 - helpfulRate}%` }}
                      />
                    </div>
                  </div>

                  {data.feedback.topReasons.length > 0 && (
                    <div>
                      <p className="settings-note">主要反馈原因</p>
                      <div className="feedback-bars">
                        {data.feedback.topReasons.map((item) => (
                          <div key={item.reason}>
                            <div className="feedback-bar-head">
                              <span>{item.reason}</span>
                              <span>{item.count}</span>
                            </div>
                            <div className="feedback-bar-track">
                              <div
                                className="feedback-bar-fill is-warning"
                                style={{
                                  width: `${Math.max(8, Math.round((item.count / maxReasonCount) * 100))}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {data.feedback.topSkills.length > 0 && (
                    <div>
                      <p className="settings-note">高频启用技能</p>
                      <div className="feedback-bars">
                        {data.feedback.topSkills.map((skill) => (
                          <div key={skill.skillId}>
                            <div className="feedback-bar-head">
                              <span>{skill.name}</span>
                              <span>{skill.count}</span>
                            </div>
                            <div className="feedback-bar-track">
                              <div
                                className="feedback-bar-fill"
                                style={{
                                  width: `${Math.max(8, Math.round((skill.count / maxSkillCount) * 100))}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <p className="settings-note" style={{ marginTop: 14 }}>
                统计快照时间：{formatBeijingTime(data.generatedAt)}
              </p>
            </Card>
          </section>
        </>
      ) : null}
    </PageShell>
  );
}

export default OverviewPage;
