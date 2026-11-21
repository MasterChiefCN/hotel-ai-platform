import { useEffect, useState } from 'react';
import { Alert, Button, Space, Table, Tag } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import { agentStates } from '../../../../../packages/contracts/src/agent';
import { CopyableId } from '../../design-system/components/CopyableId';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';

interface AdminRunRow {
  id: string;
  userId: string;
  taskId: string;
  status: string;
  turnCount: number;
  toolCount: number;
  imageCount: number;
  errorCode: string | null;
  createdAt: string;
  deliveryCount: number;
  completedCount: number;
  skills: { name: string; version: number }[];
  charged: string;
}

export function AgentRunsTab() {
  const [page, setPage] = useState(1);
  const [runs, setRuns] = useState<AdminRunRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load(targetPage = page) {
    setLoading(true);
    setError('');
    try {
      setRuns(await api<AdminRunRow[]>(`/admin/agent/runs?page=${targetPage}`));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(page);
  }, [page]);

  return (
    <div className="panel-surface list-panel">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 18px',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <strong>执行批次日志（已脱敏）</strong>
        <Button
          icon={<Icon name="refresh" size={14} />}
          loading={loading}
          onClick={() => void load(page)}
        >
          刷新
        </Button>
      </div>

      {error && <Alert type="error" showIcon message={error} style={{ margin: 14 }} />}

      <Table<AdminRunRow>
        rowKey="id"
        loading={loading}
        dataSource={runs}
        pagination={false}
        locale={{ emptyText: '暂无智能助手执行批次' }}
        columns={[
          {
            title: '批次 / 任务 ID',
            key: 'id',
            render: (_, r) => <CopyableId value={r.id} />,
          },
          {
            title: '状态',
            dataIndex: 'status',
            key: 'status',
            width: 130,
            render: (s: string) => (
              <StatusBadge
                tone={
                  s === 'SUCCEEDED'
                    ? 'success'
                    : s === 'FAILED'
                      ? 'error'
                      : s === 'RECONCILIATION' || s === 'WAITING_APPROVAL'
                        ? 'warning'
                        : 'neutral'
                }
              >
                {agentStates[s] ?? s}
              </StatusBadge>
            ),
          },
          {
            title: '轮次 / 工具 / 出图',
            key: 'metrics',
            width: 150,
            render: (_, r) => `${r.turnCount} / ${r.toolCount} / ${r.imageCount}`,
          },
          {
            title: '加载技能',
            key: 'skills',
            render: (_, r) =>
              r.skills.length > 0 ? (
                <Space size={4} wrap>
                  {r.skills.map((s, i) => (
                    <Tag key={`${s.name}-${i}`}>
                      {s.name} V{s.version}
                    </Tag>
                  ))}
                </Space>
              ) : (
                '—'
              ),
          },
          { title: '实扣积分', dataIndex: 'charged', key: 'charged', width: 100 },
          {
            title: '错误码',
            dataIndex: 'errorCode',
            key: 'errorCode',
            render: (v: string | null) => v ?? '—',
          },
          {
            title: '创建时间',
            dataIndex: 'createdAt',
            key: 'createdAt',
            width: 170,
            render: (v: string) => formatBeijingTime(v),
          },
        ]}
      />

      <Space style={{ padding: '12px 18px' }}>
        <Button size="small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
          上一页
        </Button>
        <span className="settings-note">第 {page} 页</span>
        <Button size="small" disabled={runs.length < 20} onClick={() => setPage((p) => p + 1)}>
          下一页
        </Button>
      </Space>
    </div>
  );
}
