import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Space, Spin, Table, Tabs } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  ledgerEntryLabel,
  type BillingPageResult,
  type BillingSummary,
  type LedgerView,
} from '../../../../../packages/contracts/src/billing';
import type { UserView } from '../../../../../packages/contracts/src/identity';
import {
  materialQuotaSourceLabels,
  storageSize,
  type MaterialUsagePage,
} from '../../../../../packages/contracts/src/materials';
import { CopyableId } from '../../design-system/components/CopyableId';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { formatBeijingTime, formatPriceYuan, formatUserContacts } from '../../shared/format';
import { toast } from '../../shared/toast';
import { SubscriptionGiftForm } from '../billing/SubscriptionGiftForm';

type MaterialUsageRow = MaterialUsagePage['items'][number];

export function User360Drawer({
  user,
  currentUserId,
  onClose,
  onUserUpdated,
}: {
  user: UserView | null;
  currentUserId: string;
  onClose(): void;
  onUserUpdated(next: UserView): void;
}) {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [ledger, setLedger] = useState<BillingPageResult<LedgerView> | null>(null);
  const [material, setMaterial] = useState<MaterialUsageRow | null>(null);
  const [quotaGb, setQuotaGb] = useState('');
  const [giftOpen, setGiftOpen] = useState(false);

  async function loadDetails(target: UserView) {
    setLoading(true);
    setError('');
    try {
      const [sumRes, ledgerRes, matRes] = await Promise.all([
        api<BillingSummary>(`/admin/billing/users/${target.id}/summary`),
        api<BillingPageResult<LedgerView>>(
          `/admin/billing/users/${target.id}/ledger?page=1&pageSize=10`,
        ),
        api<MaterialUsagePage>(
          `/admin/materials/usage?page=1&search=${encodeURIComponent(target.username)}`,
        ),
      ]);
      setSummary(sumRes);
      setLedger(ledgerRes);
      const matched = matRes.items.find((item) => item.userId === target.id) ?? null;
      setMaterial(matched);
      setQuotaGb(
        matched?.quotaOverride
          ? String(Number((Number(matched.quotaOverride) / (1024 * 1024 * 1024)).toFixed(2)))
          : '',
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setGiftOpen(false);
    if (!user) return;
    setSummary(null);
    setLedger(null);
    setMaterial(null);
    void loadDetails(user);
  }, [user?.id]);

  async function patchUser(patch: {
    platformRole?: 'USER' | 'ADMIN';
    status?: 'ACTIVE' | 'DISABLED';
  }) {
    if (!user) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ message: string }>(`/admin/users/${user.id}`, 'PATCH', patch);
      onUserUpdated({
        ...user,
        ...(patch.platformRole ? { platformRole: patch.platformRole } : {}),
        ...(patch.status ? { status: patch.status } : {}),
      });
      toast.success(res.message);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveQuota(clearOverride = false) {
    if (!user || !material) return;
    setBusy(true);
    setError('');
    try {
      let quotaBytes: string | null = null;
      if (!clearOverride) {
        const parsed = Number(quotaGb.trim());
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error('请输入大于 0 的容量数值（GB）');
        }
        const mib = BigInt(Math.round(parsed * 1024));
        quotaBytes = (mib * 1048576n).toString();
      }
      await api(`/admin/materials/users/${user.id}/quota`, 'POST', {
        quotaBytes,
        revision: material.revision,
      });
      toast.success(clearOverride ? '已恢复自动容量' : '个人素材配额已更新');
      await loadDetails(user);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const isSelf = Boolean(user && user.id === currentUserId);
  const usedPct = material
    ? Math.min(
        100,
        Math.round(
          ((Number(material.usedBytes) + Number(material.reservedBytes)) /
            Math.max(1, Number(material.quotaBytes))) *
            100,
        ),
      )
    : 0;

  return (
    <WorkDrawer
      open={Boolean(user)}
      title={user ? `用户档案 · ${user.username}` : '用户档案'}
      width={760}
      busy={busy}
      onClose={onClose}
      footer={
        <Button type="primary" disabled={busy} onClick={onClose}>
          关闭
        </Button>
      }
    >
      {user && (
        <Space direction="vertical" size={16} className="module-stack">
          {error && <Alert type="error" showIcon message={error} />}

          <div className="panel-surface">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <div>
                <Space size={8} wrap>
                  <strong style={{ fontSize: 16 }}>{user.username}</strong>
                  <StatusBadge tone={user.platformRole === 'ADMIN' ? 'success' : 'neutral'}>
                    {user.platformRole === 'ADMIN' ? '管理员' : '普通用户'}
                  </StatusBadge>
                  <StatusBadge tone={user.status === 'ACTIVE' ? 'success' : 'error'}>
                    {user.status === 'ACTIVE' ? '正常' : '已停用'}
                  </StatusBadge>
                  {isSelf && <span className="current-account">当前登录账号</span>}
                </Space>
                <div className="settings-note" style={{ marginTop: 6 }}>
                  <CopyableId value={user.id} /> · {formatUserContacts(user)} · 注册于{' '}
                  {formatBeijingTime(user.createdAt, false)}
                </div>
              </div>
              <Space wrap size={8}>
                <Button
                  size="small"
                  disabled={busy || isSelf}
                  onClick={() =>
                    void patchUser({
                      status: user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
                    })
                  }
                >
                  {user.status === 'ACTIVE' ? '停用账号' : '启用账号'}
                </Button>
                <Button
                  size="small"
                  disabled={busy || isSelf}
                  onClick={() =>
                    void patchUser({
                      platformRole: user.platformRole === 'ADMIN' ? 'USER' : 'ADMIN',
                    })
                  }
                >
                  {user.platformRole === 'ADMIN' ? '撤销平台管理员' : '设为平台管理员'}
                </Button>
              </Space>
            </div>
          </div>

          {loading ? (
            <div className="module-loading">
              <Spin />
              <span>正在聚合账务与素材数据…</span>
            </div>
          ) : (
            <>
              <div className="user360-stats">
                <div className="user360-stat">
                  <span>可用积分（冻结中 {summary?.held ?? '0.00'}）</span>
                  <strong>{summary?.available ?? '0.00'}</strong>
                </div>
                <div className="user360-stat">
                  <span>当前订阅套餐</span>
                  <strong>{summary?.subscription?.planName ?? '未订阅'}</strong>
                </div>
                <div className="user360-stat">
                  <span>素材占用 / 配额</span>
                  <strong>
                    {material
                      ? `${storageSize(material.usedBytes)} / ${storageSize(material.quotaBytes)}`
                      : '—'}
                  </strong>
                </div>
              </div>

              <Tabs
                items={[
                  {
                    key: 'billing',
                    label: '订阅与最近流水',
                    children: (
                      <Space direction="vertical" size={14} className="module-stack">
                        {summary?.subscription ? (
                          <div className="panel-surface">
                            <p style={{ margin: 0, fontWeight: 500 }}>
                              当前周期：{summary.subscription.planName}（
                              {summary.subscription.source === 'REGISTRATION_TRIAL'
                                ? '注册赠送 / 30 天'
                                : summary.subscription.source === 'GIFT'
                                  ? '管理员赠送 / 30 天'
                                  : summary.subscription.source === 'PROMOTION'
                                    ? '推广积分兑换 / 30 天'
                                    : `${formatPriceYuan(summary.subscription.priceMinor)} / 30 天`}
                              ，额度 {summary.subscription.periodCredits} 积分）
                            </p>
                            <p className="settings-note" style={{ marginTop: 4 }}>
                              周期有效期：{formatBeijingTime(summary.subscription.startsAt, false)}{' '}
                              至 {formatBeijingTime(summary.subscription.endsAt, false)}
                            </p>
                            {summary.subscription.nextPeriod && (
                              <p className="settings-note">
                                {summary.subscription.nextPeriod.source === 'GIFT'
                                  ? '下期已获赠'
                                  : summary.subscription.nextPeriod.source === 'PROMOTION'
                                    ? '下期已兑换'
                                    : '已预购下期'}
                                ：{summary.subscription.nextPeriod.planName} ·{' '}
                                {formatBeijingTime(summary.subscription.nextPeriod.startsAt, false)}
                                {' 至 '}
                                {formatBeijingTime(summary.subscription.nextPeriod.endsAt, false)}
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="settings-note">当前没有进行中的月度订阅。</p>
                        )}
                        <div>
                          <Button disabled={busy} onClick={() => setGiftOpen(true)}>
                            赠送订阅
                          </Button>
                        </div>

                        <Table<LedgerView>
                          rowKey="id"
                          size="small"
                          pagination={false}
                          dataSource={ledger?.items ?? []}
                          locale={{ emptyText: '暂无积分流水记录' }}
                          columns={[
                            {
                              title: '类型',
                              dataIndex: 'kind',
                              key: 'kind',
                              width: 110,
                              render: (_kind, row) => ledgerEntryLabel(row),
                            },
                            {
                              title: '余额变动',
                              dataIndex: 'deltaRemaining',
                              key: 'deltaRemaining',
                              width: 100,
                            },
                            {
                              title: '冻结变动',
                              dataIndex: 'deltaHeld',
                              key: 'deltaHeld',
                              width: 100,
                            },
                            { title: '说明', dataIndex: 'reason', key: 'reason' },
                            {
                              title: '时间',
                              dataIndex: 'createdAt',
                              key: 'createdAt',
                              width: 160,
                              render: (v: string) => formatBeijingTime(v),
                            },
                          ]}
                        />
                      </Space>
                    ),
                  },
                  {
                    key: 'materials',
                    label: '素材容量配额',
                    children: material ? (
                      <div className="panel-surface">
                        <Space direction="vertical" size={12} className="module-stack">
                          <div>
                            <div className="feedback-bar-head">
                              <span>
                                已用 {storageSize(material.usedBytes)} · 在途预留{' '}
                                {storageSize(material.reservedBytes)} · 总素材 {material.count} 项
                              </span>
                              <strong>
                                {materialQuotaSourceLabels[material.quotaSource]} · {usedPct}%
                              </strong>
                            </div>
                            <div className="material-progress-track">
                              <div
                                className={`material-progress-fill${usedPct >= 100 ? ' is-full' : ''}`}
                                style={{ width: `${usedPct}%` }}
                              />
                            </div>
                          </div>
                          <Form layout="inline" component="div">
                            <Form.Item label="自定义用户容量（GB）">
                              <Input
                                aria-label="自定义用户容量（GB）"
                                style={{ width: 130 }}
                                placeholder="输入个人配额"
                                value={quotaGb}
                                disabled={busy}
                                onChange={(e) => setQuotaGb(e.target.value)}
                              />
                            </Form.Item>
                            <Space size={8}>
                              <Button
                                type="primary"
                                size="small"
                                loading={busy}
                                disabled={busy || !quotaGb.trim()}
                                onClick={() => void saveQuota(false)}
                              >
                                应用单独配额
                              </Button>
                              {material.quotaOverride && (
                                <Button
                                  size="small"
                                  disabled={busy}
                                  onClick={() => void saveQuota(true)}
                                >
                                  恢复自动容量
                                </Button>
                              )}
                            </Space>
                          </Form>
                        </Space>
                      </div>
                    ) : (
                      <p className="settings-note">尚未检索到该用户的素材统计账户。</p>
                    ),
                  },
                ]}
              />
            </>
          )}
        </Space>
      )}
      {user && giftOpen && (
        <SubscriptionGiftForm
          key={user.id}
          userId={user.id}
          username={user.username}
          onClose={() => setGiftOpen(false)}
          onApplied={() => {
            setGiftOpen(false);
            void loadDetails(user);
          }}
        />
      )}
    </WorkDrawer>
  );
}
