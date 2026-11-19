'use client';
import { useEffect, useId, useMemo, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import { date, ErrorNotice, Icon, Skeleton } from '../ui';
import WechatAccount from './wechat-account';
import {
  isValidNewPassword,
  newPasswordHint,
  newPasswordInputProps,
  newPasswordMinLength,
  type SessionView,
  type UserView,
  type VerificationChallenge,
} from '../../../../packages/contracts/src/identity';

function isMobileAgent(agent: string | null) {
  return Boolean(agent && /iPhone|iPad|Android/i.test(agent));
}

function deviceName(agent: string | null) {
  if (!agent) return '未知设备';
  const device = /iPhone|iPad/.test(agent)
    ? 'iPhone / iPad'
    : /Android/.test(agent)
      ? 'Android'
      : /Windows/.test(agent)
        ? 'Windows'
        : /Macintosh/.test(agent)
          ? 'Mac'
          : /Linux/.test(agent)
            ? 'Linux'
            : '设备';
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Firefox\//.test(agent)
      ? 'Firefox'
      : /Chrome\/|CriOS\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : '浏览器';
  return `${device} · ${browser}`;
}

export default function AccountSecurity({
  user,
  onRefresh,
}: {
  user: UserView;
  onRefresh(): void;
}) {
  const idPrefix = useId();
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    api<SessionView[]>('/auth/sessions')
      .then((list) => {
        if (active) setSessions(list);
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, revision]);

  const sortedSessions = useMemo(
    () =>
      [...sessions].sort((a, b) => {
        if (a.current !== b.current) return a.current ? -1 : 1;
        return new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime();
      }),
    [sessions],
  );
  const otherSessionsCount = useMemo(
    () => sortedSessions.filter((session) => !session.current).length,
    [sortedSessions],
  );

  async function run(action: () => Promise<unknown>, message = '操作成功') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(message);
      onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const bindEmailId = `${idPrefix}-bind-email`;
  const bindPasswordId = `${idPrefix}-bind-password`;
  const bindCodeId = `${idPrefix}-bind-code`;
  const currentPasswordId = `${idPrefix}-current-password`;
  const newPasswordId = `${idPrefix}-new-password`;
  const newPasswordHintId = `${newPasswordId}-hint`;
  const newPasswordLength = [...newPassword].length;
  const newPasswordValid = isValidNewPassword(newPassword);

  return (
    <div className="settings-stack">
      {error && (
        <ErrorNotice
          message={error}
          retry={() => {
            setError('');
            setRevision((v) => v + 1);
          }}
        />
      )}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      <div className="settings-bento-grid">
        <div className="settings-bento-primary">
          <section className="panel settings-profile-panel">
            <div className="settings-card-head">
              <h2>基本信息</h2>
              <span className={`badge ${user.platformRole === 'ADMIN' ? 'blue' : ''}`}>
                {user.platformRole === 'ADMIN' ? '平台管理员' : '普通用户'}
              </span>
            </div>
            <div className="settings-profile-hero">
              <span className="settings-avatar" aria-hidden="true">
                {user.username[0]?.toUpperCase() ?? 'U'}
              </span>
              <div className="settings-profile-meta">
                <strong>{user.username}</strong>
                <p className="muted fine-print">使用用户名或已验证邮箱登录。</p>
              </div>
            </div>
            <dl className="account-details">
              <div>
                <dt>用户名</dt>
                <dd>{user.username}</dd>
              </div>
              <div>
                <dt>邮箱</dt>
                <dd className="settings-email-value">
                  {user.email ? (
                    <>
                      <span>{user.email}</span>
                      <span className="badge green">已验证</span>
                    </>
                  ) : (
                    <span className="badge">未绑定</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>注册时间</dt>
                <dd>{date(user.createdAt)}</dd>
              </div>
            </dl>
            {!user.email && (
              <details className="email-binding">
                <summary>
                  <span className="email-binding-title">
                    <Icon name="mail" size={15} />
                    <span>绑定邮箱</span>
                  </span>
                  <Icon name="down" size={14} className="email-binding-chevron" />
                </summary>
                <p className="muted">平台启用邮件服务后，可在这里验证并绑定邮箱。</p>
                <form
                  className="settings-binding-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      const result = await api<VerificationChallenge>('/auth/email/code', 'POST', {
                        email,
                        password,
                      });
                      setProof(result.verificationToken);
                    }, '邮件验证码已发送');
                  }}
                >
                  <div className="settings-field">
                    <label htmlFor={bindEmailId}>绑定邮箱</label>
                    <input
                      id={bindEmailId}
                      type="email"
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setProof('');
                      }}
                    />
                  </div>
                  <div className="settings-field">
                    <label htmlFor={bindPasswordId}>当前密码</label>
                    <input
                      id={bindPasswordId}
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <button className="small-button" disabled={busy}>
                    发送绑定验证码
                  </button>
                </form>
                {proof && (
                  <form
                    className="settings-binding-form settings-binding-verify"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await api('/auth/email/verify', 'POST', { verificationToken: proof, code });
                        setProof('');
                        setCode('');
                        setEmail('');
                        setPassword('');
                      });
                    }}
                  >
                    <div className="settings-field">
                      <label htmlFor={bindCodeId}>邮件验证码</label>
                      <input
                        id={bindCodeId}
                        required
                        pattern="[0-9]{6}"
                        inputMode="numeric"
                        maxLength={6}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </div>
                    <button className="small-button" disabled={busy}>
                      确认绑定邮箱
                    </button>
                  </form>
                )}
              </details>
            )}
          </section>
          <WechatAccount />
        </div>
        <section className="panel settings-password-panel">
          <div className="settings-card-head">
            <h2>登录密码</h2>
            <span className="badge">安全凭据</span>
          </div>
          <p className="muted fine-print settings-card-intro">
            定期更换高强度密码有助于保护账号与积分资产安全。
          </p>
          <form
            className="settings-password-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api('/auth/password', 'POST', {
                  currentPassword,
                  newPassword,
                });
                setCurrentPassword('');
                setNewPassword('');
                setShowCurrent(false);
                setShowNew(false);
              });
            }}
          >
            <div className="settings-field">
              <label htmlFor={currentPasswordId}>当前密码</label>
              <div className="password-input">
                <input
                  id={currentPasswordId}
                  name="currentPassword"
                  type={showCurrent ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  placeholder="输入当前登录密码"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={showCurrent ? '隐藏当前密码' : '显示当前密码'}
                  aria-pressed={showCurrent}
                  onClick={() => setShowCurrent((v) => !v)}
                >
                  <Icon name={showCurrent ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </div>
            </div>
            <div className="settings-field">
              <div className="settings-field-head">
                <label htmlFor={newPasswordId}>新密码</label>
                {newPasswordLength > 0 && (
                  <small className={newPasswordValid ? 'settings-length-ok' : 'muted'}>
                    {newPasswordValid
                      ? `已输入 ${newPasswordLength} 位 · 符合要求`
                      : newPasswordLength < newPasswordMinLength
                        ? `已输入 ${newPasswordLength} / ${newPasswordMinLength} 位`
                        : `已输入 ${newPasswordLength} 位`}
                  </small>
                )}
              </div>
              <div className="password-input">
                <input
                  id={newPasswordId}
                  name="newPassword"
                  type={showNew ? 'text' : 'password'}
                  required
                  {...newPasswordInputProps}
                  autoComplete="new-password"
                  placeholder="设置新密码"
                  aria-describedby={newPasswordHintId}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={showNew ? '隐藏新密码' : '显示新密码'}
                  aria-pressed={showNew}
                  onClick={() => setShowNew((v) => !v)}
                >
                  <Icon name={showNew ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </div>
              <small id={newPasswordHintId}>{newPasswordHint}</small>
            </div>
            <div className="settings-security-tip">
              <Icon name="shield" size={16} />
              <span>建议使用字母、数字与符号组合，不与其他平台共用同一密码。</span>
            </div>
            <div className="form-action-row">
              <button disabled={busy}>更新密码</button>
              <small>更新后将退出其他设备。</small>
            </div>
          </form>
        </section>
      </div>
      <section className="panel settings-sessions-panel">
        <div className="row settings-sessions-header">
          <div className="settings-sessions-title">
            <h2>设备会话</h2>
            {!loading && sessions.length > 0 && (
              <span className="badge">{sessions.length} 台有效设备</span>
            )}
          </div>
          <button
            className="outline"
            disabled={busy || (!loading && !error && otherSessionsCount === 0)}
            onClick={() => run(() => api('/auth/sessions/revoke-others', 'POST'))}
          >
            退出其他设备
          </button>
        </div>
        {loading && <Skeleton label="正在加载设备会话" />}
        {!loading && !error && sortedSessions.length === 0 && (
          <p className="muted">暂无设备会话记录。</p>
        )}
        {!loading && sortedSessions.length > 0 && (
          <div className="session-list">
            {sortedSessions.map((session) => (
              <div
                className={`row session${session.current ? ' is-current' : ''}`}
                key={session.id}
              >
                <span className="session-icon-box" aria-hidden="true">
                  <Icon name={isMobileAgent(session.userAgent) ? 'mobile' : 'laptop'} size={20} />
                </span>
                <span className="session-description">
                  <span className="session-headline">
                    <strong>{deviceName(session.userAgent)}</strong>
                    {session.current && <span className="badge green">当前设备</span>}
                    {session.authMethod && (
                      <span className="badge session-auth-badge">
                        {session.authMethod === 'WECHAT' ? '微信登录' : '密码登录'}
                      </span>
                    )}
                  </span>
                  <small>
                    最近活动 {date(session.lastSeenAt)} · 到期 {date(session.expiresAt)}（北京时间）
                  </small>
                </span>
                {!session.current && (
                  <button
                    className="text-button danger"
                    disabled={busy}
                    onClick={() => run(() => api(`/auth/sessions/${session.id}`, 'DELETE'))}
                  >
                    吊销会话
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="fine-print muted">仅展示当前账号的有效会话。</p>
      </section>
    </div>
  );
}
