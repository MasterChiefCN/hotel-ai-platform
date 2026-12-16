'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AuthForm from '../auth-form';
import { safeReturnTo } from '../guest-intent';

export function HomeAccessForm({ target }: { target: string }) {
  const params = useSearchParams();
  const mode = params.get('auth') === 'register' ? 'register' : 'login';
  const returnTo = params.get('returnTo');
  const query = new URLSearchParams(params.toString());
  const authLink = (next: 'login' | 'register') => {
    query.set('auth', next);
    return '/?' + query + '#home-access';
  };

  return (
    <AuthForm
      key={mode}
      mode={mode}
      embedded
      targetPath={returnTo ? safeReturnTo(returnTo) : target}
      switcher={
        <nav className="home-auth-switch" aria-label="账号入口">
          <Link
            href={authLink('login')}
            scroll={false}
            aria-current={mode === 'login' ? 'page' : undefined}
          >
            登录
          </Link>
          <Link
            href={authLink('register')}
            scroll={false}
            aria-current={mode === 'register' ? 'page' : undefined}
          >
            注册
          </Link>
        </nav>
      }
    />
  );
}
