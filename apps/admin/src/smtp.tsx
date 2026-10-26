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
import MailPreviewDialog from './mail-preview';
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
  const [previewOpen, setPreviewOpen] = useState(false);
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
        description="配置邮件服务，按需启用注册邮箱验证及邮件找回密码。"
      />
      <Space className="module-stack" direction="vertical" size="large">
        {contextHolder}
        {error && <Alert type="error" message={error} />}
        <Alert
          type="info"
          showIcon
          message="SMTP 为可选配置，默认关闭"
          description="开启后，新账号注册时需要验证邮箱；账号密码登录、微信登录和已有账号关联微信均不需要邮箱验证码。SMTP 配置有效时，已验证邮箱的账号可找回密码，无需开启注册邮箱验证。开关变化仍会退出其他会话。"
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
            <Form.Item name="enabled" valuePropName="checked" label="启用注册邮箱验证">
              <Switch aria-label="启用注册邮箱验证" />
            </Form.Item>
            <p className="settings-note">
              开启前：先关闭开关保存配置 → 测试发信 → 在下方验证当前管理员邮箱 → 开启并保存。
            </p>
            <Button type="primary" htmlType="submit" loading={busy} disabled={busy}>
              保存 SMTP 配置
            </Button>
          </Form>
        </Card>
        <div className="settings-grid">
          <Card
            title="测试发信"
            extra={
              <Button type="link" onClick={() => setPreviewOpen(true)}>
                邮件模板预览
              </Button>
            }
          >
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
              <Button htmlType="submit" disabled={busy || !settings?.configured} loading={busy}>
                发送测试邮件
              </Button>
            </Form>
          </Card>
          <Card title="当前管理员邮箱验证">
            {user.email && user.emailVerifiedAt ? (
              <p>已验证邮箱：{user.email}</p>
            ) : (
              <>
                <p>验证管理员邮箱后可开启注册邮箱验证，并用于接收安全通知。</p>
                <Form
                  name="admin-bind-email"
                  layout="vertical"
                  onFinish={(values: { email: string }) =>
                    run(async () => {
                      const result = await api<VerificationChallenge>(
                        '/admin/email/code',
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
                  <Button htmlType="submit" disabled={busy || !settings?.configured} loading={busy}>
                    发送绑定验证码
                  </Button>
                </Form>
                {proof && (
                  <Form
                    name="admin-verify-email"
                    layout="vertical"
                    colon={false}
                    style={{ marginTop: 22 }}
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
                    <Button htmlType="submit" loading={busy} disabled={busy}>
                      验证管理员邮箱
                    </Button>
                  </Form>
                )}
              </>
            )}
          </Card>
        </div>
      </Space>
      {previewOpen && <MailPreviewDialog onClose={() => setPreviewOpen(false)} />}
    </>
  );
}
