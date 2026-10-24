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
  Switch,
  message,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import { PageHeading } from './ui';
import type {
  SmtpView,
  UserView,
  VerificationChallenge,
} from '../../../packages/contracts/src/identity';
export default function Smtp({ user, onRefresh }: { user: UserView; onRefresh(): void }) {
  const [form] = Form.useForm();
  const [settings, setSettings] = useState<SmtpView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState('');
  const [messageApi, contextHolder] = message.useMessage();
  useEffect(() => {
    api<SmtpView>('/admin/smtp')
      .then((value) => {
        setSettings(value);
        form.setFieldsValue({
          ...value,
          port: value.port ?? 465,
          security: value.security ?? 'TLS',
          fromName: value.fromName ?? '智宿AI',
          username: value.username ?? '',
        });
      })
      .catch((e) => setError(messageOf(e)));
  }, [form]);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      void messageApi.success({ content: '操作成功', key: 'smtp-result' });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        title="SMTP 与邮件验证"
        description="配置邮件服务，按需启用注册与登录邮箱验证。"
      />
      <Space className="module-stack" direction="vertical" size="large">
        {contextHolder}
        {error && <Alert type="error" message={error} />}
        <Alert
          type="info"
          showIcon
          message="SMTP 为可选配置，默认关闭"
          description="关闭时只需用户名、密码注册登录。开启后，注册及每次登录均需邮箱验证码；已有无邮箱账号登录时补绑。保存有效 SMTP 配置后，已绑定验证邮箱的账号也可找回密码，无需开启全平台邮箱验证。开关变化会退出其他会话，确保新策略立即生效。"
        />
        <Card title="邮件服务器配置">
          <Form
            name="smtp-config"
            form={form}
            layout="vertical"
            initialValues={{
              enabled: false,
              port: 465,
              security: 'TLS',
              username: '',
              fromName: '智宿AI',
            }}
            onFinish={(values) =>
              run(async () => {
                const { password, ...fields } = values as Record<string, unknown>;
                const result = await api<SmtpView>('/admin/smtp', 'POST', {
                  host: fields.host,
                  port: fields.port,
                  security: fields.security,
                  username: fields.username ?? '',
                  fromEmail: fields.fromEmail,
                  fromName: fields.fromName,
                  enabled: fields.enabled,
                  clearPassword: Boolean(fields.clearPassword),
                  ...(password ? { password } : {}),
                });
                setSettings(result);
                form.setFieldValue('password', '');
                form.setFieldValue('clearPassword', false);
                onRefresh();
              })
            }
          >
            <div className="form-grid">
              <Form.Item name="host" label="SMTP 服务器" rules={[{ required: true }]}>
                <Input placeholder="smtp.example.com" />
              </Form.Item>
              <Form.Item name="port" label="端口" rules={[{ required: true }]}>
                <InputNumber min={1} max={65535} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="security" label="连接安全" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'TLS', label: 'TLS（通常 465）' },
                    { value: 'STARTTLS', label: 'STARTTLS（通常 587）' },
                    { value: 'NONE', label: '无加密（仅开发测试）' },
                  ]}
                />
              </Form.Item>
              <Form.Item name="username" label="SMTP 用户名">
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item
                name="password"
                label="SMTP 密码 / 授权码"
                extra={
                  settings?.hasPassword
                    ? '已保存密码，留空保持原值。保存后不会回显。'
                    : '认证 SMTP 需填写密码或邮箱授权码。'
                }
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item
                name="fromEmail"
                label="发件邮箱"
                rules={[{ required: true, type: 'email' }]}
              >
                <Input />
              </Form.Item>
              <Form.Item name="fromName" label="发件人名称" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            </div>
            {settings?.hasPassword && (
              <Form.Item
                name="clearPassword"
                valuePropName="checked"
                label="清除已保存的 SMTP 密码"
              >
                <Switch />
              </Form.Item>
            )}
            <Form.Item name="enabled" valuePropName="checked" label="启用全平台邮箱验证">
              <Switch aria-label="启用全平台邮箱验证" />
            </Form.Item>
            <p className="settings-note">
              开启前：先关闭开关保存配置 → 测试发信 → 在下方验证当前管理员邮箱 → 开启并保存。
            </p>
            <Button type="primary" htmlType="submit" loading={busy}>
              保存 SMTP 配置
            </Button>
          </Form>
        </Card>
        <div className="settings-grid">
          <Card title="测试发信">
            <Form
              name="smtp-test"
              layout="inline"
              onFinish={(values: { email: string }) =>
                run(() => api('/admin/smtp/test', 'POST', values))
              }
            >
              <Form.Item
                label="测试收件邮箱"
                name="email"
                rules={[{ required: true, type: 'email' }]}
              >
                <Input />
              </Form.Item>
              <Button htmlType="submit" disabled={!settings?.configured} loading={busy}>
                发送测试邮件
              </Button>
            </Form>
          </Card>
          <Card title="当前管理员邮箱验证">
            {user.email && user.emailVerifiedAt ? (
              <p>已验证邮箱：{user.email}</p>
            ) : (
              <>
                <p>验证邮箱后才可开启全平台邮箱验证，避免管理员被锁在后台之外。</p>
                <Form
                  name="admin-bind-email"
                  layout="vertical"
                  onFinish={(values: { email: string; password: string }) =>
                    run(async () => {
                      const result = await api<VerificationChallenge>(
                        '/auth/email/code',
                        'POST',
                        values,
                      );
                      setProof(result.verificationToken);
                    })
                  }
                >
                  <Form.Item
                    name="email"
                    label="管理员邮箱"
                    rules={[{ required: true, type: 'email' }]}
                  >
                    <Input />
                  </Form.Item>
                  <Form.Item name="password" label="当前管理员密码" rules={[{ required: true }]}>
                    <Input.Password autoComplete="current-password" />
                  </Form.Item>
                  <Button htmlType="submit" disabled={!settings?.configured} loading={busy}>
                    发送绑定验证码
                  </Button>
                </Form>
                {proof && (
                  <Form
                    name="admin-verify-email"
                    layout="inline"
                    onFinish={(values: { code: string }) =>
                      run(async () => {
                        await api('/auth/email/verify', 'POST', {
                          verificationToken: proof,
                          code: values.code,
                        });
                        onRefresh();
                      })
                    }
                  >
                    <Form.Item
                      name="code"
                      label="邮件验证码"
                      rules={[{ required: true, pattern: /^\d{6}$/ }]}
                    >
                      <Input maxLength={6} />
                    </Form.Item>
                    <Button htmlType="submit" loading={busy}>
                      验证管理员邮箱
                    </Button>
                  </Form>
                )}
              </>
            )}
          </Card>
        </div>
      </Space>
    </>
  );
}
