import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Space, Spin, Switch, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  AdminDailyCheckInRecord,
  BillingPageResult,
  DailyCheckInSettingsView,
} from '../../../../../packages/contracts/src/billing';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

const settingsPath = '/admin/billing/check-in/settings';
const pageSize = 20;
type RecordFilters = { username?: string; businessDate?: string };

export function DailyCheckInSettings() {
  const [settings, setSettings] = useState<DailyCheckInSettingsView>();
  const [settingsError, setSettingsError] = useState('');
  const [settingsReload, setSettingsReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [filters, setFilters] = useState<RecordFilters>({});
  const [page, setPage] = useState(1);
  const [records, setRecords] = useState<BillingPageResult<AdminDailyCheckInRecord>>();
  const [recordsError, setRecordsError] = useState('');
  const [recordsLoading, setRecordsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api<DailyCheckInSettingsView>(settingsPath)
      .then((value) => {
        if (active) setSettings(value);
      })
      .catch((cause) => {
        if (active) setSettingsError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [settingsReload]);

  useEffect(() => {
    let active = true;
    setRecordsLoading(true);
    setRecordsError('');
    const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (filters.username?.trim()) query.set('username', filters.username.trim());
    if (filters.businessDate) query.set('businessDate', filters.businessDate);
    api<BillingPageResult<AdminDailyCheckInRecord>>(`/admin/billing/check-in/records?${query}`)
      .then((value) => {
        if (active) setRecords(value);
      })
      .catch((cause) => {
        if (active) setRecordsError(messageOf(cause));
      })
      .finally(() => {
        if (active) setRecordsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, filters]);

  async function save() {
    if (!settings) return;
    setSaving(true);
    setSettingsError('');
    try {
      setSettings(
        await api<DailyCheckInSettingsView>(settingsPath, 'PATCH', {
          enabled: settings.enabled,
          rewardAmount: settings.rewardAmount,
          expectedRevision: settings.revision,
        }),
      );
      toast.success('签到设置已保存');
    } catch (cause) {
      setSettingsError(messageOf(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Space direction="vertical" size={16} className="module-stack">
      <Card className="panel-surface" title="每日签到">
        {settingsError && (
          <Alert
            type="error"
            showIcon
            message={settingsError}
            action={
              <Button
                size="small"
                disabled={saving}
                onClick={() => {
                  setSettings(undefined);
                  setSettingsError('');
                  setSettingsReload((value) => value + 1);
                }}
              >
                重新加载
              </Button>
            }
          />
        )}
        {settings ? (
          <Form layout="vertical" onFinish={() => void save()}>
            <p className="settings-note">有效订阅用户每天可领一次，北京时间 00:00 刷新。</p>
            <Form.Item label="开启每日签到" htmlFor="daily-check-in-enabled">
              <Switch
                id="daily-check-in-enabled"
                checked={settings.enabled}
                disabled={saving}
                onChange={(enabled) => setSettings({ ...settings, enabled })}
              />
            </Form.Item>
            <Form.Item label="每日奖励积分" htmlFor="daily-check-in-amount" required>
              <Input
                id="daily-check-in-amount"
                inputMode="decimal"
                value={settings.rewardAmount}
                disabled={saving}
                onChange={(event) => setSettings({ ...settings, rewardAmount: event.target.value })}
              />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>
              保存签到设置
            </Button>
          </Form>
        ) : (
          !settingsError && <Spin />
        )}
      </Card>
      <Card className="panel-surface list-panel" title="签到发放记录">
        <Form<RecordFilters>
          onFinish={(value) => {
            setPage(1);
            setFilters(value);
          }}
        >
          <Space wrap>
            <Form.Item name="username" label="用户名">
              <Input allowClear maxLength={32} placeholder="输入完整用户名" />
            </Form.Item>
            <Form.Item name="businessDate" label="签到日期">
              <Input type="date" />
            </Form.Item>
            <Form.Item>
              <Button htmlType="submit">查询记录</Button>
            </Form.Item>
          </Space>
        </Form>
        {recordsError && <Alert type="error" showIcon message={recordsError} />}
        <Table<AdminDailyCheckInRecord>
          rowKey="grantId"
          dataSource={recordsError ? [] : (records?.items ?? [])}
          loading={recordsLoading}
          scroll={{ x: 720 }}
          pagination={{
            current: page,
            pageSize,
            total: records?.total ?? 0,
            onChange: setPage,
            showSizeChanger: false,
          }}
          locale={{ emptyText: '暂无签到记录' }}
          columns={[
            { title: '用户', dataIndex: 'username' },
            { title: '套餐', dataIndex: 'planName' },
            { title: '发放积分', dataIndex: 'amount' },
            {
              title: '签到时间',
              dataIndex: 'claimedAt',
              render: (value: string) => formatBeijingTime(value),
            },
            {
              title: '到期时间',
              dataIndex: 'expiresAt',
              render: (value: string) => formatBeijingTime(value),
            },
            {
              title: '发放状态',
              dataIndex: 'revokedAt',
              render: (value: string | null) =>
                value ? (
                  <StatusBadge tone="warning">已撤回</StatusBadge>
                ) : (
                  <StatusBadge tone="success">已发放</StatusBadge>
                ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
