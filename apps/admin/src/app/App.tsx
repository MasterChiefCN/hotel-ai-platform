import { Suspense, lazy, useEffect, useState } from 'react';
import { Alert, Button, Card, Spin } from 'antd';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import type { UserView } from '../../../../packages/contracts/src/identity';
import { Brand } from '../design-system/components/Brand';
import { AppShell } from './AppShell';
import { LoginScreen } from './LoginScreen';
import { ADMIN_MODULES, type AdminModuleKey } from './navigation';
import { navigateAdmin, parseAdminHash, type AdminRoute } from './router';

const Overview = lazy(() => import('../features/overview/OverviewPage'));
const CallLogs = lazy(() => import('../features/call-logs/CallLogsPage'));
const Users = lazy(() => import('../features/users/UsersPage'));
const UserGroups = lazy(() => import('../features/users/UserGroupsPage'));
const Smtp = lazy(() => import('../features/integrations/SmtpPage'));
const Channels = lazy(() => import('../features/channels/ChannelsPage'));
const Billing = lazy(() => import('../features/billing/BillingPage'));
const Payments = lazy(() => import('../features/payments/PaymentsPage'));
const Promotion = lazy(() => import('../features/promotion/PromotionPage'));
const Storage = lazy(() => import('../features/integrations/StoragePage'));
const Announcements = lazy(() => import('../features/announcements/AnnouncementsPage'));
const HomeCases = lazy(() => import('../features/home-cases/HomeCasesPage'));
const HotelSuppliers = lazy(() => import('../features/hotel-suppliers/HotelSuppliersPage'));
const SocialLogin = lazy(() => import('../features/integrations/SocialLoginPage'));
const AuthManagement = lazy(() => import('../features/integrations/AuthManagementPage'));
const PlatformSettings = lazy(() => import('../features/integrations/PlatformSettingsPage'));
const Materials = lazy(() => import('../features/materials/MaterialsPage'));
const VisualFactory = lazy(() => import('../features/visual-factory/CreationTemplatesPage'));
const Agent = lazy(() => import('../features/agent/AgentPage'));
const Ota = lazy(() => import('../features/ota/OtaPage'));

export function App() {
  const [route, setRoute] = useState<AdminRoute>(() => parseAdminHash());
  const [user, setUser] = useState<UserView | null>();
  const [error, setError] = useState('');

  const current = ADMIN_MODULES.find((m) => m.key === route.module) ?? ADMIN_MODULES[0]!;

  useEffect(() => {
    const onHash = () => setRoute(parseAdminHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.title = user ? `${current.label} · 智宿AI 管理控制台` : '智宿AI 管理后台';
  }, [user, current.label]);

  function navigate(module: AdminModuleKey, sub?: string) {
    navigateAdmin(module, sub);
    setRoute(parseAdminHash('#' + (sub ? `${module}/${sub}` : module)));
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
    navigate('overview');
  }

  if (user === undefined) {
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
  }

  if (!user) return <LoginScreen onLogin={reload} />;

  if (user.platformRole !== 'ADMIN') {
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
  }

  return (
    <AppShell
      user={user}
      currentKey={route.module}
      error={error}
      onNavigate={navigate}
      onLogout={logout}
    >
      <Suspense
        fallback={
          <div className="module-loading">
            <Spin />
            <span>正在加载{current.label}…</span>
          </div>
        }
      >
        {route.module === 'overview' ? (
          <Overview onNavigate={navigate} />
        ) : route.module === 'call-logs' ? (
          <CallLogs />
        ) : route.module === 'ota' ? (
          <Ota subTab={route.sub} onSubTabChange={(sub) => navigate('ota', sub)} />
        ) : route.module === 'agent' ? (
          <Agent subTab={route.sub} onSubTabChange={(sub) => navigate('agent', sub)} />
        ) : route.module === 'users' ? (
          route.sub === 'groups' ? (
            <UserGroups onBack={() => navigate('users')} />
          ) : (
            <Users currentUser={user} onGroups={() => navigate('users', 'groups')} />
          )
        ) : route.module === 'smtp' ? (
          <Smtp user={user} onRefresh={reload} />
        ) : route.module === 'storage' ? (
          <Storage />
        ) : route.module === 'materials' ? (
          <Materials />
        ) : route.module === 'visual-factory' ? (
          <VisualFactory key={route.sub ?? 'templates'} initialVideo={route.sub === 'video'} />
        ) : route.module === 'social-login' ? (
          <SocialLogin />
        ) : route.module === 'auth-management' ? (
          <AuthManagement />
        ) : route.module === 'platform-settings' ? (
          <PlatformSettings onNavigate={navigate} />
        ) : route.module === 'channels' ? (
          <Channels subTab={route.sub} onSubTabChange={(sub) => navigate('channels', sub)} />
        ) : route.module === 'announcements' ? (
          <Announcements />
        ) : route.module === 'hotel-suppliers' ? (
          <HotelSuppliers />
        ) : route.module === 'home-cases' ? (
          <HomeCases />
        ) : route.module === 'payments' ? (
          <Payments subTab={route.sub} onSubTabChange={(sub) => navigate('payments', sub)} />
        ) : route.module === 'promotion' ? (
          <Promotion />
        ) : (
          <Billing
            subTab={route.sub}
            onSubTabChange={(sub) => navigate('billing', sub)}
            onNavigatePayments={() => navigate('payments')}
          />
        )}
      </Suspense>
    </AppShell>
  );
}
