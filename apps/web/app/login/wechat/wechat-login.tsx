'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  WechatFlowView,
  WechatQr,
  WechatResult,
} from '../../../../../packages/contracts/src/social-login';
import type {
  UserView,
  VerificationChallenge,
} from '../../../../../packages/contracts/src/identity';
import { ErrorNotice, Skeleton } from '../../ui';
import WechatIcon from '../../wechat-icon';

type Initial = { flow: WechatFlowView; qr?: WechatQr; username?: string; error?: string };
export default function WechatLogin() {
  const initial = useRef<Promise<Initial> | null>(null);
  const bindIntent = useRef(false);
  const [flow, setFlow] = useState<WechatFlowView>();
  const [qr, setQr] = useState<WechatQr>();
  const [mode, setMode] = useState<'link' | 'register'>('link');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (!initial.current)
      initial.current = (async () => {
        const url = new URL(window.location.href);
        bindIntent.current = url.searchParams.get('bind') === '1';
        const ticket = new URLSearchParams(url.hash.slice(1)).get('test');
        if (ticket) window.history.replaceState(null, '', url.pathname);
        let nextQr: WechatQr | undefined;
        if (ticket) nextQr = await api<WechatQr>('/auth/wechat/test/claim', 'POST', { ticket });
        else if (url.searchParams.has('error')) {
          const failed = await api<WechatFlowView>('/auth/wechat/flow').catch(() => undefined);
          const message = '微信授权未完成，请重新扫码或使用账号登录。';
          if (failed)
            return {
              flow: failed,
              error:
                failed.purpose === 'TEST'
                  ? '扫码验证未完成，请返回管理后台重新发起测试。'
                  : message,
            };
          throw new Error(message);
        } else if (url.searchParams.get('bind') === '1')
          nextQr = await api<WechatQr>('/auth/wechat/bind/start', 'POST');
        else {
          const prior = await api<WechatFlowView>('/auth/wechat/flow').catch(() => undefined);
          if (prior?.purpose === 'TEST' && prior.state !== 'DONE')
            return { flow: prior, error: '测试页面已刷新或失效，请返回管理后台重新发起扫码验证。' };
          if (prior && ['IDENTIFIED', 'EMAIL', 'DONE'].includes(prior.state)) {
            const me = prior.purpose === 'BIND' ? await api<UserView>('/auth/me') : undefined;
            return {
              flow: { ...prior, state: prior.state === 'EMAIL' ? 'IDENTIFIED' : prior.state },
              username: me?.username,
            };
          }
          nextQr = await api<WechatQr>('/auth/wechat/start', 'POST');
        }
        const nextFlow = await api<WechatFlowView>('/auth/wechat/flow');
        const me = nextFlow.purpose === 'BIND' ? await api<UserView>('/auth/me') : undefined;
        return { flow: nextFlow, qr: nextQr, username: me?.username };
      })();
    let active = true;
    void initial.current
      .then((value) => {
        if (!active) return;
        setFlow(value.flow);
        setQr(value.qr);
        if (value.error) setError(value.error);
        if (value.username) setUsername(value.username);
        if (value.flow.email) setEmail(value.flow.email);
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
  }, []);
  useEffect(() => {
    if (!flow || flow.state === 'DONE') return;
    const timer = setTimeout(
      () => {
        setQr(undefined);
        setError('本次微信认证已过期，请重新扫码。');
      },
      Math.max(0, new Date(flow.expiresAt).getTime() - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [flow]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function retry() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await api<WechatQr>(
        flow?.purpose === 'BIND' || bindIntent.current
          ? '/auth/wechat/bind/start'
          : '/auth/wechat/start',
        'POST',
      );
      setQr(next);
      setFlow(await api<WechatFlowView>('/auth/wechat/flow'));
      setChallenge(undefined);
      setCode('');
      setPassword('');
      window.history.replaceState(null, '', '/login/wechat');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    try {
      await api('/auth/wechat/cancel', 'POST');
      window.location.assign(
        flow?.purpose === 'BIND' || bindIntent.current ? '/dashboard/settings' : '/login',
      );
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  async function sendRegistrationCode() {
    setBusy(true);
    setError('');
    try {
      const result = await api<VerificationChallenge>('/auth/wechat/register-code', 'POST', {
        email,
      });
      setChallenge(result.verificationToken);
      setCooldown(60);
      setNotice('验证码已发送，10 分钟内有效。');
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
    setNotice('');
    try {
      const result =
        flow?.state === 'EMAIL' && challenge
          ? await api<WechatResult>('/auth/wechat/verify', 'POST', {
              verificationToken: challenge,
              code,
            })
          : flow?.linked
            ? await api<WechatResult>('/auth/wechat/login', 'POST', {
                ...(flow.needsEmail ? { password, email } : {}),
              })
            : mode === 'register'
              ? await api<WechatResult>('/auth/wechat/register', 'POST', {
                  username,
                  password,
                  ...(flow?.emailRequired ? { email, verificationToken: challenge, code } : {}),
                })
              : await api<WechatResult>('/auth/wechat/link', 'POST', {
                  identifier: username,
                  password,
                  ...(flow?.emailRequired && email ? { email } : {}),
                });
      if ('requiresEmailVerification' in result) {
        setChallenge(result.verificationToken);
        setCode('');
        setPassword('');
        setCooldown(60);
        setFlow(await api<WechatFlowView>('/auth/wechat/flow'));
        setNotice(`验证码已发送至 ${result.email}，完成验证后继续。`);
      } else
        window.location.assign(flow?.purpose === 'BIND' ? '/dashboard/settings' : '/dashboard');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const emailStep = flow?.state === 'EMAIL';
  const linking = Boolean(flow && !flow.linked && ['IDENTIFIED', 'EMAIL'].includes(flow.state));
  const src = qr
    ? `https://open.weixin.qq.com/connect/qrconnect?${new URLSearchParams({ appid: qr.appId, scope: 'snsapi_login', redirect_uri: qr.callbackUrl, state: qr.state, login_type: 'jssdk', self_redirect: 'false', style: 'black' })}`
    : undefined;
  return (
    <section className={`auth wechat-auth ${linking ? 'wechat-link-page' : ''}`}>
      <h1>
        {linking ? '关联你的平台账号' : emailStep || flow?.linked ? '验证你的邮箱' : '微信登录'}
      </h1>
      <p className="auth-description">
        {linking
          ? '微信认证已完成，请选择要关联的智宿AI账号。'
          : '使用微信扫码，确认后继续登录智宿AI。'}
      </p>
      {loading && <Skeleton label="正在准备微信认证" />}
      {error && <ErrorNotice message={error} />}
      {notice && <p role="status">{notice}</p>}
      {!loading && flow?.purpose === 'TEST' && flow.state === 'DONE' ? (
        <div className="wechat-result" role="status">
          <h2>扫码验证通过</h2>
          <p>请返回管理后台启用微信登录。</p>
          <p className="muted">本次验证没有建立平台登录会话或账号关联。</p>
        </div>
      ) : null}
      {!loading && flow?.state === 'DONE' && flow.purpose !== 'TEST' && (
        <Link className="button" href="/dashboard">
          进入控制台
        </Link>
      )}
      {qr && !error && (
        <div className="wechat-qr">
          <iframe
            title="微信扫码登录"
            src={src}
            width="300"
            height="400"
            referrerPolicy="no-referrer"
          />
          <p className="muted fine-print">请在微信中确认授权。二维码失效时可重新扫码。</p>
        </div>
      )}
      {linking && (
        <div className="wechat-identity">
          <WechatIcon />
          <span>当前微信</span>
          <strong>微信用户</strong>
          <span className="status-label">已认证</span>
          <button
            type="button"
            className="text-button"
            disabled={busy || flow?.purpose === 'BIND'}
            onClick={() => void retry()}
          >
            更换本次微信
          </button>
        </div>
      )}
      {(linking || (flow?.linked && ['IDENTIFIED', 'EMAIL'].includes(flow.state))) && (
        <div className={linking ? 'wechat-link-panel' : ''}>
          {linking && !emailStep && flow?.purpose !== 'BIND' && (
            <div className="wechat-tabs" role="tablist" aria-label="账号关联方式">
              {(['link', 'register'] as const).map((value) => (
                <button
                  key={value}
                  role="tab"
                  type="button"
                  aria-selected={mode === value}
                  disabled={busy}
                  onClick={() => {
                    setMode(value);
                    setError('');
                    setNotice('');
                    setChallenge(undefined);
                    setCode('');
                    setPassword('');
                  }}
                >
                  {value === 'link' ? '关联已有账号' : '注册并关联'}
                </button>
              ))}
            </div>
          )}
          <div className={linking ? 'wechat-link-columns' : ''}>
            <form onSubmit={submit}>
              {emailStep ? (
                <>
                  <h2>完成邮件验证</h2>
                  <p className="muted">验证码发送至 {flow?.email}。</p>
                  <label>
                    邮件验证码
                    <input
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      autoComplete="one-time-code"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  {linking && (
                    <>
                      <h2>{mode === 'link' ? '已有账号，验证后关联' : '创建平台账号并关联'}</h2>
                      <label>
                        {mode === 'link' ? '用户名或邮箱' : '用户名'}
                        <input
                          required
                          autoComplete="username"
                          maxLength={mode === 'register' ? 32 : 254}
                          pattern={mode === 'register' ? '[a-zA-Z][a-zA-Z0-9_]{2,31}' : undefined}
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {(linking || flow?.needsEmail) && (
                    <label>
                      {flow?.linked ? '平台密码' : '密码'}
                      <input
                        required
                        type="password"
                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        minLength={mode === 'register' ? 12 : undefined}
                        maxLength={128}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </label>
                  )}
                  {mode === 'register' && linking && (
                    <small>用户名 3–32 位，以英文字母开头；密码至少 12 位。</small>
                  )}
                  {flow?.emailRequired && (linking || flow.needsEmail) && (
                    <label>
                      {mode === 'register' ? '邮箱' : '绑定邮箱（原账号无邮箱时填写）'}
                      <input
                        type="email"
                        required={mode === 'register' || Boolean(flow?.linked)}
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (mode === 'register') setChallenge(undefined);
                        }}
                      />
                    </label>
                  )}
                  {mode === 'register' && linking && flow?.emailRequired && (
                    <>
                      <button
                        className="outline"
                        type="button"
                        disabled={busy || !email || cooldown > 0}
                        onClick={() => void sendRegistrationCode()}
                      >
                        {cooldown ? `${cooldown} 秒后重新发送` : '发送邮箱验证码'}
                      </button>
                      <label>
                        邮件验证码
                        <input
                          required
                          inputMode="numeric"
                          pattern="[0-9]{6}"
                          maxLength={6}
                          autoComplete="one-time-code"
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {linking && (
                    <>
                      <Link className="wechat-recovery" href="/forgot-password">
                        忘记密码？
                      </Link>
                    </>
                  )}
                </>
              )}
              <button
                type="submit"
                disabled={
                  busy || (mode === 'register' && Boolean(flow?.emailRequired) && !challenge)
                }
              >
                {busy
                  ? '处理中…'
                  : emailStep
                    ? '验证并继续'
                    : flow?.linked
                      ? '发送邮箱验证码'
                      : mode === 'register'
                        ? '注册并关联'
                        : '验证并关联'}
              </button>
              {emailStep && (
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => {
                    setChallenge(undefined);
                    setCode('');
                    setPassword('');
                    setFlow({ ...flow, state: 'IDENTIFIED' });
                  }}
                >
                  {cooldown ? `返回重填（${cooldown} 秒后可重发）` : '返回重填 / 重新获取验证码'}
                </button>
              )}
            </form>
            {linking && (
              <aside className="wechat-link-explanation">
                <h2>继续使用平台账号</h2>
                <p>保留订阅与积分</p>
                <p>保留生成记录和素材</p>
                <p>下次可使用微信登录</p>
                {flow?.emailRequired && (
                  <p className="fine-print muted">平台已开启邮件验证，完成邮箱验证后继续。</p>
                )}
              </aside>
            )}
          </div>
        </div>
      )}
      {!loading && flow?.state !== 'DONE' && (
        <div className="wechat-actions">
          <button
            className="outline"
            type="button"
            disabled={busy || flow?.purpose === 'TEST'}
            onClick={() => void retry()}
          >
            重新扫码
          </button>
          {flow && (
            <button
              className="text-button"
              type="button"
              disabled={busy}
              onClick={() => void cancel()}
            >
              取消认证
            </button>
          )}
        </div>
      )}
      <p className="auth-switch">
        <Link href={flow?.purpose === 'BIND' ? '/dashboard/settings' : '/login'}>
          {flow?.purpose === 'BIND' ? '返回账号设置' : '返回账号登录'}
        </Link>
      </p>
    </section>
  );
}
