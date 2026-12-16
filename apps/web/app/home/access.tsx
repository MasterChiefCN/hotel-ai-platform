'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AuthForm from '../auth-form';

export function HomeAccessForm() {
  const params = useSearchParams();
  const mode = params.get('auth') === 'register' ? 'register' : 'login';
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
