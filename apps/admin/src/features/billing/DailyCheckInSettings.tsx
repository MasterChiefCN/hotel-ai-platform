import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Spin,
  Switch,
  Table,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  MAX_DAILY_CHECK_IN_HOURS,
  type AdminDailyCheckInRecord,
  type BillingPageResult,
  type DailyCheckInExpiration,
  type DailyCheckInRewardPolicy,
  type DailyCheckInSettingsView,
} from '../../../../../packages/contracts/src/billing';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

const settingsPath = '/admin/billing/check-in/settings';
const pageSize = 20;
type RecordFilters = { username?: string; businessDate?: string };
type RewardTier = { id: number; amount: string };
type SettingsDraft = Omit<DailyCheckInSettingsView, 'rewardPolicy'> & {
  rewardMode: DailyCheckInRewardPolicy['mode'];
  tiers: RewardTier[];
};

function settingsDraft({ rewardPolicy, ...settings }: DailyCheckInSettingsView): SettingsDraft {
  return {
    ...settings,
    rewardMode: rewardPolicy.mode,
    tiers: rewardPolicy.streakAmounts.map((amount, index) => ({ id: index + 1, amount })),
  };
}

export function DailyCheckInSettings() {
  const [settings, setSettings] = useState<SettingsDraft>();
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
        if (active) setSettings(settingsDraft(value));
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
      const saved = await api<DailyCheckInSettingsView>(settingsPath, 'PATCH', {
        enabled: settings.enabled,
        ...(settings.rewardMode === 'FIXED'
          ? { rewardAmount: settings.rewardAmount, rewardPolicy: { mode: 'FIXED' } }
          : {
              rewardPolicy: {
                mode: 'STREAK',
                streakAmounts: settings.tiers.map(({ amount }) => amount),
              },
            }),
        expiration: settings.expiration,
        expectedRevision: settings.revision,
      });
      setSettings(settingsDraft(saved));
      toast.success('签到设置已保存');
    } catch (cause) {
      setSettingsError(messageOf(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Space direction="vertical" size={16} className="module-stack">
      <Card
        className="panel-surface"
        title="每日签到"
        extra={
          settings && (
            <Space size={8}>
              <span>开启每日签到</span>
              <Switch
                aria-label="开启每日签到"
                checked={settings.enabled}
                disabled={saving}
                onChange={(enabled) => setSettings({ ...settings, enabled })}
              />
            </Space>
          )
        }
      >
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
          <Form
            className="check-in-settings-form"
            layout="horizontal"
            labelAlign="left"
            labelCol={{ flex: '0 0 116px' }}
            colon={false}
            onFinish={() => void save()}
          >
            <p className="settings-note">有效订阅用户每天可领一次，北京时间 00:00 刷新。</p>
            <Form.Item label="签到奖励模式" htmlFor="daily-check-in-reward-mode">
              <Select<DailyCheckInRewardPolicy['mode']>
                id="daily-check-in-reward-mode"
                className="check-in-setting-select"
                value={settings.rewardMode}
                disabled={saving}
                options={[
                  { value: 'FIXED', label: '固定奖励' },
                  { value: 'STREAK', label: '连续签到奖励' },
                ]}
                onChange={(rewardMode) =>
                  setSettings({
                    ...settings,
                    rewardMode,
                    tiers:
                      rewardMode === 'STREAK' && settings.tiers.length === 0
                        ? [{ id: 1, amount: settings.rewardAmount }]
                        : settings.tiers,
                  })
                }
              />
            </Form.Item>
            {settings.rewardMode === 'FIXED' ? (
              <Form.Item label="每日奖励积分" htmlFor="daily-check-in-amount" required>
                <Input
                  id="daily-check-in-amount"
                  className="check-in-setting-amount"
                  inputMode="decimal"
                  value={settings.rewardAmount}
                  disabled={saving}
                  onChange={(event) =>
                    setSettings({ ...settings, rewardAmount: event.target.value })
                  }
                />
              </Form.Item>
            ) : (
              <div className="check-in-tiers">
                <div className="check-in-tier-grid">
                  {settings.tiers.map((tier, index) => (
                    <div className="check-in-tier" key={tier.id}>
                      <label htmlFor={'daily-check-in-tier-' + tier.id}>
                        第 {index + 1} 天积分
                      </label>
                      <Space.Compact>
                        <Input
                          id={'daily-check-in-tier-' + tier.id}
                          inputMode="decimal"
                          aria-required="true"
                          value={tier.amount}
                          disabled={saving}
                          onChange={(event) =>
                            setSettings({
                              ...settings,
                              tiers: settings.tiers.map((row) =>
                                row.id === tier.id ? { ...row, amount: event.target.value } : row,
                              ),
                            })
                          }
                        />
                        <Button
                          htmlType="button"
                          aria-label={'删除第 ' + (index + 1) + ' 档'}
                          disabled={saving || settings.tiers.length === 1}
                          onClick={() =>
                            setSettings({
                              ...settings,
                              tiers: settings.tiers.filter((row) => row.id !== tier.id),
                            })
                          }
                        >
                          删除
                        </Button>
                      </Space.Compact>
                    </div>
                  ))}
                </div>
                <Space wrap size={[12, 8]}>
                  <Button
                    htmlType="button"
                    disabled={saving}
                    onClick={() => {
                      const last = settings.tiers.at(-1);
                      setSettings({
                        ...settings,
                        tiers: [
                          ...settings.tiers,
                          {
                            id: (last?.id ?? 0) + 1,
                            amount: last?.amount ?? settings.rewardAmount,
                          },
                        ],
                      });
                    }}
                  >
                    添加一档
                  </Button>
                  <span className="settings-note">最后一档每天沿用。漏签一天从第 1 档开始。</span>
                </Space>
              </div>
            )}
            <Form.Item label="签到积分有效期" htmlFor="daily-check-in-expiration">
              <div className="check-in-setting-control">
                <Select<DailyCheckInExpiration['mode']>
                  id="daily-check-in-expiration"
                  className="check-in-setting-select"
                  aria-describedby="daily-check-in-expiration-note"
                  value={settings.expiration.mode}
                  disabled={saving}
                  options={[
                    { value: 'DURATION', label: '领取后按时长到期' },
                    { value: 'BUSINESS_DAY_END', label: '签到当天有效（北京时间）' },
                    { value: 'SUBSCRIPTION_END', label: '随领取时的套餐到期' },
                    { value: 'PERMANENT', label: '永久有效' },
                  ]}
                  onChange={(mode) =>
                    setSettings({
                      ...settings,
                      expiration: mode === 'DURATION' ? { mode, hours: 24 } : { mode },
                    })
                  }
                />
                <span id="daily-check-in-expiration-note" className="settings-note">
                  保存后适用于新领取的积分。
                </span>
              </div>
            </Form.Item>
            {settings.expiration.mode === 'DURATION' && (
              <Form.Item label="有效小时数" htmlFor="daily-check-in-hours" required>
                <div className="check-in-setting-control">
                  <InputNumber
                    id="daily-check-in-hours"
                    aria-describedby="daily-check-in-hours-note"
                    value={settings.expiration.hours || null}
                    min={1}
                    max={MAX_DAILY_CHECK_IN_HOURS}
                    precision={0}
                    disabled={saving}
                    onChange={(hours) =>
                      setSettings({
                        ...settings,
                        expiration: { mode: 'DURATION', hours: hours ?? 0 },
                      })
                    }
                  />
                  <span id="daily-check-in-hours-note" className="settings-note">
                    从领取时起计时，每天按 24 小时计算。
                  </span>
                </div>
              </Form.Item>
            )}
            <Button
              type="primary"
              htmlType="submit"
              loading={saving}
              disabled={settings.expiration.mode === 'DURATION' && settings.expiration.hours < 1}
            >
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
              render: (value: string | null) => (value ? formatBeijingTime(value) : '永久有效'),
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
