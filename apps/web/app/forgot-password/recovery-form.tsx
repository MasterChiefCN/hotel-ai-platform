'use client';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import {
  newPasswordHint,
  newPasswordInputProps,
  type AuthOptions,
  type RecoveryChallenge,
} from '../../../../packages/contracts/src/identity';
import {
  AuthPasswordToggle,
  AuthSplitShell,
  AuthSteps,
  PasswordChecklist,
  type AuthPillar,
} from '../auth-shell';
import { ErrorNotice, Icon } from '../ui';

const RECOVERY_PILLARS: readonly AuthPillar[] = [
  { title: '联系方式验证', description: '向已验证邮箱或手机号发送一次性验证码，10 分钟内有效' },
  { title: '旧设备自动失效', description: '重置密码成功后将立即吊销全部历史会话与待用凭证' },
  { title: '无法接收验证码', description: '可以改用已绑定的另一种联系方式找回密码' },
];

export default function RecoveryForm() {
  const idPrefix = useId();
  const [options, setOptions] = useState<AuthOptions>();
  const [contact, setContact] = useState('');
  const [chosenMethod, setChosenMethod] = useState<'EMAIL' | 'SMS'>();
  const [challenge, setChallenge] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState(false);
  const [revision, setRevision] = useState(0);
  const sms =
    chosenMethod === 'SMS' || (!chosenMethod && Boolean(options?.smsPasswordResetAvailable));
  const available = sms ? options?.smsPasswordResetAvailable : options?.passwordResetAvailable;
  const contactName = sms ? '手机号' : '邮箱';

  function chooseMethod(method: 'EMAIL' | 'SMS') {
    setChosenMethod(method);
    setContact('');
    setChallenge('');
    setCode('');
    setNotice('');
    setError('');
    setCooldown(0);
  }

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
      const result = await api<RecoveryChallenge>(
        '/auth/password/recovery',
        'POST',
        sms ? { phone: contact } : { email: contact },
      );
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
        ...(sms ? { method: 'SMS' } : {}),
      });
      setPassword('');
      setConfirm('');
      setCode('');
      setChallenge('');
      setShowNew(false);
      setShowConfirm(false);
      setNotice(result.message);
      setDone(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const emailId = `${idPrefix}-email`;
  const codeId = `${idPrefix}-code`;
  const newPwId = `${idPrefix}-new-password`;
  const confirmPwId = `${idPrefix}-confirm-password`;

  const steps = [
    {
      label: '验证绑定' + contactName,
      state: done || challenge ? 'done' : 'active',
    },
    {
      label: '设置新密码',
      state: done ? 'done' : challenge ? 'active' : 'pending',
    },
    {
      label: '完成重置',
      state: done ? 'done' : 'pending',
    },
  ] as const;

  return (
    <AuthSplitShell
      eyebrow="账号安全中心"
      headline="安全找回登录密码。"
      summary="通过已绑定并验证的手机号或邮箱核验身份。"
      pillars={RECOVERY_PILLARS}
    >
      <AuthSteps steps={steps} ariaLabel="找回密码进度" />

      <div className="auth-card-head">
        <h1>{done ? '密码已重置' : '找回密码'}</h1>
        <p className="auth-description">通过已绑定并验证的{contactName}重置密码。</p>
      </div>

      {error && (
        <ErrorNotice
          message={error}
          retry={!options ? () => setRevision((v) => v + 1) : undefined}
        />
      )}
      {notice && (
        <p className="auth-status-banner" role="status">
          {notice}
        </p>
      )}
      {!notice && options && !available && !done && (
        <p className="auth-info-banner" role="status">
          {sms ? '平台尚未配置短信找回，请联系管理员。' : '平台尚未配置邮件找回，请联系管理员。'}
        </p>
      )}

      {done ? (
        <div className="auth-done-card">
          <span className="auth-done-badge">
            <Icon name="check" size={14} /> 已生效
          </span>
          <p className="muted">旧设备登录凭证已全部失效，请使用刚设置的新密码重新登录。</p>
          <Link className="button full-width" href="/login">
            返回登录 <Icon name="arrow" size={17} />
          </Link>
        </div>
      ) : (
        <>
          {options?.smsPasswordResetAvailable && options.passwordResetAvailable && (
            <div className="auth-secondary-row" aria-label="找回密码方式">
              <button
                type="button"
                className="outline"
                disabled={busy || sms}
                onClick={() => chooseMethod('SMS')}
              >
                手机号找回
              </button>
              <button
                type="button"
                className="outline"
                disabled={busy || !sms}
                onClick={() => chooseMethod('EMAIL')}
              >
                邮箱找回
              </button>
            </div>
          )}
          <form onSubmit={submit}>
            <div className="auth-field">
              <label htmlFor={emailId}>已验证{contactName}</label>
              <input
                id={emailId}
                type={sms ? 'tel' : 'email'}
                autoComplete={sms ? 'tel' : 'email'}
                maxLength={sms ? 14 : 254}
                pattern={sms ? String.raw`(?:\+86)?1[3-9][0-9]{9}` : undefined}
                placeholder={'输入绑定的' + contactName}
                required
                value={contact}
                disabled={Boolean(challenge) || busy}
                onChange={(e) => setContact(e.target.value)}
              />
            </div>

            {challenge && (
              <>
                <div className="auth-field">
                  <label htmlFor={codeId}>{sms ? '短信' : '邮件'}验证码</label>
                  <input
                    id={codeId}
                    className="auth-code-input"
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="输入 6 位数字验证码"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    disabled={busy}
                  />
                </div>

                <div className="auth-field">
                  <label htmlFor={newPwId}>新密码</label>
                  <span className="password-input">
                    <input
                      id={newPwId}
                      type={showNew ? 'text' : 'password'}
                      autoComplete="new-password"
                      {...newPasswordInputProps}
                      placeholder="设置新密码"
                      aria-describedby="recovery-password-hint"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={busy}
                    />
                    <AuthPasswordToggle
                      visible={showNew}
                      showLabel="显示新密码"
                      hideLabel="隐藏新密码"
                      onToggle={() => setShowNew((v) => !v)}
                    />
                  </span>
                  <small id="recovery-password-hint">{newPasswordHint}</small>
                  <PasswordChecklist password={password} />
                </div>

                <div className="auth-field">
                  <label htmlFor={confirmPwId}>确认新密码</label>
                  <span className="password-input">
                    <input
                      id={confirmPwId}
                      type={showConfirm ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="再次输入新密码"
                      required
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      disabled={busy}
                    />
                    <AuthPasswordToggle
                      visible={showConfirm}
                      showLabel="显示确认密码"
                      hideLabel="隐藏确认密码"
                      onToggle={() => setShowConfirm((v) => !v)}
                    />
                  </span>
                </div>
              </>
            )}

            <button type="submit" disabled={busy || !available}>
              {busy ? '处理中…' : challenge ? '重置密码' : '发送重置验证码'}
            </button>

            {challenge && (
              <div className="auth-secondary-row">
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
                    setShowNew(false);
                    setShowConfirm(false);
                    setNotice('');
                    setError('');
                  }}
                >
                  更换{contactName}
                </button>
              </div>
            )}
          </form>

          <p className="auth-switch">
            <Link href="/login">返回登录</Link>
          </p>
          <p className="auth-note">
            验证码 10 分钟内有效。无法接收验证码时，可尝试另一种找回方式。
          </p>
        </>
      )}
    </AuthSplitShell>
  );
}
