'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import {
  newPasswordHint,
  newPasswordInputProps,
  type AuthOptions,
  type RecoveryChallenge,
} from '../../../../packages/contracts/src/identity';
import { ErrorNotice } from '../ui';

export default function RecoveryForm() {
  const [options, setOptions] = useState<AuthOptions>();
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    api<AuthOptions>('/auth/options')
      .then((value) => {
        setOptions(value);
        setError('');
      })
      .catch((e) => setError(messageOf(e)));
  }, [revision]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function sendCode() {
    setBusy(true);
    setError('');
    try {
      const result = await api<RecoveryChallenge>('/auth/password/recovery', 'POST', { email });
      setChallenge(result.verificationToken);
      setCode('');
      setCooldown(60);
      setNotice(result.message);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!challenge) return sendCode();
    if (password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<{ message: string }>('/auth/password/reset', 'POST', {
        verificationToken: challenge,
        code,
        newPassword: password,
        confirmPassword: confirm,
      });
      setPassword('');
      setConfirm('');
      setCode('');
      setChallenge('');
      setNotice(result.message);
      setDone(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="auth">
      <h1>{done ? '密码已重置' : '找回密码'}</h1>
      <p className="auth-description">通过已绑定并验证的邮箱重置密码。</p>
      {error && (
        <ErrorNotice
          message={error}
          retry={!options ? () => setRevision((v) => v + 1) : undefined}
        />
      )}
      {notice && <p role="status">{notice}</p>}
      {options && !options.passwordResetAvailable && !done && (
        <p role="status">平台尚未配置邮件找回，请联系管理员。</p>
      )}
      {!done && (
        <form onSubmit={submit}>
          <label>
            已验证邮箱
            <input
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              value={email}
              disabled={Boolean(challenge) || busy}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {challenge && (
            <>
              <label>
                邮件验证码
                <input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={busy}
                />
              </label>
              <label>
                新密码
                <input
                  type="password"
                  autoComplete="new-password"
                  {...newPasswordInputProps}
                  aria-describedby="recovery-password-hint"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                />
              </label>
              <small id="recovery-password-hint">{newPasswordHint}</small>
              <label>
                确认新密码
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  disabled={busy}
                />
              </label>
            </>
          )}
          <button type="submit" disabled={busy || !options?.passwordResetAvailable}>
            {busy ? '处理中…' : challenge ? '重置密码' : '发送重置验证码'}
          </button>
          {challenge && (
            <>
              <button
                type="button"
                className="outline"
                onClick={sendCode}
                disabled={busy || cooldown > 0}
              >
                {cooldown ? `${cooldown} 秒后重新发送` : '重新发送验证码'}
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => {
                  setChallenge('');
                  setCode('');
                  setPassword('');
                  setConfirm('');
                  setNotice('');
                  setError('');
                }}
              >
                更换邮箱
              </button>
            </>
          )}
        </form>
      )}
      <p className="auth-switch">
        <Link href="/login">返回登录</Link>
      </p>
      {!done && (
        <p className="auth-note">验证码 10 分钟内有效。未绑定验证邮箱或无法收信，请联系管理员。</p>
      )}
    </section>
  );
}
