'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../../../packages/client/src';
import type { AuthOptions, UserView } from '../../../packages/contracts/src/identity';
import { Brand, Icon } from './ui';

interface PublicSessionState {
  user?: UserView;
  options?: AuthOptions;
}

const PublicSessionContext = createContext<PublicSessionState>({});
export function usePublicSession() {
  return useContext(PublicSessionContext);
}
export function HomePrimaryAction() {
  const { user, options } = useContext(PublicSessionContext);
  if (user) {
    return (
      <Link className="button" href="/dashboard/agent">
        进入控制台 <Icon name="arrow" size={19} />
      </Link>
    );
  }
  return (
    <>
      <Link className="button" href="/login">
        登录账号 <Icon name="arrow" size={19} />
      </Link>
      {options?.guestModeEnabled && (
        <Link className="button outline" href="/dashboard/agent">
          免注册预览控制台
        </Link>
      )}
    </>
  );
}

export default function Chrome({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [user, setUser] = useState<UserView>();
  const [options, setOptions] = useState<AuthOptions>();
  const [menu, setMenu] = useState(false);
  const isDashboard = path.startsWith('/dashboard');
  const isAuth =
    ['/login', '/register', '/setup', '/forgot-password'].includes(path) ||
    path.startsWith('/login/wechat');
  useEffect(() => {
    if (isDashboard) return;
    let active = true;
    api<UserView>('/auth/me')
      .then((me) => {
        if (active) setUser(me);
      })
      .catch(() => {
        if (active) setUser(undefined);
      });
    api<AuthOptions>('/auth/options')
      .then((opts) => {
        if (active) setOptions(opts);
      })
      .catch(() => {
        if (active) setOptions(undefined);
      });
    return () => {
      active = false;
    };
  }, [path, isDashboard]);
  if (isDashboard) return children;
  const guestEnabled = Boolean(!user && options?.guestModeEnabled);
  return (
    <PublicSessionContext.Provider value={{ user, options }}>
      <div className="public-shell">
        <a href="#main-content" className="skip-link">
          跳至主内容
        </a>
        <header className={`site-header ${isAuth ? 'auth-header' : ''}`}>
          <div className="header-inner">
            <Brand />
            {isAuth ? (
              <Link href="/" className="back-home">
                返回首页 <Icon name="external" size={17} />
              </Link>
            ) : (
              <>
                <nav className="desktop-nav" aria-label="主导航">
                  <Link href="/" aria-current={path === '/' ? 'page' : undefined}>
                    首页
                  </Link>
                  <Link href="/pricing" aria-current={path === '/pricing' ? 'page' : undefined}>
                    套餐订阅
                  </Link>
                  {guestEnabled && <Link href="/dashboard/agent">体验控制台</Link>}
                </nav>
                <div className="header-actions">
                  {user ? (
                    <Link href="/dashboard/agent" className="button small-button">
                      进入控制台 <Icon name="arrow" size={16} />
                    </Link>
                  ) : (
                    <>
                      <Link href="/login">登录</Link>
                      <Link href="/register" className="button small-button">
                        注册
                      </Link>
                    </>
                  )}
                </div>
                <button
                  className="icon-button mobile-menu"
                  aria-label={menu ? '关闭菜单' : '打开菜单'}
                  aria-expanded={menu}
                  aria-controls="mobile-navigation"
                  onClick={() => setMenu(!menu)}
                >
                  <Icon name={menu ? 'close' : 'menu'} />
                </button>
              </>
            )}
          </div>
          {menu && !isAuth && (
            <nav id="mobile-navigation" className="mobile-navigation" aria-label="手机导航">
              {[
                ['/', '首页'],
                ['/pricing', '套餐订阅'],
                ...(guestEnabled ? [['/dashboard/agent', '体验控制台']] : []),
                [user ? '/dashboard/agent' : '/login', user ? '进入控制台' : '登录'],
                ...(!user ? [['/register', '创建账号']] : []),
              ].map(([href, label]) => (
                <Link key={href} href={href!} onClick={() => setMenu(false)}>
                  {label}
                </Link>
              ))}
            </nav>
          )}
        </header>
        <main id="main-content" className={isAuth ? 'auth-main' : 'public-main'}>
          {children}
        </main>
        <footer className={`site-footer ${isAuth ? 'auth-footer' : ''}`}>
          <div className="footer-inner">
            <div className="footer-brand">
              <Brand />
              <span>酒店智能运营平台</span>
            </div>
            {!isAuth && (
              <nav aria-label="页脚导航">
                <Link href="/">首页</Link>
                <Link href="/pricing">套餐订阅</Link>
                <Link href={user ? '/dashboard/agent' : '/login'}>{user ? '控制台' : '登录'}</Link>
              </nav>
            )}
          </div>
        </footer>
      </div>
    </PublicSessionContext.Provider>
  );
}
