import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Spin,
  Switch,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  SmtpView,
  UserView,
  VerificationChallenge,
} from '../../../../../packages/contracts/src/identity';
import { PageShell } from '../../design-system/components/PageShell';
import { SetupStepper, type SetupStepItem } from '../../design-system/components/SetupStepper';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { toast } from '../../shared/toast';
import { MailPreviewDialog } from './MailPreviewDialog';

export function SmtpPage({ user, onRefresh }: { user: UserView; onRefresh(): void }) {
  const [settings, setSettings] = useState<SmtpView>();
  const [host, setHost] = useState('');
  const [port, setPort] = useState(465);
  const [security, setSecurity] = useState<'TLS' | 'STARTTLS' | 'NONE'>('TLS');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('智宿AI');
  const [enabled, setEnabled] = useState(false);

  const [testEmail, setTestEmail] = useState('');
  const [bindEmail, setBindEmail] = useState(user.email ?? '');
  const [challenge, setChallenge] = useState<VerificationChallenge | null>(null);
  const [bindCode, setBindCode] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function applySettings(next: SmtpView) {
    setSettings(next);
    setHost(next.host ?? '');
    setPort(next.port ?? 465);
    setSecurity(next.security ?? 'TLS');
    setUsername(next.username ?? '');
    setFromEmail(next.fromEmail ?? '');
    setFromName(next.fromName ?? '智宿AI');
    setEnabled(next.enabled);
  }

  useEffect(() => {
    setLoading(true);
    api<SmtpView>('/admin/smtp')
      .then((res) => {
        applySettings(res);
        setError('');
      })
      .catch((e) => setError(messageOf(e)))
      .finally(() => setLoading(false));
  }, []);

  async function saveSmtp() {
    setBusy(true);
    setError('');
    try {
      const next = await api<SmtpView>('/admin/smtp', 'POST', {
        enabled,
        host: host.trim(),
        port,
        security,
        username: username.trim(),
        ...(password ? { password } : {}),
        ...(clearPassword ? { clearPassword: true } : {}),
        fromEmail: fromEmail.trim(),
        fromName: fromName.trim(),
      });
      applySettings(next);
      setPassword('');
      setClearPassword(false);
      toast.success('操作成功');
      onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function sendTestMail() {
    setBusy(true);
    setError('');
    try {
      await api('/admin/smtp/test', 'POST', { email: testEmail.trim() });
      toast.success('操作成功');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function sendAdminBindCode() {
    setBusy(true);
    setError('');
    try {
      const res = await api<VerificationChallenge>('/admin/email/code', 'POST', {
        email: bindEmail.trim(),
      });
      setChallenge(res);
      setBindCode('');
      toast.success('操作成功');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function verifyAdminEmail() {
    if (!challenge) return;
    setBusy(true);
    setError('');
    try {
      await api('/auth/email/verify', 'POST', {
        verificationToken: challenge.verificationToken,
        code: bindCode.trim(),
      });
      setChallenge(null);
      setBindCode('');
      toast.success('操作成功');
      onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const configured = Boolean(settings?.configured);
  const adminEmailVerified = Boolean(user.email && user.emailVerifiedAt);
  const steps: SetupStepItem[] = [
    {
      key: 'smtp',
      title: '1. 保存 SMTP 服务器',
      detail: configured ? `${settings?.host}:${settings?.port}` : '填写发信地址、端口与授权码',
      status: configured ? 'done' : 'current',
    },
    {
      key: 'test',
      title: '2. 发送测试邮件',
      detail: '确认平台发信域名和 TLS 连接可达',
      status: configured ? 'current' : 'pending',
    },
    {
      key: 'admin-email',
      title: '3. 验证当前管理员邮箱',
      detail: adminEmailVerified ? `已验证 ${user.email}` : '便于通过邮箱找回管理员密码',
      status: adminEmailVerified ? 'done' : configured ? 'current' : 'pending',
    },
    {
      key: 'enable',
      title: '4. 开启注册邮箱验证',
      detail: settings?.enabled ? '用户注册须完成邮箱验证码校验' : '关闭时仅用户名+密码直接注册',
      status: settings?.enabled ? 'done' : configured ? 'current' : 'pending',
    },
  ];

  return (
    <PageShell
      title="SMTP 与邮件验证"
      description="配置平台 SMTP 发信参数、测试邮箱投递，以及管理员邮箱绑定与注册邮箱验证开关。"
      actions={<Button onClick={() => setPreviewOpen(true)}>邮件模板预览</Button>}
    >
      {error && <Alert type="error" showIcon message={error} />}

      {loading && !settings ? (
        <div className="module-loading">
          <Spin />
          <span>正在加载 SMTP 配置…</span>
        </div>
      ) : (
        <Space direction="vertical" size={16} className="module-stack">
          <SetupStepper
            steps={steps}
            hint="账密登录和已关联微信扫码均不要求邮箱验证码；开启本开关仅要求新用户注册验证邮箱。"
          />

          <Card
            title="邮件服务器配置"
            extra={
              <StatusBadge
                tone={settings?.enabled ? 'success' : configured ? 'warning' : 'neutral'}
              >
                {settings?.enabled ? '已开启注册验证' : configured ? '已配置未强制验证' : '未配置'}
              </StatusBadge>
            }
          >
            <Form layout="vertical" component="div">
              <div className="form-grid">
                <Form.Item label="SMTP 服务器" required>
                  <Input
                    aria-label="SMTP 服务器"
                    placeholder="smtp.example.com"
                    value={host}
                    disabled={busy}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="端口" required>
                  <InputNumber
                    aria-label="端口"
                    min={1}
                    max={65535}
                    precision={0}
                    style={{ width: '100%' }}
                    value={port}
                    disabled={busy}
                    onChange={(v) => setPort(typeof v === 'number' ? v : 465)}
                  />
                </Form.Item>
                <Form.Item label="连接安全" htmlFor="smtp-security" required>
                  <Select
                    id="smtp-security"
                    value={security}
                    disabled={busy}
                    options={[
                      { value: 'TLS', label: 'TLS（推荐，465）' },
                      { value: 'STARTTLS', label: 'STARTTLS（587）' },
                      { value: 'NONE', label: '无加密（仅开发测试）' },
                    ]}
                    onChange={setSecurity}
                  />
                </Form.Item>
                <Form.Item label="SMTP 用户名">
                  <Input
                    aria-label="SMTP 用户名"
                    value={username}
                    disabled={busy}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </Form.Item>
                <Form.Item
                  label="SMTP 密码 / 授权码"
                  extra={settings?.hasPassword ? '已保存加密密码，留空保持不变' : undefined}
                >
                  <Input.Password
                    aria-label="SMTP 密码 / 授权码"
                    value={password}
                    disabled={busy || clearPassword}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="发件邮箱" required>
                  <Input
                    aria-label="发件邮箱"
                    placeholder="noreply@example.com"
                    value={fromEmail}
                    disabled={busy}
                    onChange={(e) => setFromEmail(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="发件人名称" required>
                  <Input
                    aria-label="发件人名称"
                    value={fromName}
                    disabled={busy}
                    onChange={(e) => setFromName(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="启用注册邮箱验证">
                  <Switch
                    aria-label="启用注册邮箱验证"
                    checked={enabled}
                    disabled={busy}
                    onChange={setEnabled}
                  />
                </Form.Item>
              </div>
              {settings?.hasPassword && (
                <Form.Item>
                  <Checkbox
                    checked={clearPassword}
                    disabled={busy}
                    onChange={(e) => setClearPassword(e.target.checked)}
                  >
                    清除已保存的 SMTP 密码
                  </Checkbox>
                </Form.Item>
              )}
              <Button
                type="primary"
                aria-label="保存 SMTP 配置"
                loading={busy}
                disabled={busy}
                onClick={() => void saveSmtp()}
              >
                保存 SMTP 配置
              </Button>
            </Form>
          </Card>

          <div className="settings-grid">
            <Card title="测试发信">
              <Form layout="inline" component="div">
                <Form.Item label="测试收件邮箱">
                  <Input
                    aria-label="测试收件邮箱"
                    placeholder="test@example.com"
                    value={testEmail}
                    disabled={busy}
                    onChange={(e) => setTestEmail(e.target.value)}
                  />
                </Form.Item>
                <Button
                  aria-label="发送测试邮件"
                  loading={busy}
                  disabled={busy || !testEmail.trim()}
                  onClick={() => void sendTestMail()}
                >
                  发送测试邮件
                </Button>
              </Form>
            </Card>

            <Card title="当前管理员邮箱验证">
              <Space direction="vertical" size={10} className="module-stack">
                {user.email ? (
                  <p className="settings-note">
                    {user.emailVerifiedAt
                      ? `已验证邮箱：${user.email}`
                      : `当前绑定邮箱：${user.email}（待验证）`}
                  </p>
                ) : (
                  <p className="settings-note">
                    当前管理员账号尚未绑定邮箱，可直接免密码验证绑定。
                  </p>
                )}

                <Form layout="inline" component="div">
                  <Form.Item label="管理员邮箱">
                    <Input
                      aria-label="管理员邮箱"
                      placeholder="admin@example.com"
                      value={bindEmail}
                      disabled={busy || Boolean(user.emailVerifiedAt)}
                      onChange={(e) => setBindEmail(e.target.value)}
                    />
                  </Form.Item>
                  <Button
                    aria-label="发送绑定验证码"
                    loading={busy}
                    disabled={busy || !bindEmail.trim() || Boolean(user.emailVerifiedAt)}
                    onClick={() => void sendAdminBindCode()}
                  >
                    发送绑定验证码
                  </Button>
                </Form>

                {challenge && (
                  <Form layout="inline" component="div">
                    <Form.Item label="邮件验证码">
                      <Input
                        aria-label="邮件验证码"
                        placeholder="6 位数字验证码"
                        maxLength={6}
                        value={bindCode}
                        disabled={busy}
                        onChange={(e) => setBindCode(e.target.value)}
                      />
                    </Form.Item>
                    <Button
                      type="primary"
                      aria-label="验证管理员邮箱"
                      loading={busy}
                      disabled={busy || !bindCode.trim()}
                      onClick={() => void verifyAdminEmail()}
                    >
                      验证管理员邮箱
                    </Button>
                  </Form>
                )}
              </Space>
            </Card>
          </div>
        </Space>
      )}

      <MailPreviewDialog open={previewOpen} onClose={() => setPreviewOpen(false)} />
    </PageShell>
  );
}

export default SmtpPage;
