'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { SelectedReference } from '../../../../packages/client/src/references';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import type { UserView } from '../../../../packages/contracts/src/identity';
import type { BillingSummary } from '../../../../packages/contracts/src/billing';
import type { SkillMode } from '../../../../packages/contracts/src/agent-capabilities';
import { Brand, ComingBadge, ErrorNotice, Icon, Skeleton } from '../ui';
import Modal from '../modal';
import { takePlan } from '../subscription-intent';
import Subscription from './subscription';
import NativePayment from './billing/payment';

export interface AgentWorkspaceView {
  taskId: string;
  message: string;
  webSearch: boolean;
  skillMode: SkillMode;
  refs: SelectedReference[];
  target: string;
  selectedId: string;
  selectedDocId?: string;
  studioTab?: 'visual' | 'doc' | 'context';
  panel: boolean;
  requestKey: string;
  pendingBody: string;
}
interface DashboardState {
  user: UserView;
  summary?: BillingSummary;
  summaryError: string;
  refresh(): Promise<void>;
  revision: number;
  openSubscription(planId: string): void;
  openPayment(orderId: string): void;
  agentView: { current: AgentWorkspaceView };
}
const DashboardContext = createContext<DashboardState | null>(null);
export function useDashboard() {
  const value = useContext(DashboardContext);
  if (!value) throw new Error('Dashboard context is required');
  return value;
}
const links = [
  { href: '/dashboard', label: '概览', icon: 'chart' as const },
  { href: '/dashboard/agent', label: '智能助手', icon: 'bulb' as const },
  { href: '/dashboard/announcements', label: '系统公告', icon: 'speaker' as const },
  { href: '/dashboard/visual-factory', label: '视图工厂', icon: 'grid' as const, soon: false },
  { href: '/dashboard/ota', label: 'OTA 运营', icon: 'document' as const },
  { href: '/dashboard/materials', label: '素材库', icon: 'image' as const },
  { href: '/dashboard/billing', label: '订阅与积分', icon: 'card' as const },
  { href: '/dashboard/promotion', label: '推广中心', icon: 'speaker' as const },
];
export default function DashboardShell({
  children,
  adminUrl,
}: {
  children: React.ReactNode;
  adminUrl?: string;
}) {
  const router = useRouter();
  const path = usePathname();
  const activeLink = links.find(
    (link) =>
      path === link.href || (link.href !== '/dashboard' && path.startsWith(link.href + '/')),
  );
  const [user, setUser] = useState<UserView>();
  const [summary, setSummary] = useState<BillingSummary>();
  const [error, setError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [paying, setPaying] = useState<string>();
  const agentView = useRef<AgentWorkspaceView>({
    taskId: '',
    message: '',
    webSearch: true,
    skillMode: 'auto',
    refs: [],
    target: '',
    selectedId: '',
    panel: false,
    requestKey: '',
    pendingBody: '',
  });
  const isAgent = path === '/dashboard/agent';
  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([
      api<UserView>('/auth/me'),
      api<BillingSummary>('/billing/summary'),
    ]);
    const [me, billing] = results;
    if (
      results.some(
        (result) =>
          result.status === 'rejected' &&
          result.reason instanceof ApiError &&
          result.reason.status === 401,
      )
    ) {
      setUser(undefined);
      router.replace('/login');
      return;
    }
    if (me.status === 'fulfilled') {
      setUser(me.value);
      setError('');
    } else setError(messageOf(me.reason));
    if (billing.status === 'fulfilled') {
      setSummary(billing.value);
      setSummaryError('');
    } else {
      setSummary(undefined);
      setSummaryError(messageOf(billing.reason));
    }
    setRevision((v) => v + 1);
  }, [router]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 60000);
    const focus = () => {
      void refresh();
    };
    window.addEventListener('focus', focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', focus);
    };
  }, [refresh]);
  useEffect(() => {
    if (user) {
      const intent = takePlan();
      if (intent) setSelected(intent);
    }
  }, [user]);
  async function logout() {
    setBusy(true);
    try {
      await api('/auth/logout', 'POST');
      router.replace('/login');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
      else setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  if (!user)
    return (
      <div className="loading-page">
        <Brand />
        {error ? (
          <ErrorNotice message={error} retry={() => void refresh()} />
        ) : (
          <Skeleton label="正在验证登录状态" />
        )}
      </div>
    );
  const sidebar = () => (
    <>
      <div className="sidebar-brand">
        <Brand />
      </div>
      <p className="sidebar-label">工作台</p>
      <nav className="sidebar-nav" aria-label="控制台导航">
        {links.map((link) => (
          <Link
            href={link.href}
            key={link.href}
            className={link.href === '/dashboard/billing' ? 'billing-nav' : ''}
            aria-current={activeLink?.href === link.href ? 'page' : undefined}
            onClick={(event) => {
              if (
                isAgent &&
                link.href === '/dashboard/agent' &&
                event.button === 0 &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
              )
                event.preventDefault();
              setDrawer(false);
            }}
          >
            <Icon name={link.icon} />
            <span>{link.label}</span>
            {link.soon && <ComingBadge />}
          </Link>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <Link
          href="/dashboard/settings"
          className="settings-link"
          aria-current={path === '/dashboard/settings' ? 'page' : undefined}
          onClick={() => setDrawer(false)}
        >
          <Icon name="settings" />
          账号设置
        </Link>
        {user.platformRole === 'ADMIN' && adminUrl && (
          <a className="settings-link" href={adminUrl}>
            <Icon name="external" />
            管理后台
          </a>
        )}
        <div className="sidebar-user">
          <span className="avatar">{user.username[0]?.toUpperCase()}</span>
          <div>
            <strong>{user.username}</strong>
            <small>{user.platformRole === 'ADMIN' ? '平台管理员' : '普通用户'}</small>
          </div>
          <button
            className="icon-button"
            aria-label="退出登录"
            title="退出登录"
            disabled={busy}
            onClick={() => void logout()}
          >
            <Icon name="logout" size={18} />
          </button>
        </div>
      </div>
    </>
  );
  const label = activeLink?.label ?? '账号设置';
  return (
    <DashboardContext.Provider
      value={{
        user,
        summary,
        summaryError,
        refresh,
        revision,
        openSubscription: setSelected,
        openPayment: setPaying,
        agentView,
      }}
    >
      <div className={'console-shell' + (isAgent ? ' agent-console' : '')}>
        <a href="#main-content" className="skip-link">
          跳至主内容
        </a>
        <aside className="sidebar">{sidebar()}</aside>
        {drawer && (
          <Modal title="控制台导航" className="navigation-drawer" onClose={() => setDrawer(false)}>
            {sidebar()}
          </Modal>
        )}
        <div className="console-body">
          <header className="console-header">
            <div className="console-mobile-brand">
              <button
                className="icon-button"
                aria-label="打开导航"
                aria-expanded={drawer}
                onClick={() => setDrawer(true)}
              >
                <Icon name="menu" />
              </button>
              <Brand />
            </div>
            <p className="breadcrumb">
              控制台 <span>/</span>
              <strong>{label}</strong>
            </p>
            <Link href="/" className="back-home">
              返回首页 <Icon name="external" size={15} />
            </Link>
          </header>
          <main id="main-content" className="console-main">
            {error && <ErrorNotice message={error} retry={() => void refresh()} />}
            {children}
          </main>
          <div className="console-footer">
            智宿AI <span>让每一个想法，多一种可能。</span>
          </div>
        </div>
      </div>
      {selected && (
        <Subscription
          key={selected}
          planId={selected}
          onClose={() => setSelected(undefined)}
          onComplete={async (order, payWithWechat) => {
            setSelected(undefined);
            if (payWithWechat && order.status === 'PENDING') setPaying(order.id);
            router.push('/dashboard/billing');
            await refresh();
          }}
        />
      )}
      {paying && (
        <NativePayment
          key={paying}
          orderId={paying}
          onClose={() => setPaying(undefined)}
          onPaid={refresh}
        />
      )}
    </DashboardContext.Provider>
  );
}
