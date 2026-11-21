import { useEffect, useState } from 'react';
import { Alert, Button, Card, Space, Spin } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import { Icon } from '../../design-system/icons';

interface FeedbackStatsResponse {
  total: number;
  ratings: Record<string, number>;
  reasons: Record<string, number>;
  skills: { skillId: string; name: string; count: number }[];
}

const REASON_LABELS: Record<string, string> = {
  FACTUAL_ERROR: '事实不准确或编造信息',
  STYLE_MISMATCH: '表达风格不符合酒店预期',
  INCOMPLETE: '交付内容不完整',
  WRONG_SKILL: '自动选用了不匹配的技能',
  OTHER: '其他改进建议',
};

export function AgentFeedbackTab() {
  const [stats, setStats] = useState<FeedbackStatsResponse>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      setStats(await api<FeedbackStatsResponse>('/admin/agent/feedback'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  if (loading && !stats) {
    return (
      <div className="module-loading">
        <Spin />
        <span>正在加载助手效果反馈…</span>
      </div>
    );
  }

  const total = stats?.total ?? 0;
  const helpful = stats?.ratings.helpful ?? 0;
  const notHelpful = stats?.ratings.not_helpful ?? 0;
  const helpfulPct = total > 0 ? Math.round((helpful / total) * 100) : 0;
  const notHelpfulPct = total > 0 ? 100 - helpfulPct : 0;

  const reasonEntries = Object.entries(stats?.reasons ?? {}).sort((a, b) => b[1] - a[1]);
  const maxReason = Math.max(1, ...reasonEntries.map(([, count]) => count));
  const maxSkill = Math.max(1, ...(stats?.skills.map((s) => s.count) ?? [0]));

  return (
    <Space direction="vertical" size={16} className="module-stack">
      {error && <Alert type="error" showIcon message={error} />}

      <Card
        title="助手效果反馈"
        extra={
          <Button
            size="small"
            icon={<Icon name="refresh" size={14} />}
            loading={loading}
            onClick={() => void load()}
          >
            刷新统计
          </Button>
        }
      >
        {total === 0 ? (
          <p className="settings-note">尚无用户提交任务评价反馈。</p>
        ) : (
          <div className="feedback-bars">
            <div>
              <div className="feedback-bar-head">
                <span>
                  有帮助（{helpful} / {total}）
                </span>
                <strong>{helpfulPct}%</strong>
              </div>
              <div className="feedback-bar-track">
                <div className="feedback-bar-fill is-success" style={{ width: `${helpfulPct}%` }} />
              </div>
            </div>
            <div>
              <div className="feedback-bar-head">
                <span>
                  暂无帮助（{notHelpful} / {total}）
                </span>
                <strong>{notHelpfulPct}%</strong>
              </div>
              <div className="feedback-bar-track">
                <div
                  className="feedback-bar-fill is-warning"
                  style={{ width: `${notHelpfulPct}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </Card>

      <div className="settings-grid">
        <Card title="负向反馈主要原因">
          {reasonEntries.length === 0 ? (
            <p className="settings-note">暂无改进原因统计。</p>
          ) : (
            <div className="feedback-bars">
              {reasonEntries.map(([reason, count]) => (
                <div key={reason}>
                  <div className="feedback-bar-head">
                    <span>{REASON_LABELS[reason] ?? reason}</span>
                    <span>{count}</span>
                  </div>
                  <div className="feedback-bar-track">
                    <div
                      className="feedback-bar-fill is-warning"
                      style={{ width: `${Math.max(8, Math.round((count / maxReason) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="反馈关联高频技能（Top 20）">
          {!stats?.skills.length ? (
            <p className="settings-note">暂无技能关联统计。</p>
          ) : (
            <div className="feedback-bars">
              {stats.skills.map((skill) => (
                <div key={skill.skillId}>
                  <div className="feedback-bar-head">
                    <span>{skill.name || skill.skillId}</span>
                    <span>{skill.count}</span>
                  </div>
                  <div className="feedback-bar-track">
                    <div
                      className="feedback-bar-fill"
                      style={{
                        width: `${Math.max(8, Math.round((skill.count / maxSkill) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </Space>
  );
}
