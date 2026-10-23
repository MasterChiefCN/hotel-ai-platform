'use client';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import type {
  SessionView,
  UserView,
  VerificationChallenge,
} from '../../../../packages/contracts/src/identity';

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
  useEffect(() => {
    api<SessionView[]>('/auth/sessions')
      .then(setSessions)
      .catch((e) => setError(messageOf(e)));
  }, [user]);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice('操作成功');
      onRefresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel">
      <h2>账号安全与会话</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <p>
        用户名：{user.username} · 邮箱：{user.email ?? '未绑定'}
      </p>
      {!user.email && (
        <>
          <p className="muted">
            绑定邮箱需要平台已保存 SMTP
            配置。平台管理员可先保存配置、验证自己的邮箱，再开启全平台邮件验证。
          </p>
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
              });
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
        </>
      )}
      <h3>修改密码</h3>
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
          原密码
          <input name="currentPassword" type="password" required autoComplete="current-password" />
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
        </label>
        <button disabled={busy}>更新密码并退出其他设备</button>
      </form>
      <div className="row">
        <h3>有效设备会话</h3>
        <button
          className="outline"
          disabled={busy}
          onClick={() => run(() => api('/auth/sessions/revoke-others', 'POST'))}
        >
          退出其他设备
        </button>
      </div>
      {sessions.map((session) => (
        <div className="row session" key={session.id}>
          <span>
            <strong>{session.current ? '当前设备' : '其他设备'}</strong>
            <small>
              {session.userAgent ?? '未知浏览器'}
              <br />
              最近活动 {new Date(session.lastSeenAt).toLocaleString('zh-CN')} · 到期{' '}
              {new Date(session.expiresAt).toLocaleString('zh-CN')}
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
  );
}
