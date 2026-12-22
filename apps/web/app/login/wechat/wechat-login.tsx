'use client';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  WechatFlowView,
  WechatQr,
  WechatResult,
} from '../../../../../packages/contracts/src/social-login';
import {
  newPasswordHint,
  newPasswordInputProps,
  usernameHint,
  type UserView,
  type VerificationChallenge,
} from '../../../../../packages/contracts/src/identity';
import {
  AuthPasswordToggle,
  AuthSplitShell,
  AuthSteps,
  PasswordChecklist,
  UsernameStatusBadge,
} from '../../auth-shell';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import WechatIcon from '../../wechat-icon';
import { emptyPhoneProof, PhoneVerificationFields } from '../../phone-verification';
import {
  peekGuestReturnTo,
  rememberGuestReturnTo,
  safeReturnTo,
  takeGuestReturnTo,
} from '../../guest-intent';

type Initial = { flow: WechatFlowView; qr?: WechatQr; username?: string; error?: string };

const HOME_MODE_KEY = 'hotel-ai:wechat-home-mode';
const QR_WIDTH = 300;
const QR_HEIGHT = 400;

function WechatQrFrame({ src, embedded }: { src: string; embedded: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const element = box.current;
    if (!embedded || !element) return;
    const resize = () => setScale(element.clientWidth / QR_WIDTH);
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(element);
    return () => observer.disconnect();
  }, [embedded]);

  return (
    <div className="wechat-qr-box" ref={box}>
      <iframe
        title="微信扫码登录"
        src={src}
        width={QR_WIDTH}
        height={QR_HEIGHT}
        style={embedded ? { transform: `scale(${scale})` } : undefined}
        referrerPolicy="no-referrer"
      />
    </div>
  );
}

function formatCountdown(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getQrHeadingMeta(purpose?: WechatFlowView['purpose']) {
  if (purpose === 'BIND') {
    return {
      eyebrow: '账号设置 · 主动绑定',
      eyebrowNeutral: false,
      title: '关联微信账号',
      description: '扫码后将验证当前账号密码，完成微信登录绑定。',
      stepThree: '返回验证当前登录密码，即刻完成关联',
    };
  }
  if (purpose === 'TEST') {
    return {
      eyebrow: '配置验证 · 非正式登录',
      eyebrowNeutral: true,
      title: '微信登录配置测试',
      description: '仅验证开放平台回调链路，不会建立平台登录会话。',
      stepThree: '确认通过后，返回管理后台启用微信登录',
    };
  }
  return {
    eyebrow: '',
    eyebrowNeutral: false,
    title: '微信登录',
    description: '使用微信扫码，确认后继续登录智宿AI。',
    stepThree: '已关联账号直达控制台，首次微信可选择关联或新建账号',
  };
}

function getExplanationCopy(
  purpose: WechatFlowView['purpose'] | undefined,
  mode: 'link' | 'register',
  emailRequired: boolean,
) {
  if (purpose === 'BIND') {
    return {
      title: '为当前账号开启微信登录',
      items: [
        '仅需核验当前登录密码，无需额外邮箱验证',
        '保留现有订阅套餐、积分余额、记录与素材库',
        '绑定后下次扫码即可直接进入控制台',
      ],
      note: '原用户名或已验证邮箱与密码登录方式继续有效。',
    };
  }
  if (mode === 'register') {
    return {
      title: '创建新账号并关联',
      items: [
        '一步完成智宿AI 账号注册与微信关联并登录控制台',
        '独立持有个人积分账户、素材空间与订阅权益',
        '后续支持微信扫码登录，也可随时使用密码登录',
      ],
      note: emailRequired
        ? '平台已开启邮件验证，完成邮箱验证后即可创建。'
        : '默认无需邮箱，提交后即可创建账号并进入控制台。',
    };
  }
  return {
    title: '继续使用平台账号',
    items: [
      '保留订阅与积分',
      '保留生成记录和素材',
      '下次可使用微信登录',
      '仅核验用户名/邮箱与密码，无需额外邮件验证码',
    ],
    note: '如一时忘记账号密码，可在密码栏右上角点击「忘记密码？」通过已验证邮箱找回。',
  };
}

export default function WechatLogin({
  home,
}: {
  home?: { mode: 'login' | 'register'; backHref: string };
}) {
  const homeMode = home?.mode;
  const idPrefix = useId();
  const initial = useRef<Promise<Initial | undefined> | null>(null);
  const bindIntent = useRef(false);
  const [flow, setFlow] = useState<WechatFlowView>();
  const [qr, setQr] = useState<WechatQr>();
  const [chosenMode, setMode] = useState<'link' | 'register'>();
  const mode =
    flow?.purpose === 'BIND' || flow?.registrationAvailable === false
      ? 'link'
      : (chosenMode ?? (homeMode === 'register' ? 'register' : 'link'));
  const [phoneProof, setPhoneProof] = useState(emptyPhoneProof);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!initial.current)
      initial.current = (async () => {
        const url = new URL(window.location.href);
        bindIntent.current = url.searchParams.get('bind') === '1';
        const ticket = new URLSearchParams(url.hash.slice(1)).get('test');
        const failedAuthorization = url.searchParams.has('error');
        const returning = url.pathname === '/login/wechat/link' || failedAuthorization;
        const storedHomeMode = window.sessionStorage.getItem(HOME_MODE_KEY);
        if (homeMode) {
          window.sessionStorage.setItem(HOME_MODE_KEY, homeMode);
          const returnTo = url.searchParams.get('returnTo');
          if (returnTo) rememberGuestReturnTo(returnTo);
        } else if (!ticket && !bindIntent.current) {
          if (returning && (storedHomeMode === 'login' || storedHomeMode === 'register')) {
            const prior = await api<WechatFlowView>('/auth/wechat/flow').catch(() => undefined);
            if (prior?.purpose === 'LOGIN') {
              const query = new URLSearchParams({ auth: storedHomeMode, wechat: '1' });
              if (failedAuthorization) query.set('error', 'authorization');
              window.location.replace('/?' + query + '#home-access');
              return;
            }
          }
          if (!returning) window.sessionStorage.removeItem(HOME_MODE_KEY);
        }
        if (ticket) window.history.replaceState(null, '', url.pathname);
        let nextQr: WechatQr | undefined;
        if (ticket) nextQr = await api<WechatQr>('/auth/wechat/test/claim', 'POST', { ticket });
        else if (failedAuthorization) {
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
          if (!homeMode && prior?.purpose === 'TEST' && prior.state !== 'DONE')
            return { flow: prior, error: '测试页面已刷新或失效，请返回管理后台重新发起扫码验证。' };
          if (
            prior &&
            (!homeMode || prior.purpose === 'LOGIN') &&
            (prior.state === 'DONE' ||
              (!prior.linked && ['IDENTIFIED', 'EMAIL'].includes(prior.state)))
          ) {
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
        if (!active || !value) return;
        setFlow(value.flow);
        setQr(value.qr);
        setNow(Date.now());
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
  }, [homeMode]);

  useEffect(() => {
    if (!flow || flow.state === 'DONE') return;
    const ms = Math.max(0, new Date(flow.expiresAt).getTime() - Date.now());
    const timer = setTimeout(() => {
      setQr(undefined);
      setExpired(true);
      setError('本次微信认证已过期，请重新扫码。');
    }, ms);
    return () => clearTimeout(timer);
  }, [flow]);

  useEffect(() => {
    if (loading || !qr || !flow || flow.state === 'DONE' || error || expired) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [loading, qr, flow, error, expired]);

  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function retry() {
    setBusy(true);
    setError('');
    setExpired(false);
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
      setNow(Date.now());
      setChallenge(undefined);
      setCode('');
      setPassword('');
      setVisible(false);
      if (home) {
        const url = new URL(window.location.href);
        url.searchParams.delete('error');
        window.history.replaceState(null, '', url);
      } else {
        window.history.replaceState(null, '', '/login/wechat');
      }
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
      if (home) window.sessionStorage.removeItem(HOME_MODE_KEY);
      window.location.assign(
        home?.backHref ??
          (flow?.purpose === 'BIND' || bindIntent.current ? '/dashboard/settings' : '/login'),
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

  async function sendPhoneCode(phone: string) {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ verificationToken: string }>(
        '/auth/wechat/register-phone-code',
        'POST',
        { phone },
      );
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
    setNotice('');
    try {
      if (mode === 'register')
        await api<WechatResult>('/auth/wechat/register', 'POST', {
          username,
          password,
          ...(flow?.emailRequired ? { email, verificationToken: challenge, code } : {}),
          ...(flow?.phoneRequired ? phoneProof : {}),
        });
      else await api<WechatResult>('/auth/wechat/link', 'POST', { identifier: username, password });
      if (home) window.sessionStorage.removeItem(HOME_MODE_KEY);
      const target =
        flow?.purpose === 'BIND' ? '/dashboard/settings' : safeReturnTo(takeGuestReturnTo());
      window.location.assign(target);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const linking = Boolean(flow && !flow.linked && ['IDENTIFIED', 'EMAIL'].includes(flow.state));
  const src = qr
    ? `https://open.weixin.qq.com/connect/qrconnect?${new URLSearchParams({ appid: qr.appId, scope: 'snsapi_login', redirect_uri: qr.callbackUrl, state: qr.state, login_type: 'jssdk', self_redirect: 'false', style: 'black' })}`
    : undefined;
  const remainingSeconds = flow
    ? Math.max(0, Math.ceil((new Date(flow.expiresAt).getTime() - now) / 1000))
    : 0;
  const backHref =
    home?.backHref ??
    (flow?.purpose === 'BIND' || bindIntent.current ? '/dashboard/settings' : '/login');
  const backLabel =
    flow?.purpose === 'BIND' || bindIntent.current ? '返回账号设置' : '返回账号登录';

  if (!linking) {
    const qrMeta = getQrHeadingMeta(flow?.purpose);
    const steps =
      flow?.purpose === 'TEST'
        ? ([
            { label: '管理员扫码验证', state: flow.state === 'DONE' ? 'done' : 'active' },
            { label: '返回后台启用', state: flow.state === 'DONE' ? 'active' : 'pending' },
          ] as const)
        : ([
            { label: '微信扫码认证', state: flow?.state === 'DONE' ? 'done' : 'active' },
            {
              label: flow?.purpose === 'BIND' ? '验证账号密码' : '关联或进入控制台',
              state: flow?.state === 'DONE' ? 'done' : 'pending',
            },
          ] as const);

    const scanGuidePanel = (
      <>
        <div className="auth-brand-copy">
          <span className="auth-brand-eyebrow">
            <i className="auth-brand-dot" aria-hidden="true" />
            扫码操作指引
          </span>
          <h2 className="wechat-guide-title">使用微信三步快速认证</h2>
          <p>{qrMeta.description}</p>
        </div>
        <ol className="wechat-guide-steps">
          <li>
            <span className="wechat-guide-num" aria-hidden="true">
              1
            </span>
            <div>
              <strong>打开手机微信</strong>
              <p>点击右上角「+」选择「扫一扫」</p>
            </div>
          </li>
          <li>
            <span className="wechat-guide-num" aria-hidden="true">
              2
            </span>
            <div>
              <strong>扫描右侧官方二维码</strong>
              <p>认证窗口由微信开放平台直接提供，安全校验回调</p>
            </div>
          </li>
          <li>
            <span className="wechat-guide-num" aria-hidden="true">
              3
            </span>
            <div>
              <strong>手机确认授权</strong>
              <p>{qrMeta.stepThree}</p>
            </div>
          </li>
        </ol>
        <p className="wechat-guide-note">
          隐私保护：平台仅获取微信开放平台授权校验结果，不拉取或保存您的微信昵称与头像。
        </p>
      </>
    );

    const scan = (
      <>
        {loading && <Skeleton label="正在准备微信认证" />}
        {error && !expired && <ErrorNotice message={error} />}
        {notice && (
          <p className="auth-status-banner" role="status">
            {notice}
          </p>
        )}

        {expired && !loading && (
          <div className="wechat-qr-expired">
            <strong>本次微信认证已过期</strong>
            <p>单次微信授权有效期为 10 分钟，请重新获取二维码后再扫码。</p>
            <button type="button" disabled={busy} onClick={() => void retry()}>
              重新扫码
            </button>
          </div>
        )}

        {!loading && flow?.purpose === 'TEST' && flow.state === 'DONE' ? (
          <div className="wechat-result" role="status">
            <h2>扫码验证通过</h2>
            <p>请返回管理后台启用微信登录。</p>
            <p className="muted">本次验证没有建立平台登录会话或账号关联。</p>
          </div>
        ) : null}

        {!loading && flow?.state === 'DONE' && flow.purpose !== 'TEST' && (
          <Link className="button full-width" href={safeReturnTo(peekGuestReturnTo())}>
            进入控制台 <Icon name="arrow" size={17} />
          </Link>
        )}

        {src && !error && !expired && (
          <div className="wechat-qr-stage">
            <WechatQrFrame src={src} embedded={Boolean(home)} />
            {remainingSeconds > 0 && (
              <span className="wechat-qr-countdown">
                有效期 {formatCountdown(remainingSeconds)}
              </span>
            )}
            <p className="wechat-qr-hint">
              {home ? '请在微信中确认授权。' : '请在微信中确认授权。二维码失效时可重新扫码。'}
            </p>
          </div>
        )}

        {!home && (
          <div className="wechat-mobile-guide" aria-hidden="true">
            <span>① 打开微信扫一扫</span>
            <span>② 扫描上方码区</span>
            <span>③ 确认授权继续</span>
          </div>
        )}

        <div className="wechat-qr-footer">
          {!loading && flow?.state !== 'DONE' && !expired && (
            <button
              className="outline"
              type="button"
              disabled={busy || flow?.purpose === 'TEST'}
              onClick={() => void retry()}
            >
              重新扫码
            </button>
          )}
          {!loading && flow && flow.state !== 'DONE' && (
            <button
              className="text-button"
              type="button"
              disabled={busy}
              onClick={() => void cancel()}
            >
              {home ? backLabel : '取消认证'}
            </button>
          )}
          {(!home || loading || !flow || flow.state === 'DONE') && (
            <Link className="auth-back-link" href={backHref}>
              {backLabel}
            </Link>
          )}
        </div>
      </>
    );

    if (home) {
      return (
        <section className="home-wechat" aria-label="微信登录">
          <h2 className={src && !error && !expired ? 'sr-only' : undefined}>{qrMeta.title}</h2>
          {scan}
        </section>
      );
    }

    return (
      <AuthSplitShell className="wechat-auth" sidePanel={scanGuidePanel}>
        <AuthSteps steps={steps} ariaLabel="微信认证进度" />
        <div className="auth-card-head">
          {qrMeta.eyebrow && (
            <span className={`auth-card-eyebrow ${qrMeta.eyebrowNeutral ? 'neutral' : ''}`}>
              {qrMeta.eyebrow}
            </span>
          )}
          <h1>{qrMeta.title}</h1>
          <p className="auth-description">{qrMeta.description}</p>
        </div>
        {scan}
      </AuthSplitShell>
    );
  }

  const linkUserId = `${idPrefix}-link-user`;
  const linkPasswordId = `${idPrefix}-link-password`;
  const regUserId = `${idPrefix}-reg-user`;
  const regPasswordId = `${idPrefix}-reg-password`;
  const regEmailId = `${idPrefix}-reg-email`;
  const regCodeId = `${idPrefix}-reg-code`;
  const explanation = getExplanationCopy(flow?.purpose, mode, Boolean(flow?.emailRequired));
  const Heading = home ? 'h2' : 'h1';

  return (
    <section className={home ? 'auth home-auth home-wechat' : 'auth wechat-auth wechat-link-page'}>
      <div className="wechat-link-header">
        {!home && (
          <AuthSteps
            centered
            ariaLabel="微信关联步骤"
            steps={[
              { label: '微信扫码认证', state: 'done' },
              {
                label: flow?.purpose === 'BIND' ? '验证当前账号' : '关联平台账号',
                state: 'active',
              },
            ]}
          />
        )}
        <Heading>关联你的平台账号</Heading>
        <p className="auth-description">微信认证已完成，请选择要关联的智宿AI账号。</p>
      </div>

      {error && <ErrorNotice message={error} />}
      {notice && (
        <p className="auth-status-banner" role="status">
          {notice}
        </p>
      )}

      <div className="wechat-identity">
        <div className="wechat-identity-main">
          <WechatIcon />
          <span className="wechat-identity-label">当前微信</span>
          <strong>微信用户</strong>
          <span className="status-label">已认证</span>
        </div>
        <button
          type="button"
          className="text-button"
          disabled={busy || flow?.purpose === 'BIND'}
          onClick={() => void retry()}
        >
          更换本次微信
        </button>
      </div>

      <div className="wechat-link-panel">
        {flow?.purpose !== 'BIND' && (
          <div className="wechat-tabs" role="tablist" aria-label="账号关联方式">
            {(['link', 'register'] as const)
              .filter((value) => value === 'link' || flow?.registrationAvailable !== false)
              .map((value) => (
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
                    setPhoneProof(emptyPhoneProof);
                    setCode('');
                    setPassword('');
                    setVisible(false);
                  }}
                >
                  {value === 'link' ? '关联已有账号' : '注册并关联'}
                </button>
              ))}
          </div>
        )}

        <div className="wechat-link-columns">
          <form onSubmit={submit}>
            <h2>
              {mode === 'link'
                ? flow?.purpose === 'BIND'
                  ? '验证当前账号密码完成关联'
                  : '已有账号，验证后关联'
                : '创建平台账号并关联'}
            </h2>
            <p className="wechat-link-sub">
              {mode === 'link'
                ? flow?.purpose === 'BIND'
                  ? '仅支持绑定至当前已登录账号'
                  : '输入已有的智宿AI 用户名、邮箱或手机号与密码完成核验'
                : '设置智宿AI 登录用户名与密码，完成后自动进入控制台'}
            </p>

            {flow?.purpose === 'BIND' && (
              <div className="wechat-bind-banner">
                当前登录账号：<strong>{username || '已登录用户'}</strong>
              </div>
            )}

            {mode === 'link' ? (
              <>
                <div className="auth-field">
                  <label htmlFor={linkUserId}>用户名或邮箱 / 手机号</label>
                  <input
                    id={linkUserId}
                    required
                    autoComplete="username"
                    maxLength={254}
                    placeholder="输入用户名、已验证邮箱或手机号"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
                <div className="auth-field">
                  <div className="auth-field-head">
                    <label htmlFor={linkPasswordId}>密码</label>
                    <Link className="auth-inline-link" href="/forgot-password">
                      忘记密码？
                    </Link>
                  </div>
                  <span className="password-input">
                    <input
                      id={linkPasswordId}
                      required
                      type={visible ? 'text' : 'password'}
                      autoComplete="current-password"
                      maxLength={128}
                      placeholder="输入该账号的登录密码"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <AuthPasswordToggle visible={visible} onToggle={() => setVisible((v) => !v)} />
                  </span>
                </div>
              </>
            ) : (
              <>
                {flow?.phoneRequired && (
                  <PhoneVerificationFields
                    value={phoneProof}
                    onChange={setPhoneProof}
                    onSend={sendPhoneCode}
                    busy={busy}
                  />
                )}
                <div className="auth-field">
                  <label htmlFor={regUserId}>
                    用户名
                    <input
                      id={regUserId}
                      required
                      autoComplete="username"
                      maxLength={32}
                      pattern="[a-zA-Z][a-zA-Z0-9_]{2,31}"
                      placeholder="设置 3–32 位用户名（字母开头）"
                      aria-describedby="wechat-username-hint"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                  </label>
                  <small id="wechat-username-hint">{usernameHint}</small>
                  <UsernameStatusBadge value={username} />
                </div>

                <div className="auth-field">
                  <label htmlFor={regPasswordId}>
                    密码
                    <span className="password-input">
                      <input
                        id={regPasswordId}
                        required
                        type={visible ? 'text' : 'password'}
                        autoComplete="new-password"
                        {...newPasswordInputProps}
                        placeholder="设置 8–16 位新密码"
                        aria-describedby="wechat-password-hint"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <AuthPasswordToggle
                        visible={visible}
                        onToggle={() => setVisible((v) => !v)}
                      />
                    </span>
                  </label>
                  <small id="wechat-password-hint">{newPasswordHint}</small>
                  <PasswordChecklist password={password} />
                </div>

                {flow?.emailRequired && (
                  <div className="auth-email-group">
                    <div className="auth-field">
                      <label htmlFor={regEmailId}>邮箱</label>
                      <div className="auth-email-row">
                        <input
                          id={regEmailId}
                          type="email"
                          required
                          autoComplete="email"
                          placeholder="name@hotel.com"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            setChallenge(undefined);
                          }}
                        />
                        <button
                          className="outline auth-email-send"
                          type="button"
                          disabled={busy || !email || cooldown > 0}
                          onClick={() => void sendRegistrationCode()}
                        >
                          {cooldown ? `${cooldown} 秒后重新发送` : '发送邮箱验证码'}
                        </button>
                      </div>
                    </div>
                    <div className="auth-field">
                      <label htmlFor={regCodeId}>邮件验证码</label>
                      <input
                        id={regCodeId}
                        className="auth-code-input"
                        required
                        inputMode="numeric"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        autoComplete="one-time-code"
                        placeholder="输入 6 位数字验证码"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="auth-submit-group">
              <button
                type="submit"
                disabled={
                  busy ||
                  (mode === 'register' &&
                    (flow?.registrationAvailable === false ||
                      (flow?.emailRequired && !challenge) ||
                      (flow?.phoneRequired && !phoneProof.phoneVerificationToken)))
                }
              >
                {busy ? '处理中…' : mode === 'register' ? '注册并关联' : '验证并关联'}
              </button>
              {mode === 'register' && flow?.emailRequired && !challenge && (
                <p className="auth-submit-hint">请先发送并填写 6 位邮箱验证码</p>
              )}
            </div>
          </form>

          {!home && (
            <aside className="wechat-link-explanation">
              <h2>{explanation.title}</h2>
              <ul className="wechat-link-list">
                {explanation.items.map((item) => (
                  <li key={item}>
                    <Icon name="check" size={14} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <p className="wechat-link-note">{explanation.note}</p>
            </aside>
          )}
        </div>
      </div>

      <div className="wechat-link-footer">
        <button className="text-button" type="button" disabled={busy} onClick={() => void cancel()}>
          {home ? backLabel : '取消认证'}
        </button>
        {!home && (
          <Link className="auth-back-link" href={backHref}>
            {backLabel}
          </Link>
        )}
      </div>
    </section>
  );
}
