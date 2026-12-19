'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { SelectedReference } from '../../../../packages/client/src/references';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import type { AuthOptions, UserView } from '../../../../packages/contracts/src/identity';
import {
  SUBSCRIPTION_REQUIRED,
  type BillingSummary,
} from '../../../../packages/contracts/src/billing';
import type { SkillMode } from '../../../../packages/contracts/src/agent-capabilities';
import { Brand, ComingBadge, ErrorNotice, Icon, Skeleton } from '../ui';
import Modal from '../modal';
import WechatIcon from '../wechat-icon';
import { hasPendingPlan, rememberPlan, takePlan } from '../subscription-intent';
import DashboardHelp from './dashboard-help';
import {
  dashboardHome,
  dashboardSuppliers,
  rememberGuestReturnTo,
  safeReturnTo,
  takeGuestReturnTo,
} from '../guest-intent';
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

export interface AuthGateIntent {
  actionLabel: string;
  returnTo?: string;
  preserveNote?: string;
}

interface DashboardState {
  user: UserView | null;
  isGuest: boolean;
  guestModeEnabled: boolean;
  registrationTrialEnabled: boolean;
  wechatLoginAvailable: boolean;
  summary?: BillingSummary;
  summaryError: string;
  refresh(): Promise<void>;
  revision: number;
  openSubscription(planId: string): void;
  openPayment(orderId: string): void;
  requireAuth(intent?: AuthGateIntent): boolean;
  showSubscriptionRequired(cause: unknown): boolean;
  agentView: { current: AgentWorkspaceView };
}

const DashboardContext = createContext<DashboardState | null>(null);
export function useDashboard() {
  const value = useContext(DashboardContext);
  if (!value) throw new Error('Dashboard context is required');
  return value;
}

const links = [
  { href: dashboardHome, label: '智能助手', icon: 'bulb' as const },
  {
    href: '/dashboard/visual-factory',
    label: '视图工厂',
    icon: 'grid' as const,
    soon: false,
  },
  { href: '/dashboard/ota', label: 'OTA 运营', icon: 'document' as const },
  { href: dashboardSuppliers, label: '酒店供应链', icon: 'grid' as const },
  { href: '/dashboard/materials', label: '素材库', icon: 'image' as const },
  { href: '/dashboard/announcements', label: '系统公告', icon: 'speaker' as const },
  { href: '/dashboard/billing', label: '订阅与积分', icon: 'card' as const },
  { href: '/dashboard/promotion', label: '推广中心', icon: 'speaker' as const },
];

export default function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const activeLink = links.find((link) => path === link.href || path.startsWith(link.href + '/'));
  const [user, setUser] = useState<UserView | null>(null);
  const [resolved, setResolved] = useState(false);
  const [guestNeedsSignIn, setGuestNeedsSignIn] = useState(false);
  const [authOptions, setAuthOptions] = useState<AuthOptions>();
  const [summary, setSummary] = useState<BillingSummary>();
  const [error, setError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [openingAdmin, setOpeningAdmin] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [paying, setPaying] = useState<string>();
  const [gateIntent, setGateIntent] = useState<AuthGateIntent | null>(null);
  const [subscriptionNotice, setSubscriptionNotice] = useState('');
  const hadSessionRef = useRef(false);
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
  const isAgent = path === dashboardHome;

  const refresh = useCallback(async () => {
    const [meResult, optionsResult] = await Promise.allSettled([
      api<UserView>('/auth/me'),
      api<AuthOptions>('/auth/options'),
    ]);
    const nextOptions = optionsResult.status === 'fulfilled' ? optionsResult.value : undefined;
    if (nextOptions) setAuthOptions(nextOptions);

    if (
      meResult.status === 'rejected' &&
      meResult.reason instanceof ApiError &&
      meResult.reason.status === 401
    ) {
      setUser(null);
      setSummary(undefined);
      setSummaryError('');
      setGuestNeedsSignIn(hadSessionRef.current || !nextOptions?.guestModeEnabled);
      setError('');
      setResolved(true);
      setRevision((v) => v + 1);
      return;
    }

    if (meResult.status === 'fulfilled') {
      hadSessionRef.current = true;
      setGuestNeedsSignIn(false);
      setUser(meResult.value);
      setError('');
      setResolved(true);
      try {
        const billing = await api<BillingSummary>('/billing/summary');
        setSummary(billing);
        setSummaryError('');
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          setUser(null);
          setSummary(undefined);
          setSummaryError('');
          setGuestNeedsSignIn(true);
          return;
        }
        setSummary(undefined);
        setSummaryError(messageOf(cause));
      }
    } else {
      setError(messageOf(meResult.reason));
    }
    setRevision((v) => v + 1);
  }, []);

  const requiresSignIn = guestNeedsSignIn && activeLink?.href !== dashboardSuppliers;
  useEffect(() => {
    if (requiresSignIn) router.replace('/?auth=login#home-access');
  }, [requiresSignIn, router]);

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
    if (!user) return;
    // 微信扫码回调使用固定站内地址，仍需恢复扫码前的套餐或游客页面。
    if (isAgent && hasPendingPlan()) {
      takeGuestReturnTo();
      router.replace('/dashboard/billing');
      return;
    }
    const intent = takePlan();
    if (intent) setSelected(intent);
    if (isAgent && !window.location.search) {
      const target = takeGuestReturnTo();
      if (target && target !== dashboardHome) router.replace(target);
    }
  }, [user, path, isAgent, router]);

  const isGuest = resolved && !user;
  const guestModeEnabled = Boolean(authOptions?.guestModeEnabled);
  const registrationTrialEnabled = Boolean(authOptions?.registrationTrialEnabled);
  const wechatLoginAvailable = Boolean(authOptions?.wechatLoginAvailable);

  const requireAuth = useCallback(
    (intent?: AuthGateIntent) => {
      if (user) return true;
      const fallbackPath =
        typeof window !== 'undefined' ? window.location.pathname + window.location.search : path;
      const target = safeReturnTo(intent?.returnTo ?? fallbackPath);
      setGateIntent({
        actionLabel: intent?.actionLabel ?? '使用完整创作与保存能力',
        returnTo: target,
        preserveNote: intent?.preserveNote,
      });
      return false;
    },
    [user, path],
  );

  const showSubscriptionRequired = useCallback((cause: unknown) => {
    if (!(cause instanceof ApiError) || cause.code !== SUBSCRIPTION_REQUIRED) return false;
    setSubscriptionNotice(cause.message);
    return true;
  }, []);

  const openSubscription = useCallback(
    (planId: string) => {
      if (!user) {
        rememberPlan(planId);
        requireAuth({
          actionLabel: '开通或升级订阅套餐',
          returnTo: '/dashboard/billing',
          preserveNote: '已为你记下所选套餐，登录或注册后将自动恢复订阅确认流程。',
        });
        return;
      }
      setSelected(planId);
    },
    [user, requireAuth],
  );

  async function logout() {
    setBusy(true);
    try {
      await api('/auth/logout', 'POST');
      router.replace('/?auth=login#home-access');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401)
        router.replace('/?auth=login#home-access');
      else setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function openAdminConsole() {
    setOpeningAdmin(true);
    try {
      const { action, code } = await api<{ action: string; code: string }>(
        '/auth/admin-console',
        'POST',
      );
      const form = document.createElement('form');
      form.method = 'post';
      form.action = action;
      form.hidden = true;
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'code';
      input.value = code;
      form.append(input);
      document.body.append(form);
      form.submit();
      form.remove();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setOpeningAdmin(false);
    }
  }

  if (!resolved || requiresSignIn) {
    return (
      <div className="loading-page">
        <Brand />
        {error ? (
          <ErrorNotice message={error} retry={() => void refresh()} />
        ) : (
          <Skeleton label="正在验证访问状态" />
        )}
      </div>
    );
  }

  const currentReturnTo = safeReturnTo(
    gateIntent?.returnTo ??
      (typeof window !== 'undefined' ? window.location.pathname + window.location.search : path),
  );
  const encodedReturnTo = encodeURIComponent(currentReturnTo);

  const sidebar = () => (
    <>
      <Brand />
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
                link.href === dashboardHome &&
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
          <span>账号设置</span>
        </Link>
        {user?.platformRole === 'ADMIN' && (
          <button
            type="button"
            className="settings-link admin-console-link"
            disabled={openingAdmin}
            onClick={() => void openAdminConsole()}
          >
            <Icon name="external" />
            <span>管理后台</span>
          </button>
        )}
        {user ? (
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
        ) : (
          <div className="sidebar-user">
            <span className="avatar">访</span>
            <div>
              <strong>未登录</strong>
              <small>点击登录账号</small>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="登录或注册"
              title="登录或注册"
              onClick={() => {
                setDrawer(false);
                requireAuth({ actionLabel: '登录或注册智宿AI账号' });
              }}
            >
              <Icon name="arrow" size={18} />
            </button>
          </div>
        )}
      </div>
    </>
  );
  const label = activeLink?.label ?? '账号设置';
  return (
    <DashboardContext.Provider
      value={{
        user,
        isGuest,
        guestModeEnabled,
        registrationTrialEnabled,
        wechatLoginAvailable,
        summary,
        summaryError,
        refresh,
        revision,
        openSubscription,
        openPayment: setPaying,
        requireAuth,
        showSubscriptionRequired,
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
            <div className="console-header-actions">
              {isGuest && (
                <>
                  <Link
                    href={`/login?returnTo=${encodedReturnTo}`}
                    className="header-auth-link"
                    onClick={() => rememberGuestReturnTo(currentReturnTo)}
                  >
                    登录
                  </Link>
                  <Link
                    href={`/register?returnTo=${encodedReturnTo}`}
                    className="button header-auth-cta"
                    onClick={() => rememberGuestReturnTo(currentReturnTo)}
                  >
                    注册
                  </Link>
                </>
              )}
              <DashboardHelp isGuest={isGuest} />
              <Link href="/" className="back-home">
                返回首页 <Icon name="external" size={15} />
              </Link>
            </div>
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
      {gateIntent && (
        <Modal title="登录以继续" className="auth-gate-modal" onClose={() => setGateIntent(null)}>
          <div className="auth-gate-content">
            <h2>登录后继续：{gateIntent.actionLabel}</h2>
            <p className="muted">登录账号后即可使用个人酒店档案、素材空间与完整 AI 创作能力。</p>
            {gateIntent.preserveNote && (
              <p className="auth-gate-preserve">{gateIntent.preserveNote}</p>
            )}
            {registrationTrialEnabled && (
              <div className="auth-gate-trial" role="status">
                <Icon name="sparkle" size={16} />
                <div>
                  <strong>新用户注册即送体验积分</strong>
                  <span>完成注册即可领取体验额度。</span>
                </div>
              </div>
            )}
            <div className="auth-gate-actions">
              <Link
                href={`/register?returnTo=${encodedReturnTo}`}
                className="button full-width"
                onClick={() => {
                  rememberGuestReturnTo(currentReturnTo);
                  setGateIntent(null);
                }}
              >
                注册账号 <Icon name="arrow" size={16} />
              </Link>
              <Link
                href={`/login?returnTo=${encodedReturnTo}`}
                className="button outline full-width"
                onClick={() => {
                  rememberGuestReturnTo(currentReturnTo);
                  setGateIntent(null);
                }}
              >
                登录已有账号
              </Link>
              {wechatLoginAvailable && (
                <Link
                  href="/login/wechat"
                  className="button outline full-width"
                  onClick={() => {
                    rememberGuestReturnTo(currentReturnTo);
                    setGateIntent(null);
                  }}
                >
                  <WechatIcon /> 微信扫码登录
                </Link>
              )}
              <button
                type="button"
                className="text-button auth-gate-dismiss"
                onClick={() => setGateIntent(null)}
              >
                暂不登录
              </button>
            </div>
          </div>
        </Modal>
      )}
      {subscriptionNotice && (
        <Modal
          title="开通订阅后继续"
          className="auth-gate-modal"
          onClose={() => setSubscriptionNotice('')}
        >
          <div className="auth-gate-content">
            <h2>开通订阅后继续</h2>
            <p className="muted">{subscriptionNotice}</p>
            <Link
              className="button full-width"
              href="/dashboard/billing?plans=1"
              onClick={() => setSubscriptionNotice('')}
            >
              去开通套餐
            </Link>
          </div>
        </Modal>
      )}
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
