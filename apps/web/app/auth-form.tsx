'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ErrorNotice, Icon } from './ui';
import WechatIcon from './wechat-icon';
import { api, messageOf } from '../../../packages/client/src';
import type {
  AuthOptions,
  LoginResult,
  VerificationChallenge,
} from '../../../packages/contracts/src/identity';

export default function AuthForm({ mode }: { mode: 'login' | 'register' | 'setup' }) {
  const router = useRouter();
  const [options, setOptions] = useState<AuthOptions>();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string>();
  const [needsEmail, setNeedsEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  useEffect(() => {
    api<AuthOptions>('/auth/options')
      .then((value) => {
        setOptions(value);
        setError('');
        if (value.setupRequired && mode !== 'setup') router.replace('/setup');
      })
      .catch((e) => setError(messageOf(e)));
  }, [mode, router, revision]);
  async function sendCode() {
    setBusy(true);
    setError('');
    try {
      const result = await api<VerificationChallenge>('/auth/register-code', 'POST', { email });
      setChallenge(result.verificationToken);
      setCooldown(60);
      setNotice('验证码已发送，10 分钟内有效。重新发送需等待 60 秒。');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'setup') await api('/auth/setup', 'POST', { username, password });
      else if (mode === 'register')
        await api('/auth/register', 'POST', {
          username,
          password,
          ...(options?.emailVerificationRequired
            ? { email, verificationToken: challenge, code }
            : {}),
        });
      else {
        const result = challenge
          ? await api<LoginResult>('/auth/login/verify', 'POST', {
              verificationToken: challenge,
              code,
            })
          : await api<LoginResult>('/auth/login', 'POST', {
              identifier: username,
              password,
              ...(needsEmail ? { email } : {}),
            });
        if ('requiresEmailVerification' in result) {
          setNeedsEmail(result.requiresEmail);
          setChallenge(result.verificationToken);
          setNotice(
            result.requiresEmail
              ? '平台已开启邮箱验证，请补绑邮箱后继续。'
              : `验证码已发送至 ${result.email}，输入验证码完成登录。`,
          );
          return;
        }
      }
      router.replace('/dashboard');
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const title =
    mode === 'setup'
      ? '欢迎使用智宿AI'
      : mode === 'register'
        ? '创建你的账号'
        : challenge
          ? '验证你的邮箱'
          : '欢迎回来';
  return (
    <section className="auth">
      {mode === 'setup' && <p className="eyebrow">首次安装</p>}
      <h1>{title}</h1>
      {mode === 'setup' && options && !options.setupRequired ? (
        <>
          <p>平台已完成初始化。</p>
          <Link href="/login">前往登录</Link>
        </>
      ) : (
        <>
          <p className="auth-description">
            {mode === 'setup'
              ? '创建首位平台管理员，完成平台初始化。'
              : mode === 'register'
                ? '开始探索酒店经营的新方式。'
                : '登录智宿AI，进入你的控制台。'}
          </p>
          {error && (
            <ErrorNotice
              message={error}
              retry={!options ? () => setRevision((v) => v + 1) : undefined}
            />
          )}
          {notice && <p role="status">{notice}</p>}
          <form onSubmit={submit}>
            <label>
              {mode === 'login' ? '用户名或邮箱' : '用户名'}
              <input
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setChallenge(undefined);
                }}
                autoComplete="username"
                placeholder={mode === 'login' ? '输入用户名或邮箱' : '设置用户名'}
                required
                pattern={mode === 'login' ? undefined : '[a-zA-Z][a-zA-Z0-9_]{2,31}'}
                maxLength={mode === 'login' ? 254 : 32}
                disabled={mode === 'login' && Boolean(challenge)}
              />
            </label>
            {mode !== 'login' && (
              <small>3–32 位，英文字母开头，可含数字、下划线，不区分大小写。</small>
            )}
            <label>
              密码
              <span className="password-input">
                <input
                  type={visible ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (mode === 'login') setChallenge(undefined);
                  }}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={mode === 'login' ? 1 : 12}
                  maxLength={128}
                  required
                  placeholder={mode === 'login' ? '输入密码' : '至少 12 位'}
                  disabled={mode === 'login' && Boolean(challenge)}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={visible ? '隐藏密码' : '显示密码'}
                  aria-pressed={visible}
                  onClick={() => setVisible(!visible)}
                >
                  <Icon name="eye" size={20} />
                </button>
              </span>
            </label>
            {mode !== 'login' && <small>至少 12 位，建议使用密码管理器生成。</small>}
            {((mode === 'register' && options?.emailVerificationRequired) || needsEmail) && (
              <label>
                邮箱
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setChallenge(undefined);
                  }}
                  required
                />
              </label>
            )}
            {mode === 'register' && options?.emailVerificationRequired && (
              <button
                type="button"
                className="outline"
                disabled={busy || !email || cooldown > 0}
                onClick={sendCode}
              >
                {cooldown ? `${cooldown} 秒后重新发送` : '发送邮箱验证码'}
              </button>
            )}
            {(challenge || (mode === 'register' && options?.emailVerificationRequired)) && (
              <label>
                邮件验证码
                <input
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
              </label>
            )}
            <button
              type="submit"
              disabled={
                busy ||
                !options ||
                (mode === 'register' && options.emailVerificationRequired && !challenge)
              }
            >
              {busy
                ? '处理中…'
                : mode === 'setup'
                  ? '创建管理员并进入控制台'
                  : mode === 'register'
                    ? '注册并进入控制台'
                    : challenge
                      ? '验证并进入控制台'
                      : '登录'}
            </button>
            {mode === 'login' && challenge && (
              <button
                type="button"
                className="outline"
                onClick={() => {
                  setChallenge(undefined);
                  setCode('');
                  setNotice('');
                }}
              >
                重新输入账号 / 获取验证码
              </button>
            )}
          </form>
          {mode === 'login' && (
            <p className="auth-recovery">
              <Link href="/forgot-password">忘记密码？</Link>
            </p>
          )}
          {mode === 'login' && options?.wechatLoginAvailable && !challenge && (
            <div className="wechat-login-entry">
              <p className="auth-divider">其他登录方式</p>
              <Link className="button outline wechat-button" href="/login/wechat">
                <WechatIcon /> 微信登录
              </Link>
              <p className="fine-print muted">首次微信登录需关联平台账号</p>
            </div>
          )}
          {mode === 'register' ? (
            <p className="auth-switch">
              已有账号？ <Link href="/login">登录</Link>
            </p>
          ) : mode === 'login' ? (
            <p className="auth-switch">
              还没有账号？ <Link href="/register">创建账号</Link>
            </p>
          ) : null}
          <p className="auth-note">
            {mode === 'setup'
              ? '初始化完成后，此入口将自动关闭。'
              : options?.emailVerificationRequired
                ? '平台已开启邮件验证，请验证邮箱后继续。'
                : mode === 'register'
                  ? '默认无需邮箱，创建账号即可进入控制台。'
                  : '登录成功后，将自动进入控制台。'}
          </p>
        </>
      )}
    </section>
  );
}
