'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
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
  const [setupToken, setSetupToken] = useState('');
  const [challenge, setChallenge] = useState<string>();
  const [needsEmail, setNeedsEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api<AuthOptions>('/auth/options')
      .then((value) => {
        setOptions(value);
        if (value.setupRequired && mode !== 'setup') router.replace('/setup');
      })
      .catch((e) => setError(messageOf(e)));
  }, [mode, router]);
  async function sendCode() {
    setBusy(true);
    setError('');
    try {
      const result = await api<VerificationChallenge>('/auth/register-code', 'POST', { email });
      setChallenge(result.verificationToken);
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
      if (mode === 'setup') await api('/auth/setup', 'POST', { username, password, setupToken });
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
      ? '初始化 Hotel AI 平台'
      : mode === 'register'
        ? '创建 Hotel AI 账号'
        : '登录 Hotel AI';
  return (
    <section className="auth">
      <p className="eyebrow">{mode === 'setup' ? '首次安装 · 网页向导' : '酒店智能运营平台'}</p>
      <h1>{title}</h1>
      {mode === 'setup' && options && !options.setupRequired ? (
        <>
          <p>平台已完成初始化。</p>
          <Link href="/login">前往登录</Link>
        </>
      ) : (
        <>
          <p>
            {mode === 'setup'
              ? '创建首位平台管理员。安装码保存在部署目录的 setup-code.txt，本地开发见 .env 中 SETUP_TOKEN。SMTP 可在后台按需配置。'
              : options?.emailVerificationRequired
                ? '平台已开启邮件验证，需验证邮箱。'
                : '使用用户名和密码即可开始，无需邮箱。'}
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          <form onSubmit={submit}>
            {mode === 'setup' && (
              <label>
                一次性安装码
                <input
                  value={setupToken}
                  onChange={(e) => setSetupToken(e.target.value)}
                  autoComplete="off"
                  required
                  minLength={64}
                  maxLength={64}
                />
              </label>
            )}
            <label>
              {mode === 'login' ? '用户名或邮箱' : '用户名'}
              <input
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setChallenge(undefined);
                }}
                autoComplete="username"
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
              <input
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (mode === 'login') setChallenge(undefined);
                }}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={mode === 'login' ? 1 : 12}
                maxLength={128}
                required
                disabled={mode === 'login' && Boolean(challenge)}
              />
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
                disabled={busy || !email}
                onClick={sendCode}
              >
                发送邮箱验证码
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
                  ? '创建平台管理员'
                  : mode === 'register'
                    ? '注册并进入工作空间'
                    : challenge
                      ? '验证并登录'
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
          {mode === 'register' ? (
            <Link href="/login">已有账号？前往登录</Link>
          ) : mode === 'login' ? (
            <Link href="/register">还没有账号？前往注册</Link>
          ) : null}
        </>
      )}
    </section>
  );
}
