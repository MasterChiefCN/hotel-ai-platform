'use client';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import { date, ErrorNotice, Icon, Skeleton } from '../ui';
import WechatAccount from './wechat-account';
import type {
  SessionView,
  UserView,
  VerificationChallenge,
} from '../../../../packages/contracts/src/identity';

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
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    api<SessionView[]>('/auth/sessions')
      .then(setSessions)
      .catch((e) => setError(messageOf(e)))
      .finally(() => setLoading(false));
  }, [user, revision]);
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
      <section className="panel">
        <h2>基本信息</h2>
        <dl className="account-details">
          <div>
            <dt>用户名</dt>
            <dd>{user.username}</dd>
          </div>
          <div>
            <dt>邮箱</dt>
            <dd>{user.email ?? '未绑定'}</dd>
          </div>
        </dl>
        <p className="muted fine-print">使用用户名或已验证邮箱登录。</p>
        {!user.email && (
          <details className="email-binding">
            <summary>绑定邮箱</summary>
            <p className="muted">平台启用邮件服务后，可在这里验证并绑定邮箱。</p>
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const result = await api<VerificationChallenge>('/auth/email/code', 'POST', {
                    email,
                    password,
                  });
                  setProof(result.verificationToken);
                  setNotice('邮件验证码已发送');
                }, '邮件验证码已发送');
              }}
            >
              <label>
                绑定邮箱
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setProof('');
                  }}
                />
              </label>
              <label>
                当前密码
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button disabled={busy}>发送绑定验证码</button>
            </form>
            {proof && (
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() =>
                    api('/auth/email/verify', 'POST', { verificationToken: proof, code }),
                  );
                }}
              >
                <label>
                  邮件验证码
                  <input
                    required
                    pattern="[0-9]{6}"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <button disabled={busy}>确认绑定邮箱</button>
              </form>
            )}
          </details>
        )}
      </section>
      <WechatAccount />
      <section className="panel">
        <h2>登录密码</h2>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            void run(async () => {
              await api('/auth/password', 'POST', {
                currentPassword: data.get('currentPassword'),
                newPassword: data.get('newPassword'),
              });
              form.reset();
            });
          }}
        >
          <label>
            当前密码
            <input
              name="currentPassword"
              type="password"
              required
              autoComplete="current-password"
            />
          </label>
          <label>
            新密码
            <input
              name="newPassword"
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
            />
            <small>新密码至少 12 位。</small>
          </label>
          <div className="form-action-row">
            <button disabled={busy}>更新密码</button>
            <small>更新后将退出其他设备。</small>
          </div>
        </form>
      </section>
      <section className="panel">
        <div className="row">
          <h2>设备会话</h2>
          <button
            className="outline"
            disabled={busy}
            onClick={() => run(() => api('/auth/sessions/revoke-others', 'POST'))}
          >
            退出其他设备
          </button>
        </div>
        {loading && <Skeleton label="正在加载设备会话" />}
        {!loading && !error && sessions.length === 0 && <p className="muted">暂无设备会话记录。</p>}
        {sessions.map((session) => (
          <div className="row session" key={session.id}>
            <Icon name="laptop" size={25} />
            <span className="session-description">
              <strong>{deviceName(session.userAgent)}</strong>
              {session.current && <span className="badge green">当前设备</span>}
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
        <p className="fine-print muted">仅展示当前账号的有效会话。</p>
      </section>
    </div>
  );
}
