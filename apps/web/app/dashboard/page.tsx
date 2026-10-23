'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import type { UserView } from '../../../../packages/contracts/src/identity';
import AccountSecurity from './security';
import Billing from './billing';

export default function Dashboard() {
  const router = useRouter();
  const [user, setUser] = useState<UserView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    let cancelled = false;
    api<UserView>('/auth/me')
      .then((me) => {
        if (!cancelled) setUser(me);
      })
      .catch((cause) => {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.status === 401) router.replace('/login');
        else setError(messageOf(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [revision, router]);
  async function logout() {
    setBusy(true);
    setError('');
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
  if (!user) return <p role="status">正在加载账号…{error}</p>;
  return (
    <section className="dashboard">
      <div className="dashboard-top">
        <div>
          <p className="eyebrow">个人中心</p>
          <h1>你好，{user.username}</h1>
          <p className="muted">{user.platformRole === 'ADMIN' ? '平台管理员' : '普通用户'}</p>
        </div>
        <button className="outline" disabled={busy} onClick={logout}>
          退出登录
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <Billing />
      <AccountSecurity user={user} onRefresh={refresh} />
    </section>
  );
}
