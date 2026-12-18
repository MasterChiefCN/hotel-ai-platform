'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AuthForm from '../auth-form';
import WechatLogin from '../login/wechat/wechat-login';

export function HomeAccessForm() {
  const params = useSearchParams();
  const mode = params.get('auth') === 'register' ? 'register' : 'login';
  const authLink = (next: 'login' | 'register', wechat = false) => {
    const query = new URLSearchParams(params.toString());
    query.set('auth', next);
    query.delete('error');
    if (wechat) query.set('wechat', '1');
    else query.delete('wechat');
    return '/?' + query + '#home-access';
  };

  if (params.get('wechat') === '1') {
    return <WechatLogin home={{ mode, backHref: authLink(mode) }} />;
  }

  return (
    <AuthForm
      key={mode}
      mode={mode}
      embedded
      wechatHref={authLink(mode, true)}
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
