import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Space, Table } from 'antd';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  SUBSCRIPTION_GIFT_STATUSES,
  subscriptionGiftStatusLabel,
  type AdminSubscriptionGiftView,
  type BillingPageResult,
  type SubscriptionGiftStatus,
} from '../../../../../packages/contracts/src/billing';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

type Filters = { username?: string; status?: SubscriptionGiftStatus; from?: string; to?: string };
const pageSize = 20;
const path = '/admin/billing/gifts';

export function SubscriptionGiftRecords() {
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<BillingPageResult<AdminSubscriptionGiftView>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [revoking, setRevoking] = useState<AdminSubscriptionGiftView>();
  const [reason, setReason] = useState('');
  const [revokeError, setRevokeError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    for (const [key, value] of Object.entries(filters)) {
      if (value?.trim()) query.set(key, value.trim());
    }
    api<BillingPageResult<AdminSubscriptionGiftView>>(`${path}?${query}`)
      .then((value) => {
        if (!active) return;
        const lastPage = Math.max(1, Math.ceil(value.total / pageSize));
        if (page > lastPage) setPage(lastPage);
        else setResult(value);
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, page, revision]);

  async function revoke() {
    if (!revoking || saving || reason.trim().length < 2) return;
    setSaving(true);
    setRevokeError('');
    try {
      await api(`${path}/${revoking.id}/revoke`, 'POST', { reason: reason.trim() });
      setRevoking(undefined);
      setRevision((value) => value + 1);
      toast.success('赠送已撤销');
    } catch (cause) {
      setRevokeError(messageOf(cause));
      if (cause instanceof ApiError && cause.status === 409) setRevision((value) => value + 1);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Space direction="vertical" size={14} className="module-stack">
      <div className="panel-surface">
        <Form<Filters>
          layout="vertical"
          onFinish={(values) => {
            setPage(1);
            setFilters(values);
          }}
        >
          <Space wrap align="end">
            <Form.Item label="用户名" name="username" htmlFor="gift-filter-username">
              <Input id="gift-filter-username" maxLength={32} placeholder="完整用户名" />
            </Form.Item>
            <Form.Item label="状态" name="status" htmlFor="gift-filter-status">
              <Select
                id="gift-filter-status"
                style={{ minWidth: 120 }}
                allowClear
                placeholder="全部状态"
                options={SUBSCRIPTION_GIFT_STATUSES.map((value) => ({
                  value,
                  label: subscriptionGiftStatusLabel[value],
                }))}
              />
            </Form.Item>
            <Form.Item label="赠送日期起（北京）" name="from" htmlFor="gift-filter-from">
              <Input id="gift-filter-from" type="date" />
            </Form.Item>
            <Form.Item label="赠送日期止（北京）" name="to" htmlFor="gift-filter-to">
              <Input id="gift-filter-to" type="date" />
            </Form.Item>
            <Form.Item>
              <Button htmlType="submit" type="primary" loading={loading}>
                查询
              </Button>
            </Form.Item>
          </Space>
        </Form>
      </div>
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            <Button size="small" onClick={() => setRevision((value) => value + 1)}>
              重试
            </Button>
          }
        />
      )}
      <Table<AdminSubscriptionGiftView>
        rowKey="id"
        loading={loading}
        scroll={{ x: 940 }}
        dataSource={result?.items}
        locale={{ emptyText: '暂无赠送记录' }}
        pagination={{
          current: page,
          pageSize,
          total: result?.total ?? 0,
          showSizeChanger: false,
          onChange: setPage,
          showTotal: (total) => `共 ${total} 条赠送记录`,
        }}
        columns={[
          { title: '接收账号', dataIndex: 'username', width: 124 },
          {
            title: '套餐与积分',
            width: 140,
            render: (_, gift) => (
              <div>
                <strong>{gift.planName}</strong>
                <div>{gift.periodCredits} 积分</div>
              </div>
            ),
          },
          {
            title: '周期（北京时间）',
            width: 190,
            render: (_, gift) => (
              <div>
                <div>{formatBeijingTime(gift.startsAt, false)}</div>
                <div>至 {formatBeijingTime(gift.terminatedAt ?? gift.endsAt, false)}</div>
              </div>
            ),
          },
          {
            title: '状态',
            width: 100,
            render: (_, gift) => (
              <StatusBadge
                tone={
                  gift.status === 'ACTIVE'
                    ? 'success'
                    : gift.status === 'SCHEDULED'
                      ? 'warning'
                      : 'neutral'
                }
              >
                {subscriptionGiftStatusLabel[gift.status]}
              </StatusBadge>
            ),
          },
          {
            title: '赠送信息',
            width: 252,
            render: (_, gift) => (
              <div style={{ overflowWrap: 'anywhere' }}>
                <div>
                  {gift.createdBy} · {formatBeijingTime(gift.createdAt, false)}
                </div>
                <div>{gift.reason}</div>
                {gift.revokedAt && (
                  <small>
                    {gift.revokedBy} 于 {formatBeijingTime(gift.revokedAt, false)} 撤销：
                    {gift.revokeReason}
                  </small>
                )}
              </div>
            ),
          },
          {
            title: '操作',
            width: 120,
            render: (_, gift) =>
              gift.status === 'SCHEDULED' ? (
                <Button
                  size="small"
                  onClick={() => {
                    setReason('');
                    setRevokeError('');
                    setRevoking(gift);
                  }}
                >
                  撤销赠送
                </Button>
              ) : (
                '—'
              ),
          },
        ]}
      />
      {revoking && (
        <Modal
          open
          title="撤销待生效赠送"
          okText="撤销赠送"
          cancelText="返回"
          onCancel={() => setRevoking(undefined)}
          onOk={() => void revoke()}
          confirmLoading={saving}
          closable={!saving}
          keyboard={!saving}
          maskClosable={!saving}
          cancelButtonProps={{ disabled: saving }}
          okButtonProps={{ danger: true, disabled: reason.trim().length < 2 }}
        >
          <p>
            撤销赠送给 <strong>{revoking.username}</strong> 的「{revoking.planName}
            」，释放下期名额并收回待生效积分。
          </p>
          {revokeError && <Alert type="error" showIcon message={revokeError} />}
          <Form layout="vertical" onFinish={() => void revoke()}>
            <Form.Item label="撤销原因（仅后台可见）" htmlFor="gift-revoke-reason" required>
              <Input.TextArea
                id="gift-revoke-reason"
                rows={3}
                maxLength={300}
                value={reason}
                disabled={saving}
                onChange={(event) => setReason(event.target.value)}
              />
            </Form.Item>
          </Form>
        </Modal>
      )}
    </Space>
  );
}
