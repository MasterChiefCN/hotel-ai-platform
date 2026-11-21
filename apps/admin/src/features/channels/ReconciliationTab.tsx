import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Modal, Radio, Space, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  GenerationReconciliationItem,
  GenerationReconciliationPage,
} from '../../../../../packages/contracts/src/generation';
import { CopyableId } from '../../design-system/components/CopyableId';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

export function ReconciliationTab() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<GenerationReconciliationPage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selected, setSelected] = useState<GenerationReconciliationItem | null>(null);
  const [outcome, setOutcome] = useState<'succeeded' | 'failed'>('succeeded');
  const [actualCredits, setActualCredits] = useState('0.00');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  async function load(targetPage = page) {
    setLoading(true);
    setError('');
    try {
      setData(
        await api<GenerationReconciliationPage>(
          `/admin/generations/reconciliation?page=${targetPage}`,
        ),
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(page);
  }, [page]);

  function openReconcile(item: GenerationReconciliationItem) {
    setSelected(item);
    setOutcome('succeeded');
    setActualCredits(item.reserved);
    setReason('');
    setModalError('');
  }

  async function submitReconcile() {
    if (!selected) return;
    setBusy(true);
    setModalError('');
    try {
      await api(`/admin/generations/${selected.id}/reconcile`, 'POST', {
        outcome,
        actualCredits: outcome === 'failed' ? '0.00' : actualCredits.trim(),
        reason: reason.trim(),
      });
      toast.success(`已完成请求 ${selected.id.slice(0, 8)}… 的核对结算`);
      setSelected(null);
      await load(page);
    } catch (e) {
      setModalError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="超时核对" className="generation-reconciliation">
      <Card>
        <div className="generation-reconciliation-toolbar">
          <div>
            <h2>超时或状态未知（UNKNOWN）的生成请求</h2>
            <p className="settings-note">
              按账务规则不得自动重试上游；若确认为失败则退还预扣额度，若确认成功则按实扣上限结算。
            </p>
          </div>
          <Button
            icon={<Icon name="refresh" size={14} />}
            loading={loading}
            onClick={() => void load(page)}
          >
            刷新列表
          </Button>
        </div>

        {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 14 }} />}

        <Table<GenerationReconciliationItem>
          rowKey="id"
          loading={loading}
          dataSource={data?.items ?? []}
          pagination={{
            current: page,
            total: data?.total ?? 0,
            pageSize: 20,
            showTotal: (t) => `共 ${t} 条待核对记录`,
            onChange: setPage,
          }}
          locale={{ emptyText: '暂无待核对请求' }}
          columns={[
            {
              title: '请求 ID',
              key: 'id',
              render: (_, row) => (
                <div className="generation-reconciliation-request">
                  <CopyableId value={row.id} />
                  {row.upstreamRequestId && (
                    <div className="settings-note">上游 ID：{row.upstreamRequestId}</div>
                  )}
                </div>
              ),
            },
            { title: '用户', dataIndex: 'username', key: 'username' },
            { title: '模型', dataIndex: 'modelName', key: 'modelName' },
            {
              title: '计费 / 冻结',
              key: 'billing',
              render: (_, row) => (
                <Space size={6}>
                  <StatusBadge tone="warning">
                    {row.billingMode === 'POSTPAID' ? '后付费' : '预扣'}
                  </StatusBadge>
                  <span>{row.reserved} 积分</span>
                </Space>
              ),
            },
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
              render: (v: string) => formatBeijingTime(v),
            },
            {
              title: '操作',
              key: 'actions',
              width: 120,
              render: (_, row) => (
                <Button size="small" onClick={() => openReconcile(row)}>
                  人工核对
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="生成请求人工核对"
        open={Boolean(selected)}
        onCancel={() => {
          if (!busy) setSelected(null);
        }}
        onOk={() => void submitReconcile()}
        okText="提交核对结果"
        confirmLoading={busy}
        destroyOnHidden
      >
        {selected && (
          <Form layout="vertical" component="div">
            {modalError && (
              <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />
            )}
            <p className="dialog-description">
              用户 {selected.username} · 模型 {selected.modelName} · 预留冻结 {selected.reserved}{' '}
              积分
            </p>
            <Form.Item label="核对结论" required>
              <Radio.Group
                value={outcome}
                disabled={busy}
                onChange={(e) => {
                  const next = e.target.value as 'succeeded' | 'failed';
                  setOutcome(next);
                  if (next === 'failed') setActualCredits('0.00');
                }}
              >
                <Radio value="succeeded">确认上游已成功</Radio>
                <Radio value="failed">确认失败（退回预扣，免收积分）</Radio>
              </Radio.Group>
            </Form.Item>
            {outcome === 'succeeded' && (
              <Form.Item label="实际应收积分" required>
                <Input
                  aria-label="实际应收积分"
                  value={actualCredits}
                  disabled={busy}
                  onChange={(e) => setActualCredits(e.target.value)}
                />
              </Form.Item>
            )}
            <Form.Item label="核对备注（至少 5 个字）" required style={{ marginBottom: 0 }}>
              <Input.TextArea
                aria-label="核对备注"
                rows={3}
                maxLength={500}
                placeholder="请写明上游查询凭据或退费依据…"
                value={reason}
                disabled={busy}
                onChange={(e) => setReason(e.target.value)}
              />
            </Form.Item>
          </Form>
        )}
      </Modal>
    </section>
  );
}
