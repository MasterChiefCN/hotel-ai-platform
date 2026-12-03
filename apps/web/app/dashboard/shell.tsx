'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { SelectedReference } from '../../../../packages/client/src/references';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import type { AuthOptions, UserView } from '../../../../packages/contracts/src/identity';
import type { BillingSummary } from '../../../../packages/contracts/src/billing';
import type { SkillMode } from '../../../../packages/contracts/src/agent-capabilities';
import { Brand, ComingBadge, ErrorNotice, Icon, Skeleton } from '../ui';
import Modal from '../modal';
import WechatIcon from '../wechat-icon';
import { rememberPlan, takePlan } from '../subscription-intent';
import {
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
  agentView: { current: AgentWorkspaceView };
}

const DashboardContext = createContext<DashboardState | null>(null);
export function useDashboard() {
  const value = useContext(DashboardContext);
  if (!value) throw new Error('Dashboard context is required');
  return value;
}

const links = [
  { href: '/dashboard', label: '概览', icon: 'chart' as const, guestTag: '预览' },
  { href: '/dashboard/agent', label: '智能助手', icon: 'bulb' as const, guestTag: '体验' },
  { href: '/dashboard/announcements', label: '系统公告', icon: 'speaker' as const, guestTag: '可读' },
  {
    href: '/dashboard/visual-factory',
    label: '视图工厂',
    icon: 'grid' as const,
    soon: false,
    guestTag: '可读',
  },
  { href: '/dashboard/ota', label: 'OTA 运营', icon: 'document' as const, guestTag: '可读' },
  { href: '/dashboard/materials', label: '素材库', icon: 'image' as const, guestTag: '演示' },
  { href: '/dashboard/billing', label: '订阅与积分', icon: 'card' as const, guestTag: '查套餐' },
  { href: '/dashboard/promotion', label: '推广中心', icon: 'speaker' as const, guestTag: '规则' },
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
  const [user, setUser] = useState<UserView | null>(null);
  const [resolved, setResolved] = useState(false);
  const [authOptions, setAuthOptions] = useState<AuthOptions>();
  const [summary, setSummary] = useState<BillingSummary>();
  const [error, setError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [paying, setPaying] = useState<string>();
  const [gateIntent, setGateIntent] = useState<AuthGateIntent | null>(null);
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
  const isAgent = path === '/dashboard/agent';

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
      if (hadSessionRef.current || !nextOptions?.guestModeEnabled) {
        router.replace('/login');
        return;
      }
      setError('');
      setResolved(true);
      setRevision((v) => v + 1);
      return;
    }

    if (meResult.status === 'fulfilled') {
      hadSessionRef.current = true;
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
          router.replace('/login');
          return;
        }
        setSummary(undefined);
        setSummaryError(messageOf(cause));
      }
    } else {
      setError(messageOf(meResult.reason));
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
      if (path === '/dashboard') {
        const savedReturnTo = takeGuestReturnTo();
        if (savedReturnTo && savedReturnTo !== '/dashboard') {
          router.replace(savedReturnTo);
        }
      }
    }
  }, [user, path, router]);

  const isGuest = resolved && !user;
  const guestModeEnabled = Boolean(authOptions?.guestModeEnabled);
  const registrationTrialEnabled = Boolean(authOptions?.registrationTrialEnabled);
  const wechatLoginAvailable = Boolean(authOptions?.wechatLoginAvailable);

  const requireAuth = useCallback(
    (intent?: AuthGateIntent) => {
      if (user) return true;
      const fallbackPath =
        typeof window !== 'undefined'
          ? window.location.pathname + window.location.search
          : path;
      const target = safeReturnTo(intent?.returnTo ?? fallbackPath);
      rememberGuestReturnTo(target);
      setGateIntent({
        actionLabel: intent?.actionLabel ?? '使用完整创作与保存能力',
        returnTo: target,
        preserveNote: intent?.preserveNote,
      });
      return false;
    },
    [user, path],
  );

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
      router.replace('/login');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
      else setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!resolved) {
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
      <div className="sidebar-brand">
        <Brand />
        {isGuest && <span className="sidebar-guest-pill">游客</span>}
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
            {isGuest && <span className="nav-guest-tag">{link.guestTag}</span>}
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
          {isGuest && <span className="nav-guest-tag">需登录</span>}
        </Link>
        {user?.platformRole === 'ADMIN' && adminUrl && (
          <a className="settings-link" href={adminUrl}>
            <Icon name="external" />
            管理后台
          </a>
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
          <div className="sidebar-guest-card">
            <div className="sidebar-user">
              <span className="avatar is-guest">G</span>
              <div>
                <strong>游客预览中</strong>
                <small>仅浏览公开能力</small>
              </div>
            </div>
            <button
              type="button"
              className="button small-button full-width"
              onClick={() => {
                setDrawer(false);
                requireAuth({ actionLabel: '登录或注册智宿AI账号' });
              }}
            >
              登录 / 注册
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
          {isGuest && (
            <div className="guest-banner" role="region" aria-label="游客预览提示">
              <div className="guest-banner-copy">
                <span className="guest-banner-dot" aria-hidden="true" />
                <span>
                  当前处于<strong>游客预览模式</strong>
                  ：可浏览公开功能与示例，创作、上传与保存需登录账号。
                </span>
                {registrationTrialEnabled && (
                  <span className="guest-trial-pill">新用户注册即送体验积分</span>
                )}
              </div>
              <div className="guest-banner-actions">
                <Link
                  href={`/register?returnTo=${encodedReturnTo}`}
                  className="button small-button"
                  onClick={() => rememberGuestReturnTo(currentReturnTo)}
                >
                  立即注册
                </Link>
                <Link
                  href={`/login?returnTo=${encodedReturnTo}`}
                  className="button outline small-button"
                  onClick={() => rememberGuestReturnTo(currentReturnTo)}
                >
                  登录
                </Link>
              </div>
            </div>
          )}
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
        <Modal
          title="登录以继续"
          className="auth-gate-modal"
          onClose={() => setGateIntent(null)}
        >
          <div className="auth-gate-content">
            <span className="auth-gate-eyebrow">游客预览 · 登录解锁</span>
            <h2>登录后继续：{gateIntent.actionLabel}</h2>
            <p className="muted">
              为了保证你的酒店资料、素材空间、生成记录与积分账本严格隔离，需要登录后才能执行该操作。
            </p>
            <div className="auth-gate-context">
              <div>
                <span>自动返回</span>
                <code>{currentReturnTo}</code>
              </div>
              <p>
                {gateIntent.preserveNote ??
                  '登录或注册完成后将自动返回当前页面，无需重新寻找入口。'}
              </p>
            </div>
            {registrationTrialEnabled && (
              <div className="auth-gate-trial" role="status">
                <Icon name="sparkle" size={16} />
                <div>
                  <strong>已开启新用户注册体验积分</strong>
                  <span>首次完成注册即可领取体验额度，直接尝试创作。</span>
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
                注册账号并继续 <Icon name="arrow" size={16} />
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
                继续以游客身份浏览
              </button>
            </div>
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
