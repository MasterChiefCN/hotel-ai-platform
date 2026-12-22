'use client';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ErrorNotice, Icon } from './ui';
import WechatIcon from './wechat-icon';
import { emptyPhoneProof, PhoneVerificationFields } from './phone-verification';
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
  type PhoneChallengeView,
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

const loginIdentifiers = {
  PHONE: '手机号或用户名',
  EMAIL: '邮箱或用户名',
  USERNAME: '用户名',
} as const;

function FieldRulesHint({ id, label, rules }: { id: string; label: string; rules: string }) {
  const area = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !area.current?.contains(event.target)) setOpen(false);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [open]);

  return (
    <span
      ref={area}
      className="auth-field-help"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse' && !area.current?.querySelector(':focus-visible'))
          setOpen(false);
      }}
    >
      <button
        type="button"
        className="text-button auth-field-help-button"
        aria-label={label}
        aria-describedby={id}
        aria-controls={id}
        aria-expanded={open}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">!</span>
      </button>
      <span id={id} role="tooltip" className="auth-field-tooltip" hidden={!open}>
        {rules}
      </span>
    </span>
  );
}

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
  const [phoneProof, setPhoneProof] = useState(emptyPhoneProof);
  const [chosenMethod, setChosenMethod] = useState<'PHONE' | 'EMAIL'>();
  const [chosenLoginMethod, setChosenLoginMethod] = useState<'PHONE' | 'EMAIL'>();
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
  const registration = options?.registration;
  const phoneLogin = options?.loginMethods?.PHONE ?? false;
  const emailLogin = options?.loginMethods?.EMAIL ?? true;
  const loginMethod =
    phoneLogin && (!emailLogin || chosenLoginMethod !== 'EMAIL')
      ? 'PHONE'
      : emailLogin
        ? 'EMAIL'
        : 'USERNAME';
  const method =
    chosenMethod && registration?.[chosenMethod].enabled
      ? chosenMethod
      : registration?.PHONE.enabled
        ? 'PHONE'
        : 'EMAIL';
  const allowForm = mode !== 'register' || !registration || registration[method].enabled;
  const needsEmail =
    mode === 'register' && (registration?.[method].email ?? options?.emailVerificationRequired);
  const needsPhone = mode === 'register' && registration?.[method].phone;
  const showWechat =
    mode === 'register'
      ? (registration?.WECHAT.enabled ?? options?.wechatLoginAvailable)
      : mode === 'login' && options?.wechatLoginAvailable;

  function chooseMethod(value: 'PHONE' | 'EMAIL') {
    setChosenMethod(value);
    setChallenge(undefined);
    setCode('');
    setPhoneProof(emptyPhoneProof);
    setNotice('');
    setError('');
  }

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
      const result = await api<VerificationChallenge>('/auth/register-code', 'POST', {
        email,
        method,
      });
      setChallenge(result.verificationToken);
      setCooldown(60);
      setNotice('验证码已发送，10 分钟内有效。重新发送需等待 60 秒。');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function sendPhoneCode(phone: string) {
    setBusy(true);
    setError('');
    try {
      const result = await api<PhoneChallengeView>('/auth/register-code', 'POST', {
        phone,
        method,
      });
      setNotice('短信验证码已提交发送，10 分钟内有效。');
      return result.verificationToken;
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
          method,
          ...(needsEmail ? { email, verificationToken: challenge, code } : {}),
          ...(needsPhone ? phoneProof : {}),
        });
      else
        await api<LoginResult>('/auth/login', 'POST', {
          identifier: username,
          password,
          method: loginMethod,
        });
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
  const usernameHintId = `${usernameId}-hint`;
  const passwordId = `${idPrefix}-password`;
  const passwordHintId = `${passwordId}-hint`;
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
          {!allowForm && !showWechat && (
            <p className="auth-info-banner" role="status">
              暂不开放注册，已有账号可以继续登录。
            </p>
          )}
          {allowForm && (
            <form
              className={mode === 'register' ? 'auth-register-form' : undefined}
              onSubmit={submit}
            >
              {needsPhone && (
                <PhoneVerificationFields
                  key={method}
                  value={phoneProof}
                  onChange={setPhoneProof}
                  onSend={sendPhoneCode}
                  busy={busy}
                  compact
                />
              )}
              <div className="auth-field">
                <div
                  className={
                    mode === 'register'
                      ? 'auth-field-head auth-register-field-head'
                      : 'auth-field-head'
                  }
                >
                  {mode === 'register' ? (
                    <div className="auth-register-field-label">
                      <label htmlFor={usernameId}>用户名</label>
                      <FieldRulesHint
                        id={usernameHintId}
                        label="查看用户名要求"
                        rules={usernameHint}
                      />
                    </div>
                  ) : (
                    <label htmlFor={usernameId}>
                      {mode === 'login' ? loginIdentifiers[loginMethod] : '用户名'}
                    </label>
                  )}
                  {mode === 'setup' && <UsernameStatusBadge value={username} />}
                </div>
                <input
                  id={usernameId}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    setChallenge(undefined);
                  }}
                  autoComplete="username"
                  placeholder={
                    mode === 'login' ? `输入${loginIdentifiers[loginMethod]}` : '设置用户名'
                  }
                  required
                  pattern={mode === 'login' ? undefined : '[a-zA-Z][a-zA-Z0-9_]{2,31}'}
                  maxLength={mode === 'login' ? 254 : 32}
                  aria-describedby={mode === 'login' ? undefined : usernameHintId}
                />
                {mode === 'setup' && <small id={usernameHintId}>{usernameHint}</small>}
              </div>

              <div className="auth-field">
                <div
                  className={
                    mode === 'register'
                      ? 'auth-field-head auth-register-field-head'
                      : 'auth-field-head'
                  }
                >
                  {mode === 'register' ? (
                    <div className="auth-register-field-label">
                      <label htmlFor={passwordId}>密码</label>
                      <FieldRulesHint
                        id={passwordHintId}
                        label="查看密码要求"
                        rules={newPasswordHint}
                      />
                    </div>
                  ) : (
                    <label htmlFor={passwordId}>密码</label>
                  )}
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
                    aria-describedby={mode === 'login' ? undefined : passwordHintId}
                  />
                  <AuthPasswordToggle visible={visible} onToggle={() => setVisible((v) => !v)} />
                </span>
                {mode === 'setup' && (
                  <>
                    <small id={passwordHintId}>{newPasswordHint}</small>
                    <PasswordChecklist password={password} />
                  </>
                )}
              </div>

              {needsEmail && (
                <div className="auth-email-group">
                  <div className="auth-field">
                    <label htmlFor={emailId}>邮箱</label>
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
                  </div>
                  <div className="auth-field">
                    <label htmlFor={codeId}>邮件验证码</label>
                    <div className="auth-email-row">
                      <input
                        id={codeId}
                        className="auth-code-input"
                        inputMode="numeric"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        autoComplete="one-time-code"
                        placeholder="6 位验证码"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="outline auth-email-send"
                        disabled={busy || !email || cooldown > 0}
                        onClick={sendCode}
                      >
                        {cooldown ? `${cooldown} 秒后重发` : '发送邮箱验证码'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="auth-submit-group">
                <button
                  type="submit"
                  disabled={
                    busy ||
                    !options ||
                    (needsEmail && !challenge) ||
                    (needsPhone && !phoneProof.phoneVerificationToken)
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
              </div>
            </form>
          )}

          {mode === 'login' && phoneLogin && emailLogin && (
            <p className="auth-login-switch">
              <button
                type="button"
                className="text-button auth-inline-link"
                disabled={busy}
                onClick={() => {
                  setChosenLoginMethod(loginMethod === 'PHONE' ? 'EMAIL' : 'PHONE');
                  setUsername('');
                  setPassword('');
                  setVisible(false);
                  setError('');
                }}
              >
                {loginMethod === 'PHONE' ? '使用邮箱登录' : '使用手机号登录'}
              </button>
            </p>
          )}

          {embedded && mode === 'login' && options && !options.wechatLoginAvailable && (
            <button type="button" className="home-wechat-unavailable" disabled>
              <WechatIcon /> 微信登录 <span>未启用</span>
            </button>
          )}
          {(showWechat ||
            (mode === 'register' &&
              (method === 'PHONE'
                ? registration?.EMAIL.enabled
                : registration?.PHONE.enabled))) && (
            <div
              className={mode === 'register' ? 'auth-register-alternatives' : 'wechat-login-entry'}
              role={mode === 'register' ? 'group' : undefined}
              aria-label={mode === 'register' ? '其他注册方式' : undefined}
            >
              {mode === 'register' ? (
                <span>其他注册方式</span>
              ) : (
                <p className="auth-divider">其他登录方式</p>
              )}
              {showWechat && (
                <Link
                  className={
                    mode === 'register' ? 'auth-inline-link' : 'button outline wechat-button'
                  }
                  href={wechatHref}
                  scroll={!embedded}
                  onClick={() => {
                    if (returnTo) rememberGuestReturnTo(returnTo);
                  }}
                >
                  <WechatIcon /> {mode === 'login' ? '微信登录' : '微信扫码注册'}
                </Link>
              )}
              {mode === 'register' && method === 'PHONE' && registration?.EMAIL.enabled && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => chooseMethod('EMAIL')}
                >
                  邮箱注册
                </button>
              )}
              {mode === 'register' && method === 'EMAIL' && registration?.PHONE.enabled && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => chooseMethod('PHONE')}
                >
                  手机号注册
                </button>
              )}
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

          {!embedded && mode === 'setup' && (
            <p className="auth-note">初始化完成后，此入口将自动关闭。</p>
          )}
        </>
      )}
    </>
  );
  return embedded ? (
    <div className={mode === 'register' ? 'auth home-auth home-auth-register' : 'auth home-auth'}>
      {fields}
    </div>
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
