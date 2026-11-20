'use client';
import { useDashboard } from '../shell';
import AccountSecurity from '../security';
import './styles.css';

export default function Settings() {
  const { user, refresh } = useDashboard();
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
