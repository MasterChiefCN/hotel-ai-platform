import '@ant-design/v5-patch-for-react-19';
import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Alert,
  Button,
  Card,
  ConfigProvider,
  Form,
  Input,
  Layout,
  Menu,
  Space,
  Spin,
  Typography,
} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { api, ApiError, messageOf } from '../../../packages/client/src';
import type { AuthOptions, LoginResult, UserView } from '../../../packages/contracts/src/identity';
import './styles.css';
const Users = lazy(() => import('./users'));
const Smtp = lazy(() => import('./smtp'));
const Workspaces = lazy(() => import('./workspaces'));
const Channels = lazy(() => import('./channels'));
const modules = [
  { key: 'users', label: '用户管理' },
  { key: 'workspaces', label: '工作空间概览' },
  { key: 'smtp', label: 'SMTP 与邮件验证' },
  { key: 'channels', label: '渠道与模型' },
  { key: 'billing', label: '套餐与积分' },
];

function Login({ onLogin }: { onLogin(): void }) {
  const [options, setOptions] = useState<AuthOptions>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState('');
  const [needsEmail, setNeedsEmail] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    api<AuthOptions>('/auth/options')
      .then(setOptions)
      .catch((e) => setError(messageOf(e)));
  }, []);
  async function login(values: {
    identifier: string;
    password: string;
    email?: string;
    code?: string;
  }) {
    setBusy(true);
    setError('');
    try {
      const result = challenge
        ? await api<LoginResult>('/auth/login/verify', 'POST', {
            verificationToken: challenge,
            code: values.code,
          })
        : await api<LoginResult>('/auth/login', 'POST', {
            identifier: values.identifier,
            password: values.password,
            ...(needsEmail ? { email: values.email } : {}),
          });
      if ('requiresEmailVerification' in result) {
        setNeedsEmail(result.requiresEmail);
        setChallenge(result.verificationToken ?? '');
        setNotice(
          result.requiresEmail
            ? '平台已开启邮件验证，请补绑邮箱继续登录。'
            : `验证码已发送至 ${result.email}`,
        );
      } else onLogin();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="login-card">
      <Typography.Title level={1}>Hotel AI 管理后台</Typography.Title>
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
          {notice && <Alert type="info" message={notice} />}
          <Form layout="vertical" onFinish={login}>
            <Form.Item label="用户名或邮箱" name="identifier" rules={[{ required: true }]}>
              <Input autoComplete="username" disabled={Boolean(challenge)} />
            </Form.Item>
            <Form.Item label="密码" name="password" rules={[{ required: true }]}>
              <Input.Password autoComplete="current-password" disabled={Boolean(challenge)} />
            </Form.Item>
            {needsEmail && (
              <Form.Item label="绑定邮箱" name="email" rules={[{ required: true, type: 'email' }]}>
                <Input />
              </Form.Item>
            )}
            {challenge && (
              <Form.Item
                label="邮件验证码"
                name="code"
                rules={[{ required: true, pattern: /^\d{6}$/ }]}
              >
                <Input autoComplete="one-time-code" maxLength={6} />
              </Form.Item>
            )}
            <Button type="primary" htmlType="submit" loading={busy} disabled={!options}>
              {challenge ? '验证并登录' : '登录后台'}
            </Button>
            {challenge && (
              <Button
                type="link"
                onClick={() => {
                  setChallenge('');
                  setNotice('');
                }}
              >
                重新获取验证码
              </Button>
            )}
          </Form>
        </>
      )}
    </Card>
  );
}
function App() {
  const [selected, setSelected] = useState('users');
  const [user, setUser] = useState<UserView | null>();
  const [error, setError] = useState('');
  async function reload() {
    try {
      setUser(await api<UserView>('/auth/me'));
      setError('');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(null);
      else setError(messageOf(e));
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  async function logout() {
    try {
      await api('/auth/logout', 'POST');
    } catch {
      /* 失效会话同样退出当前界面。 */
    }
    setUser(null);
  }
  if (user === undefined)
    return (
      <div className="login-card">
        <Spin />
        {error && <Alert type="error" message={error} />}
      </div>
    );
  if (!user) return <Login onLogin={reload} />;
  if (user.platformRole !== 'ADMIN')
    return (
      <Card className="login-card">
        <Alert
          type="error"
          message="没有平台管理员权限"
          description="酒店所有者与酒店管理员仅管理自己的工作空间，不能访问平台后台。"
        />
        <Button onClick={logout}>退出并更换账号</Button>
      </Card>
    );
  return (
    <Layout className="shell">
      <Layout.Sider breakpoint="lg" collapsedWidth="0" width={232} theme="light">
        <div className="logo">
          Hotel AI<small>平台管理后台</small>
        </div>
        <Menu
          aria-label="后台导航"
          selectedKeys={[selected]}
          items={modules}
          onClick={({ key }) => setSelected(key)}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="topbar">
          <span>酒店智能运营平台</span>
          <Space>
            <span>{user.username} · 平台管理员</span>
            <Button onClick={logout}>退出登录</Button>
          </Space>
        </Layout.Header>
        <Layout.Content className="content">
          <Typography.Title level={1}>
            {modules.find((m) => m.key === selected)?.label}
          </Typography.Title>
          <Suspense fallback={<Spin />}>
            {selected === 'users' ? (
              <Users currentUser={user} />
            ) : selected === 'workspaces' ? (
              <Workspaces />
            ) : selected === 'smtp' ? (
              <Smtp user={user} onRefresh={reload} />
            ) : selected === 'channels' ? (
              <Channels />
            ) : (
              <Alert type="info" message="待实现" description="此模块将在后续阶段接入。" />
            )}
          </Suspense>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider locale={zhCN} theme={{ token: { colorPrimary: '#155f50', borderRadius: 8 } }}>
      <App />
    </ConfigProvider>
  </StrictMode>,
);
