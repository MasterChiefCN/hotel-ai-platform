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
        <div className="panel guest-unlock-card">
          <span className="guest-unlock-badge">登录解锁 · 账号安全中心</span>
          <h2>登录后管理个人账号与设备会话</h2>
          <p className="muted">
            个人账号资料、密码策略、邮箱绑定、微信关联与登录设备列表严格受服务端会话保护，游客模式下不读取任何账号数据。
          </p>
          <div className="guest-unlock-grid">
            <div className="guest-unlock-item">
              <strong>密码与邮箱绑定</strong>
              <p>使用 Argon2id 加密存储密码，支持绑定验证邮箱与找回密码。</p>
            </div>
            <div className="guest-unlock-item">
              <strong>微信扫码登录关联</strong>
              <p>开启微信登录时，可永久单向关联平台账号，下次扫码直达控制台。</p>
            </div>
            <div className="guest-unlock-item">
              <strong>最多 20 台设备管理</strong>
              <p>实时查看登录方式与活跃时间，支持单台吊销或退出其他设备。</p>
            </div>
          </div>
          <div>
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
              立即登录 / 注册 <Icon name="arrow" size={16} />
            </button>
          </div>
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
