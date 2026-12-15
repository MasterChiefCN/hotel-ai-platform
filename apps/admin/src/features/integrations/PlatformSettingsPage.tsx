import { useEffect, useState } from 'react';
import { Alert, Button, Card, Space, Spin, Switch } from 'antd';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import type { PlatformGuestSettingsView } from '../../../../../packages/contracts/src/identity';
import type { AdminModuleKey } from '../../app/navigation';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { toast } from '../../shared/toast';
import { CustomerSupportSettings } from './CustomerSupportSettings';
import { UsageGuideSettings } from './UsageGuideSettings';

export function PlatformSettingsPage({
  onNavigate,
}: {
  onNavigate: (module: AdminModuleKey, sub?: string) => void;
}) {
  const [settings, setSettings] = useState<PlatformGuestSettingsView>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);

  async function reload() {
    setLoading(true);
    setError('');
    setConflict(false);
    try {
      setSettings(await api<PlatformGuestSettingsView>('/admin/platform-settings'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function toggleGuestMode(guestModeEnabled: boolean) {
    if (!settings) return;
    setBusy(true);
    setError('');
    setConflict(false);
    try {
      const next = await api<PlatformGuestSettingsView>('/admin/platform-settings', 'PATCH', {
        revision: settings.revision,
        guestModeEnabled,
      });
      setSettings(next);
      toast.success(guestModeEnabled ? '已开启控制台游客预览模式' : '已关闭控制台游客预览模式');
    } catch (e) {
      setError(messageOf(e));
      setConflict(e instanceof ApiError && e.status === 409);
    } finally {
      setBusy(false);
    }
  }

  const enabled = Boolean(settings?.guestModeEnabled);

  return (
    <PageShell title="平台设置" description="管理用户端的游客预览、客服和使用说明入口。">
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            conflict ? (
              <Button size="small" onClick={() => void reload()}>
                刷新状态
              </Button>
            ) : undefined
          }
        />
      )}

      {loading && !settings ? (
        <div className="module-loading">
          <Spin />
          <span>正在加载平台设置…</span>
        </div>
      ) : settings ? (
        <Space direction="vertical" size={16} className="module-stack">
          <Card>
            <div className="social-provider-title">
              <div>
                <Space size={10} wrap>
                  <strong>控制台游客模式（无状态只读预览）</strong>
                  <StatusBadge tone={enabled ? 'success' : 'neutral'}>
                    {enabled ? '已开启' : '已关闭'}
                  </StatusBadge>
                </Space>
                <div className="settings-note" style={{ marginTop: 4 }}>
                  开启后，未登录访客可通过首页或登录页直接进入用户控制台预览公开模块、模板目录与计费规则。
                </div>
              </div>
              <Space size={8}>
                <span>允许游客预览控制台</span>
                <Switch
                  aria-label="允许游客预览控制台"
                  checked={enabled}
                  loading={busy}
                  disabled={busy}
                  onChange={(checked) => void toggleGuestMode(checked)}
                />
              </Space>
            </div>
          </Card>

          <Card
            title="安全边界与能力说明"
            extra={
              <Button type="link" onClick={() => onNavigate('agent', 'guest-showcase')}>
                配置智能助手游客示例 →
              </Button>
            }
          >
            <Space direction="vertical" size={8} className="module-stack">
              <p className="settings-note">
                1. 游客模式不创建任何数据库临时账号，保持 USER / ADMIN 两种平台角色与 userId
                数据隔离不变。
              </p>
              <p className="settings-note">
                2. 游客仅可读取独立脱敏的 <code>/api/v1/public/*</code>{' '}
                只读目录；所有技能正文、提示词模板、模型路由、个人素材及历史记录均不会下发。
              </p>
              <p className="settings-note">
                3. 发送对话、上传素材、执行 AI 生成、下单与签到等写操作仍由服务端严格校验会话（返回
                401），前端通过软拦截弹窗引导注册或登录并自动恢复上下文。
              </p>
            </Space>
          </Card>
        </Space>
      ) : null}
      <CustomerSupportSettings />
      <UsageGuideSettings />
    </PageShell>
  );
}

export default PlatformSettingsPage;
