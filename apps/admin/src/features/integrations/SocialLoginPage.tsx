import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Space, Spin, Switch } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type { SocialLoginView } from '../../../../../packages/contracts/src/social-login';
import { CopyableId } from '../../design-system/components/CopyableId';
import { PageShell } from '../../design-system/components/PageShell';
import { SetupStepper, type SetupStepItem } from '../../design-system/components/SetupStepper';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

export function SocialLoginPage() {
  const [settings, setSettings] = useState<SocialLoginView>();
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [testId, setTestId] = useState<string | null>(null);
  const [launchUrl, setLaunchUrl] = useState<string | null>(null);

  function applySettings(next: SocialLoginView) {
    setSettings(next);
    setAppId(next.appId ?? '');
  }

  async function reload() {
    setLoading(true);
    setError('');
    try {
      applySettings(await api<SocialLoginView>('/admin/social-login/wechat'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  useEffect(() => {
    if (!testId) return;
    let active = true;
    const timer = setInterval(() => {
      void api<{ state: string; error: string | null }>(`/admin/social-login/wechat/test/${testId}`)
        .then(async (res) => {
          if (!active) return;
          if (res.state === 'DONE') {
            setTestId(null);
            setLaunchUrl(null);
            applySettings(await api<SocialLoginView>('/admin/social-login/wechat'));
            toast.success('扫码验证通过，可以启用微信登录。');
          } else if (res.state === 'FAILED' || res.state === 'CANCELLED') {
            setTestId(null);
            setError('本次扫码验证未完成或已失效，请核对应用密钥和回调域名后重新测试。');
          }
        })
        .catch((e) => {
          if (active) {
            setTestId(null);
            setError(messageOf(e));
          }
        });
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [testId]);

  async function saveConfig() {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<SocialLoginView>('/admin/social-login/wechat', 'PATCH', {
        revision: settings.revision,
        appId: appId.trim(),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
      });
      applySettings(next);
      setAppSecret('');
      toast.success('配置已保存，请完成扫码验证后启用。');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function startTest() {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ id: string; launchUrl: string }>(
        '/admin/social-login/wechat/test',
        'POST',
        { revision: settings.revision },
      );
      setTestId(result.id);
      setLaunchUrl(result.launchUrl);
      setSettings(await api<SocialLoginView>('/admin/social-login/wechat'));
      toast.success('测试已创建，请打开扫码页面完成微信授权。');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(enabled: boolean) {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<SocialLoginView>('/admin/social-login/wechat/enabled', 'POST', {
        revision: settings.revision,
        enabled,
      });
      applySettings(next);
      toast.success(enabled ? '已启用微信扫码登录' : '已停用微信扫码登录');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const configured = Boolean(settings?.configured && settings?.hasSecret);
  const tested = Boolean(settings?.testedAt);
  const enabled = Boolean(settings?.enabled);

  const steps: SetupStepItem[] = [
    {
      key: 'config',
      title: '1. 保存网站应用凭据',
      detail: configured ? `AppID ${settings?.appId}` : '填写微信开放平台网站应用 AppID 与 Secret',
      status: configured ? 'done' : 'current',
    },
    {
      key: 'verify',
      title: '2. 真实扫码配置验证',
      detail: tested ? '已完成回调验签与授权验证' : '测试仅核对回调，不建账号也不创建业务会话',
      status: tested ? 'done' : configured ? 'current' : 'pending',
    },
    {
      key: 'enable',
      title: '3. 启用用户端微信登录',
      detail: enabled ? '用户端登录页展示微信扫码入口' : '扫码验证通过后可随时切换启用',
      status: enabled ? 'done' : tested ? 'current' : 'pending',
    },
  ];

  return (
    <PageShell
      title="第三方登录"
      description="配置微信开放平台网站应用扫码登录；与微信支付配置保持隔离，账号一旦关联后不可解绑或换绑。"
    >
      {error && <Alert type="error" showIcon message={error} />}

      {loading && !settings ? (
        <div className="module-loading">
          <Spin />
          <span>正在加载第三方登录配置…</span>
        </div>
      ) : settings ? (
        <Space direction="vertical" size={16} className="module-stack">
          <SetupStepper
            steps={steps}
            hint="请在微信开放平台将下方的授权回调域填写为一致域名，修改 AppID / AppSecret 前须先停用登录。"
          />

          <Card>
            <div className="social-provider-title">
              <div>
                <Space size={10} wrap>
                  <strong>微信开放平台网站应用</strong>
                  <StatusBadge tone={enabled ? 'success' : tested ? 'warning' : 'neutral'}>
                    {enabled ? '已启用' : tested ? '已验证未启用' : '待配置或待验证'}
                  </StatusBadge>
                </Space>
                <div className="settings-note" style={{ marginTop: 4 }}>
                  {settings.testedAt
                    ? `最近扫码验证通过：${formatBeijingTime(settings.testedAt)}`
                    : '尚未完成扫码验证'}
                </div>
              </div>
              <Space size={8}>
                <span>启用微信登录</span>
                <Switch
                  aria-label="启用微信登录"
                  checked={enabled}
                  disabled={busy || (!enabled && (!tested || !settings.hasSecret))}
                  onChange={(checked) => void toggleEnabled(checked)}
                />
              </Space>
            </div>
          </Card>

          <Card title="应用配置">
            <Form layout="vertical" component="div">
              <div className="form-grid">
                <Form.Item label="AppID" required>
                  <Input
                    aria-label="AppID"
                    placeholder="wx 开头共 18 位"
                    value={appId}
                    disabled={busy || enabled}
                    onChange={(e) => setAppId(e.target.value)}
                  />
                </Form.Item>
                <Form.Item
                  label="AppSecret"
                  required={!settings.hasSecret}
                  extra={settings.hasSecret ? '已保存加密 Secret，留空保持不变' : '32 位字母或数字'}
                >
                  <Input.Password
                    aria-label="AppSecret"
                    placeholder={settings.hasSecret ? '留空保持不变' : '32 位 AppSecret'}
                    value={appSecret}
                    disabled={busy || enabled}
                    onChange={(e) => setAppSecret(e.target.value)}
                  />
                </Form.Item>
              </div>
              <Form.Item label="授权回调地址">
                <Space wrap size={12}>
                  <CopyableId value={settings.callbackUrl} truncate={false} />
                  <span className="settings-note">开放平台回调域：{settings.callbackDomain}</span>
                </Space>
              </Form.Item>
              <Button
                type="primary"
                aria-label="保存配置"
                loading={busy}
                disabled={busy || enabled}
                onClick={() => void saveConfig()}
              >
                保存配置
              </Button>
            </Form>
          </Card>

          <div className="settings-grid">
            <Card title="扫码验证">
              <Space direction="vertical" size={10} className="module-stack">
                <p className="settings-note">
                  修改应用配置后或首次启用前，需使用停用状态下的一次回环扫码检验 state 与回调签名。
                </p>
                <Space wrap size={10}>
                  <Button
                    aria-label="扫码验证配置"
                    loading={busy}
                    disabled={busy || !settings.hasSecret || enabled}
                    onClick={() => void startTest()}
                  >
                    扫码验证配置
                  </Button>
                  {launchUrl && (
                    <Button type="primary" href={launchUrl} target="_blank" rel="noreferrer">
                      打开扫码测试页面
                    </Button>
                  )}
                </Space>
              </Space>
            </Card>

            <Card title="账号关联规则">
              <p className="settings-note">
                1.
                平台主体账号与微信号保持双向唯一与永久关联，已关联账号不提供解绑、换绑或转移接口。
              </p>
              <p className="settings-note" style={{ marginTop: 6 }}>
                2. 已有微信号关联记录时，系统禁止更换此处已绑定的 AppID。
              </p>
            </Card>
          </div>
        </Space>
      ) : null}
    </PageShell>
  );
}

export default SocialLoginPage;
