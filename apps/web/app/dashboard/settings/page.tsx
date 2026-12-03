'use client';
import { useDashboard } from '../shell';
import AccountSecurity from '../security';
import { Icon } from '../../ui';
import './styles.css';

export default function Settings() {
  const { user, isGuest, refresh, requireAuth } = useDashboard();
  if (isGuest || !user) {
    return (
      <section className="st-page">
        <header className="st-header">
          <h1>账号设置</h1>
          <p className="st-subtitle">管理账号资料、登录凭据与有效设备会话。</p>
        </header>
        <div className="panel guest-empty-panel">
          <Icon name="settings" size={26} />
          <h2>登录账号以管理安全与设备</h2>
          <p className="muted">
            登录后可管理账号资料、绑定邮箱与微信扫码登录，并查看已登录设备会话。
          </p>
          <button
            type="button"
            className="button"
            onClick={() =>
              requireAuth({
                actionLabel: '进入个人账号设置与设备管理',
                returnTo: '/dashboard/settings',
              })
            }
          >
            登录账号 <Icon name="arrow" size={16} />
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="st-page">
      <header className="st-header">
        <h1>账号设置</h1>
        <p className="st-subtitle">管理账号资料、登录凭据与有效设备会话。</p>
      </header>
      <AccountSecurity user={user} onRefresh={() => void refresh()} />
    </section>
  );
}
