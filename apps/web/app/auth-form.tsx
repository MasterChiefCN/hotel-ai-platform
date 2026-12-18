'use client';
import Link from 'next/link';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ErrorNotice, Icon } from './ui';
import WechatIcon from './wechat-icon';
import { hasPendingPlan } from './subscription-intent';
import {
  dashboardHome,
  peekGuestReturnTo,
  rememberGuestReturnTo,
  safeReturnTo,
  takeGuestReturnTo,
} from './guest-intent';
import {
  AuthPasswordToggle,
  AuthSplitShell,
  PasswordChecklist,
  UsernameStatusBadge,
} from './auth-shell';
import { api, messageOf } from '../../../packages/client/src';
import {
  newPasswordHint,
  newPasswordInputProps,
  usernameHint,
  type AuthOptions,
  type LoginResult,
  type VerificationChallenge,
} from '../../../packages/contracts/src/identity';

const SHELL_COPY = {
  setup: {
    eyebrow: '首次安装 · 平台初始化',
    headline: '初始化智宿AI 平台。',
    summary: '创建首位平台管理员账号，完成后即可管理模型渠道、套餐配置与团队使用。',
  },
  register: {
    eyebrow: '创建独立控制台账号',
    headline: '开启高效的酒店 AI 运营。',
    summary: '个人积分与订阅按账号独立持有，注册后可随时在「账号设置」绑定邮箱或微信。',
  },
  login: {
    eyebrow: '为酒店管理者与从业者打造',
    headline: '让酒店经营，多一种可能。',
    summary: '一个账号统一管理酒店档案、AI 创作素材库与订阅积分。',
  },
} as const;

export default function AuthForm({
  mode,
  embedded = false,
  switcher,
  wechatHref = '/login/wechat',
}: {
  mode: 'login' | 'register' | 'setup';
  embedded?: boolean;
  switcher?: ReactNode;
  wechatHref?: string;
}) {
  const router = useRouter();
  const idPrefix = useId();
  const [options, setOptions] = useState<AuthOptions>();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [revision, setRevision] = useState(0);
  const [pendingPlan, setPendingPlan] = useState(false);
  const [returnTo, setReturnTo] = useState<string>();

  useEffect(() => {
    if (mode === 'login' || mode === 'register') {
      setPendingPlan(hasPendingPlan());
      const param = new URLSearchParams(window.location.search).get('returnTo');
      if (param) {
        const safe = safeReturnTo(param);
        setReturnTo(safe);
        rememberGuestReturnTo(safe);
      } else {
        setReturnTo(peekGuestReturnTo());
      }
    }
  }, [mode]);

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
        if (
          value.setupRequired &&
          mode !== 'setup' &&
          (!embedded || new URLSearchParams(window.location.search).has('auth'))
        )
          router.replace('/setup');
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
      else await api<LoginResult>('/auth/login', 'POST', { identifier: username, password });
      const savedReturnTo = takeGuestReturnTo();
      router.replace(
        mode === 'setup'
          ? dashboardHome
          : hasPendingPlan()
            ? '/dashboard/billing'
            : safeReturnTo(returnTo ?? savedReturnTo),
      );
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode === 'setup' ? '欢迎使用智宿AI' : mode === 'register' ? '创建你的账号' : '欢迎回来';
  const shellCopy = SHELL_COPY[mode];
  const usernameId = `${idPrefix}-username`;
  const passwordId = `${idPrefix}-password`;
  const emailId = `${idPrefix}-email`;
  const codeId = `${idPrefix}-code`;

  const fields = (
    <>
      {switcher}
      <div className={embedded ? 'sr-only' : 'auth-card-head'}>
        {mode === 'setup' && <span className="auth-card-eyebrow neutral">首次安装</span>}
        {embedded ? <h2>{title}</h2> : <h1>{title}</h1>}
        {mode === 'setup' && options && !options.setupRequired ? (
          <p className="auth-description">平台已完成初始化，请直接登录后台或控制台。</p>
        ) : (
          <p className="auth-description">
            {mode === 'setup'
              ? '创建首位平台管理员，完成平台初始化。'
              : mode === 'register'
                ? '开始探索酒店经营的新方式。'
                : '登录智宿AI，进入你的控制台。'}
          </p>
        )}
      </div>

      {embedded && options?.setupRequired ? (
        <Link className="button full-width" href="/setup">
          初始化智宿AI
        </Link>
      ) : mode === 'setup' && options && !options.setupRequired ? (
        <Link className="button full-width" href="/login">
          前往登录 <Icon name="arrow" size={17} />
        </Link>
      ) : (
        <>
          {pendingPlan && (
            <div className="auth-intent-banner">
              <Icon name="card" size={16} />
              <span>已选定订阅套餐 · 完成后将自动继续确认订单</span>
            </div>
          )}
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
          <form onSubmit={submit}>
            <div className="auth-field">
              <div className="auth-field-head">
                <label htmlFor={usernameId}>{mode === 'login' ? '用户名或邮箱' : '用户名'}</label>
                {mode !== 'login' && <UsernameStatusBadge value={username} />}
              </div>
              <input
                id={usernameId}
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
                aria-describedby={mode === 'login' ? undefined : 'auth-username-hint'}
              />
              {mode !== 'login' && <small id="auth-username-hint">{usernameHint}</small>}
            </div>

            <div className="auth-field">
              <div className="auth-field-head">
                <label htmlFor={passwordId}>密码</label>
                {mode === 'login' && (
                  <Link className="auth-inline-link" href="/forgot-password">
                    忘记密码？
                  </Link>
                )}
              </div>
              <span className="password-input">
                <input
                  id={passwordId}
                  type={visible ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (mode === 'login') setChallenge(undefined);
                  }}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  {...(mode === 'login' ? { maxLength: 128 } : newPasswordInputProps)}
                  required
                  placeholder={mode === 'login' ? '输入密码' : '设置密码'}
                  aria-describedby={mode === 'login' ? undefined : 'auth-password-hint'}
                />
                <AuthPasswordToggle visible={visible} onToggle={() => setVisible((v) => !v)} />
              </span>
              {mode !== 'login' && <small id="auth-password-hint">{newPasswordHint}</small>}
              {mode !== 'login' && <PasswordChecklist password={password} />}
            </div>

            {mode === 'register' && options?.emailVerificationRequired && (
              <div className="auth-email-group">
                <div className="auth-field">
                  <label htmlFor={emailId}>邮箱</label>
                  <div className="auth-email-row">
                    <input
                      id={emailId}
                      type="email"
                      autoComplete="email"
                      placeholder="name@hotel.com"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setChallenge(undefined);
                      }}
                      required
                    />
                    <button
                      type="button"
                      className="outline auth-email-send"
                      disabled={busy || !email || cooldown > 0}
                      onClick={sendCode}
                    >
                      {cooldown ? `${cooldown} 秒后重新发送` : '发送邮箱验证码'}
                    </button>
                  </div>
                </div>
                <div className="auth-field">
                  <label htmlFor={codeId}>邮件验证码</label>
                  <input
                    id={codeId}
                    className="auth-code-input"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    autoComplete="one-time-code"
                    placeholder="输入 6 位数字验证码"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    required
                  />
                </div>
              </div>
            )}

            <div className="auth-submit-group">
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
                      : '登录'}
              </button>
              {mode === 'register' && options?.emailVerificationRequired && !challenge && (
                <p className="auth-submit-hint">请先发送并填写 6 位邮箱验证码</p>
              )}
            </div>
          </form>

          {embedded && options && !options.wechatLoginAvailable && (
            <button type="button" className="home-wechat-unavailable" disabled>
              <WechatIcon /> 微信登录 <span>未启用</span>
            </button>
          )}
          {(mode === 'login' || mode === 'register') && options?.wechatLoginAvailable && (
            <div className="wechat-login-entry">
              <p className="auth-divider">{mode === 'login' ? '其他登录方式' : '或使用微信'}</p>
              <Link
                className="button outline wechat-button"
                href={wechatHref}
                scroll={!embedded}
                onClick={() => {
                  if (returnTo) rememberGuestReturnTo(returnTo);
                }}
              >
                <WechatIcon /> {mode === 'login' ? '微信登录' : '微信扫码注册 / 登录'}
              </Link>
              <p className="fine-print muted">
                {mode === 'login'
                  ? '首次微信登录需关联平台账号'
                  : '扫码后可选择关联已有账号或新建账号'}
              </p>
            </div>
          )}

          {embedded ? null : mode === 'register' ? (
            <p className="auth-switch">
              已有账号？{' '}
              <Link href={returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login'}>
                登录
              </Link>
            </p>
          ) : mode === 'login' ? (
            <p className="auth-switch">
              还没有账号？{' '}
              <Link
                href={returnTo ? `/register?returnTo=${encodeURIComponent(returnTo)}` : '/register'}
              >
                创建账号
              </Link>
            </p>
          ) : null}

          {!embedded && (mode === 'login' || mode === 'register') && options?.guestModeEnabled && (
            <p className="auth-guest-entry">
              <Link href={returnTo ?? dashboardHome}>暂不登录，以游客身份浏览控制台 →</Link>
            </p>
          )}

          {!embedded && mode !== 'login' && (
            <p className="auth-note">
              {mode === 'setup'
                ? '初始化完成后，此入口将自动关闭。'
                : options?.emailVerificationRequired
                  ? '平台已开启邮件验证，请验证邮箱后继续。'
                  : '默认无需邮箱，创建账号即可进入控制台。'}
            </p>
          )}
        </>
      )}
    </>
  );
  return embedded ? (
    <div className="auth home-auth">{fields}</div>
  ) : (
    <AuthSplitShell
      eyebrow={shellCopy.eyebrow}
      headline={shellCopy.headline}
      summary={shellCopy.summary}
    >
      {fields}
    </AuthSplitShell>
  );
}
