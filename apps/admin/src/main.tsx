import '@ant-design/v5-patch-for-react-19';
import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Alert,
  Avatar,
  Button,
  Card,
  ConfigProvider,
  Drawer,
  Form,
  Input,
  Menu,
  Modal,
  Spin,
  Typography,
} from 'antd';
import { Brand, Icon, type IconName } from './ui';
import Recovery from './recovery';
import { adminTheme } from './theme';
import zhCN from 'antd/locale/zh_CN';
import { api, ApiError, messageOf } from '../../../packages/client/src';
import type { AuthOptions, LoginResult, UserView } from '../../../packages/contracts/src/identity';
import './styles.css';
const Users = lazy(() => import('./users'));
const Smtp = lazy(() => import('./smtp'));
const Channels = lazy(() => import('./channels'));
const Billing = lazy(() => import('./billing'));
const Storage = lazy(() => import('./storage'));
const Announcements = lazy(() => import('./announcements'));
const Generation = lazy(() => import('./generation'));
const SocialLogin = lazy(() => import('./social-login'));
const modules = [
  {
    key: 'generation',
    label: '生成工作台',
    group: '平台管理',
    icon: 'home',
    keywords: 'generation text image 文本 图片 测试 核对',
  },
  {
    key: 'users',
    label: '用户管理',
    group: '平台管理',
    icon: 'users',
    keywords: 'user account 用户 账号 权限',
  },
  {
    key: 'channels',
    label: '渠道与模型',
    group: '平台管理',
    icon: 'cube',
    keywords: 'channel model provider llm 渠道 模型 路由 价格',
  },
  {
    key: 'billing',
    label: '套餐与积分',
    group: '平台管理',
    icon: 'credits',
    keywords: 'billing plan credit payment 套餐 积分 订阅 订单 支付',
  },
  {
    key: 'announcements',
    label: '系统公告',
    group: '平台管理',
    icon: 'speaker',
    keywords: 'announcement notice 系统 公告 通知 发布',
  },
  {
    key: 'storage',
    label: '文件存储',
    group: '系统设置',
    icon: 'cube',
    keywords: 'storage cos local 腾讯云 对象存储 文件 本地 设置',
  },
  {
    key: 'smtp',
    label: 'SMTP 与邮件验证',
    group: '系统设置',
    icon: 'mail',
    keywords: 'smtp email 邮件 邮箱 验证 设置',
  },
  {
    key: 'social-login',
    label: '第三方登录',
    group: '系统设置',
    icon: 'lock',
    keywords: 'social wechat oauth 微信 第三方 登录 关联',
  },
] satisfies { key: string; label: string; group: string; icon: IconName; keywords: string }[];
const readSection = () =>
  modules.some((m) => m.key === location.hash.slice(1)) ? location.hash.slice(1) : 'users';

function Login({ onLogin }: { onLogin(): void }) {
  const [recovering, setRecovering] = useState(false);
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
    <div className="auth-screen">
      <Card className="login-card">
        <Brand />
        {recovering ? (
          <Recovery
            options={options}
            onBack={() => {
              setRecovering(false);
              setChallenge('');
              setNeedsEmail(false);
              setNotice('');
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
                {notice && <Alert type="info" message={notice} />}
                <Form layout="vertical" onFinish={login}>
                  <Form.Item label="用户名或邮箱" name="identifier" rules={[{ required: true }]}>
                    <Input autoComplete="username" disabled={Boolean(challenge)} />
                  </Form.Item>
                  <Form.Item label="密码" name="password" rules={[{ required: true }]}>
                    <Input.Password autoComplete="current-password" disabled={Boolean(challenge)} />
                  </Form.Item>
                  {needsEmail && (
                    <Form.Item
                      label="绑定邮箱"
                      name="email"
                      rules={[{ required: true, type: 'email' }]}
                    >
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
                  <Button type="primary" block htmlType="submit" loading={busy} disabled={!options}>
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
function App() {
  const [selected, setSelected] = useState(readSection);
  const [navSearch, setNavSearch] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [user, setUser] = useState<UserView | null>();
  const [error, setError] = useState('');
  const current = modules.find((m) => m.key === selected)!;
  useEffect(() => {
    const onHash = () => {
      setSelected(readSection());
      setMobileOpen(false);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    document.title = user ? `${current.label} · 智宿AI 管理控制台` : '智宿AI 管理后台';
  }, [user, current.label]);
  function navigate(key: string) {
    location.hash = key;
    setSelected(key);
    setNavSearch('');
    setMobileOpen(false);
  }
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
    navigate('users');
  }
  if (user === undefined)
    return (
      <div className="auth-screen">
        <div className="loading-card">
          <Brand />
          <Spin />
          {error && <Alert type="error" message={error} />}
          {error && <Button onClick={() => void reload()}>重新连接</Button>}
        </div>
      </div>
    );
  if (!user) return <Login onLogin={reload} />;
  if (user.platformRole !== 'ADMIN')
    return (
      <div className="auth-screen">
        <Card className="login-card">
          <Brand />
          <Alert
            type="error"
            message="没有平台管理员权限"
            description="普通用户不能访问平台后台，请使用管理员账号登录。"
          />
          <Button onClick={logout}>退出并更换账号</Button>
        </Card>
      </div>
    );
  const navigation = (
    <div className="sidebar-content">
      <Brand />
      <Input
        className="nav-search"
        aria-label="搜索功能"
        placeholder="搜索功能"
        prefix={<Icon name="search" size={17} />}
        value={navSearch}
        allowClear
        onChange={(e) => setNavSearch(e.target.value)}
      />
      <nav aria-label="管理模块">
        <Menu
          aria-label="后台导航"
          selectedKeys={[selected]}
          items={['平台管理', '系统设置']
            .map((group) => ({
              type: 'group' as const,
              key: group,
              label: group,
              children: modules
                .filter(
                  (m) =>
                    m.group === group &&
                    `${m.label} ${m.keywords}`
                      .toLowerCase()
                      .includes(navSearch.trim().toLowerCase()),
                )
                .map((m) => ({ key: m.key, label: m.label, icon: <Icon name={m.icon} /> })),
            }))
            .filter((group) => group.children.length)}
          onClick={({ key }) => navigate(key)}
        />
        {!modules.some((m) =>
          `${m.label} ${m.keywords}`.toLowerCase().includes(navSearch.trim().toLowerCase()),
        ) && <p className="nav-empty">没有匹配的功能</p>}
      </nav>
      <div className="account-menu">
        <Avatar size={40} aria-hidden="true">
          {user.username[0].toUpperCase()}
        </Avatar>
        <div>
          <strong>{user.username}</strong>
          <small>平台管理员</small>
        </div>
        <Button
          type="text"
          aria-label="退出登录"
          title="退出登录"
          icon={<Icon name="logout" />}
          onClick={logout}
        />
      </div>
    </div>
  );
  return (
    <div className="shell">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        跳至主内容
      </a>
      <aside className="desktop-sidebar">{navigation}</aside>
      <Drawer
        title="导航"
        placement="left"
        width={288}
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        className="mobile-drawer"
        destroyOnHidden
      >
        {navigation}
      </Drawer>
      <div className="main-shell">
        <header className="topbar">
          <div className="toolbar-leading">
            <Button
              className="mobile-nav-toggle"
              type="text"
              aria-label="打开导航"
              aria-expanded={mobileOpen}
              icon={<Icon name="menu" />}
              onClick={() => setMobileOpen(true)}
            />
            <span className="breadcrumb-group">管理后台</span>
            <span className="breadcrumb-divider">/</span>
            <span className="breadcrumb-current">{current.label}</span>
          </div>
          <Button
            type="text"
            aria-label="控制台帮助"
            title="控制台帮助"
            icon={<Icon name="help" />}
            onClick={() => setHelpOpen(true)}
          >
            使用帮助
          </Button>
        </header>
        <main id="main-content" tabIndex={-1} className="content">
          {error && <Alert type="error" showIcon message={error} />}
          <Suspense
            fallback={
              <div className="module-loading">
                <Spin />
                <span>正在加载{current.label}…</span>
              </div>
            }
          >
            {selected === 'users' ? (
              <Users currentUser={user} />
            ) : selected === 'smtp' ? (
              <Smtp user={user} onRefresh={reload} />
            ) : selected === 'storage' ? (
              <Storage />
            ) : selected === 'social-login' ? (
              <SocialLogin />
            ) : selected === 'channels' ? (
              <Channels />
            ) : selected === 'announcements' ? (
              <Announcements />
            ) : selected === 'generation' ? (
              <Generation />
            ) : (
              <Billing />
            )}
          </Suspense>
          <footer className="console-footer">
            <span>智宿AI · 管理控制台</span>
            <span>仅平台管理员可访问</span>
          </footer>
        </main>
      </div>
      <Modal
        title="控制台帮助"
        open={helpOpen}
        onCancel={() => setHelpOpen(false)}
        footer={
          <Button type="primary" onClick={() => setHelpOpen(false)}>
            知道了
          </Button>
        }
      >
        <p>
          在侧栏搜索并进入生成工作台、用户、渠道模型、套餐积分、系统公告、文件存储或邮件设置。支持直接收藏当前模块的网址。
        </p>
        <p>
          套餐按北京时间自然月计费，未使用积分不结转。支付接入中可配置微信 Native
          扫码收款、查询订单和核对日账单，也可登记线下收款。
        </p>
        <p>角色授权、收款及退款等敏感操作仍需管理员密码确认。</p>
      </Modal>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      button={{ autoInsertSpace: false }}
      locale={zhCN}
      theme={adminTheme}
      modal={{ centered: true }}
      renderEmpty={() => <div className="empty-state">暂无数据</div>}
    >
      <App />
    </ConfigProvider>
  </StrictMode>,
);
