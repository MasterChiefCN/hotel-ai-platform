import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { api, messageOf } from '../../../../packages/client/src';
import {
  isValidNewPassword,
  newPasswordHint,
  type AuthOptions,
  type LoginResult,
  type RecoveryChallenge,
} from '../../../../packages/contracts/src/identity';
import { Brand } from '../design-system/components/Brand';

function RecoveryForm({ options, onBack }: { options?: AuthOptions; onBack(): void }) {
  const [form] = Form.useForm();
  const [challenge, setChallenge] = useState('');
  const [email, setEmail] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function sendCode(target: string) {
    const result = await api<RecoveryChallenge>('/auth/password/recovery', 'POST', {
      email: target,
    });
    setEmail(target);
    setChallenge(result.verificationToken);
    setNotice(result.message);
    setCooldown(60);
    form.setFieldValue('code', '');
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Typography.Title level={1}>{done ? '密码已重置' : '找回密码'}</Typography.Title>
      <Typography.Paragraph>通过已绑定并验证的邮箱重置密码。</Typography.Paragraph>
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type={done ? 'success' : 'info'} message={notice} />}
      {options && !options.passwordResetAvailable && !done && (
        <Alert type="info" message="平台尚未配置邮件找回，请联系管理员。" />
      )}
      {!done && (
        <Form
          className="recovery-form"
          form={form}
          layout="vertical"
          onFinish={(values: {
            email: string;
            code: string;
            newPassword: string;
            confirmPassword: string;
          }) =>
            run(async () => {
              if (!challenge) return sendCode(values.email);
              const result = await api<{ message: string }>('/auth/password/reset', 'POST', {
                verificationToken: challenge,
                code: values.code,
                newPassword: values.newPassword,
                confirmPassword: values.confirmPassword,
              });
              form.resetFields();
              setChallenge('');
              setNotice(result.message);
              setDone(true);
            })
          }
        >
          <Form.Item name="email" label="已验证邮箱" rules={[{ required: true, type: 'email' }]}>
            <Input autoComplete="email" maxLength={254} disabled={busy || Boolean(challenge)} />
          </Form.Item>
          {challenge && (
            <>
              <Form.Item
                name="code"
                label="邮件验证码"
                rules={[{ required: true, pattern: /^\d{6}$/ }]}
              >
                <Input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                  disabled={busy}
                />
              </Form.Item>
              <Form.Item
                name="newPassword"
                label="新密码"
                extra={newPasswordHint}
                rules={[
                  { required: true },
                  {
                    validator(_, value?: string) {
                      return !value || isValidNewPassword(value)
                        ? Promise.resolve()
                        : Promise.reject(new Error('请输入符合要求的新密码'));
                    },
                  },
                ]}
              >
                <Input.Password autoComplete="new-password" disabled={busy} />
              </Form.Item>
              <Form.Item
                name="confirmPassword"
                label="确认新密码"
                dependencies={['newPassword']}
                rules={[
                  { required: true },
                  ({ getFieldValue }) => ({
                    validator(_, value: string) {
                      return value === getFieldValue('newPassword')
                        ? Promise.resolve()
                        : Promise.reject(new Error('两次输入的密码不一致'));
                    },
                  }),
                ]}
              >
                <Input.Password autoComplete="new-password" disabled={busy} />
              </Form.Item>
            </>
          )}
          <Button
            type="primary"
            block
            htmlType="submit"
            loading={busy}
            disabled={!options?.passwordResetAvailable}
          >
            {challenge ? '重置密码' : '发送重置验证码'}
          </Button>
          {challenge && (
            <>
              <Button
                block
                disabled={busy || cooldown > 0}
                onClick={() => void run(() => sendCode(email))}
              >
                {cooldown ? `${cooldown} 秒后重新发送` : '重新发送验证码'}
              </Button>
              <Button
                type="link"
                disabled={busy}
                onClick={() => {
                  setChallenge('');
                  form.resetFields();
                  setNotice('');
                  setError('');
                }}
              >
                更换邮箱
              </Button>
            </>
          )}
        </Form>
      )}
      <Button className="recovery-return" type="link" onClick={onBack} disabled={busy}>
        返回登录
      </Button>
      {!done && (
        <Typography.Paragraph type="secondary">
          验证码 10 分钟内有效。未绑定验证邮箱或无法收信，请联系管理员。
        </Typography.Paragraph>
      )}
    </>
  );
}

export function LoginScreen({ onLogin }: { onLogin(): void }) {
  const [recovering, setRecovering] = useState(false);
  const [options, setOptions] = useState<AuthOptions>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<AuthOptions>('/auth/options')
      .then(setOptions)
      .catch((e) => setError(messageOf(e)));
  }, []);

  async function login(values: { identifier: string; password: string }) {
    setBusy(true);
    setError('');
    try {
      await api<LoginResult>('/auth/login', 'POST', values);
      onLogin();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <Card className="login-card">
        <Brand />
        {recovering ? (
          <RecoveryForm
            options={options}
            onBack={() => {
              setRecovering(false);
              setError('');
            }}
          />
        ) : (
          <>
            <Typography.Title level={1}>智宿AI 管理后台</Typography.Title>
            {options?.setupRequired ? (
              <Alert
                type="info"
                message="请先在用户端的初始化向导创建首位平台管理员"
                description="打开用户端 /setup 页面，设置管理员用户名和密码。"
              />
            ) : (
              <>
                <Typography.Paragraph>使用平台管理员账号登录。</Typography.Paragraph>
                {error && <Alert type="error" showIcon message={error} />}
                <Form layout="vertical" onFinish={login}>
                  <Form.Item label="用户名或邮箱" name="identifier" rules={[{ required: true }]}>
                    <Input autoComplete="username" />
                  </Form.Item>
                  <Form.Item label="密码" name="password" rules={[{ required: true }]}>
                    <Input.Password autoComplete="current-password" />
                  </Form.Item>
                  <Button type="primary" block htmlType="submit" loading={busy} disabled={!options}>
                    登录后台
                  </Button>
                </Form>
                <Button type="link" disabled={busy || !options} onClick={() => setRecovering(true)}>
                  忘记密码？
                </Button>
              </>
            )}
          </>
        )}
      </Card>
      <p className="auth-caption">智宿AI · 平台管理控制台</p>
    </div>
  );
}
