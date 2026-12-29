'use client';
import Link from 'next/link';
import { useEffect, useId, useMemo, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import { date, ErrorNotice, Icon, Skeleton } from '../ui';
import { formatRelativeTime } from './billing/usage';
import WechatAccount, { wechatBindHref } from './wechat-account';
import WechatIcon from '../wechat-icon';
import { emptyPhoneProof, PhoneVerificationFields } from '../phone-verification';
import {
  isValidNewPassword,
  newPasswordHint,
  newPasswordInputProps,
  newPasswordMinLength,
  type AuthOptions,
  type PhoneChallengeView,
  type SessionView,
  type UserView,
  type VerificationChallenge,
} from '../../../../packages/contracts/src/identity';
import type { WechatIdentityView } from '../../../../packages/contracts/src/social-login';

function isMobileAgent(agent: string | null) {
  return Boolean(agent && /iPhone|iPad|Android/i.test(agent));
}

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

function passwordStrength(password: string): {
  level: 0 | 1 | 2 | 3;
  label: string;
  tone: '' | 'weak' | 'medium' | 'strong';
  width: string;
} {
  if (!password) return { level: 0, label: '', tone: '', width: '0%' };
  const chars = [...password].length;
  const valid = isValidNewPassword(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  if (valid && (hasSymbol || chars >= 12)) {
    return { level: 3, label: '高强度', tone: 'strong', width: '100%' };
  }
  if (valid) {
    return { level: 2, label: '中等', tone: 'medium', width: '66%' };
  }
  return { level: 1, label: '较弱', tone: 'weak', width: '33%' };
}

export default function AccountSecurity({
  user,
  onRefresh,
}: {
  user: UserView;
  onRefresh(): void;
}) {
  const idPrefix = useId();

  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [wechat, setWechat] = useState<WechatIdentityView>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [phoneProof, setPhoneProof] = useState(emptyPhoneProof);
  const [phonePassword, setPhonePassword] = useState('');
  const [phoneAvailable, setPhoneAvailable] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [proof, setProof] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    api<AuthOptions>('/auth/options')
      .then((options) => {
        if (active) setPhoneAvailable(Boolean(options.phoneBindingAvailable));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    api<SessionView[]>('/auth/sessions')
      .then((list) => {
        if (active) setSessions(list);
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
  }, [user, revision]);

  const sortedSessions = useMemo(
    () =>
      [...sessions].sort((a, b) => {
        if (a.current !== b.current) return a.current ? -1 : 1;
        return new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime();
      }),
    [sessions],
  );
  const otherSessionsCount = useMemo(
    () => sortedSessions.filter((session) => !session.current).length,
    [sortedSessions],
  );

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
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function sendPhoneCode(phone: string) {
    let token: string | undefined;
    await run(async () => {
      const result = await api<PhoneChallengeView>('/auth/phone/code', 'POST', {
        phone,
        password: phonePassword,
      });
      token = result.verificationToken;
    }, '短信验证码已提交发送').catch(() => {});
    return token;
  }

  const bindEmailId = `${idPrefix}-bind-email`;
  const bindPasswordId = `${idPrefix}-bind-password`;
  const bindCodeId = `${idPrefix}-bind-code`;
  const currentPasswordId = `${idPrefix}-current-password`;
  const newPasswordId = `${idPrefix}-new-password`;
  const newPasswordHintId = `${newPasswordId}-hint`;
  const passwordFormId = `${idPrefix}-password-form`;
  const emailPanelId = `${idPrefix}-email-panel`;

  const newPasswordLength = [...newPassword].length;
  const hasLength = newPasswordLength >= newPasswordMinLength && newPasswordLength <= 16;
  const hasAlpha = /[A-Za-z]/.test(newPassword);
  const hasDigit = /[0-9]/.test(newPassword);
  const newPasswordValid = isValidNewPassword(newPassword);
  const strength = passwordStrength(newPassword);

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

      {/* 顶部身份与安全状态摘要横幅 */}
      <section className="st-card st-identity-banner settings-profile-panel">
        <div className="st-identity-main">
          <span className="st-avatar" aria-hidden="true">
            {user.username[0]?.toUpperCase() ?? 'U'}
          </span>
          <div className="st-identity-copy">
            <div className="st-identity-name-row">
              <strong>{user.username}</strong>
              <span className={`badge ${user.platformRole === 'ADMIN' ? 'blue' : ''}`}>
                {user.platformRole === 'ADMIN' ? '平台管理员' : '普通用户'}
              </span>
            </div>
            <p className="st-identity-meta st-num">注册时间 {date(user.createdAt)}</p>
          </div>
        </div>

        <div className="st-health-pills">
          {user.phoneVerifiedAt && (
            <span className="st-pill st-pill-green">
              <i className="st-dot" aria-hidden="true" />
              手机号已验证
            </span>
          )}
          {user.emailVerifiedAt && (
            <span className="st-pill st-pill-green">
              <i className="st-dot" aria-hidden="true" />
              邮箱已验证
            </span>
          )}
          {wechat?.linked && (
            <span className="st-pill st-pill-green">
              <i className="st-dot" aria-hidden="true" />
              微信已关联
            </span>
          )}
          {wechat?.available && !wechat.linked && (
            <Link className="st-pill st-pill-wechat-link" href={wechatBindHref}>
              <WechatIcon />
              绑定微信，下次扫码登录
            </Link>
          )}
          {!loading && (
            <a href="#settings-sessions" className="st-pill st-num">
              {sessions.length} 台有效设备
            </a>
          )}
        </div>
      </section>

      {/* 左侧粘性目录 + 右侧单列设置流 */}
      <div className="st-layout">
        <nav className="st-toc" aria-label="设置目录">
          <a href="#settings-identity">登录方式与绑定</a>
          <a href="#settings-password">登录密码</a>
          <a href="#settings-sessions">
            <span>设备会话</span>
            {!loading && sessions.length > 0 && (
              <span className="st-toc-count st-num" aria-hidden="true">
                {sessions.length}
              </span>
            )}
          </a>
        </nav>

        <div className="st-main">
          {/* Section 1: 登录方式与绑定（邮箱 + 微信结构化行） */}
          <section id="settings-identity" className="st-card">
            <div className="st-card-head">
              <h2>登录方式与绑定</h2>
              <span className="st-card-note">用于账号登录与密码安全找回</span>
            </div>

            <div className="st-rows">
              <div className="st-setting-row">
                <div className="st-row-top">
                  <div className="st-row-lead">
                    <span className="st-row-icon" aria-hidden="true">
                      <Icon name="mail" size={17} />
                    </span>
                    <div className="st-row-copy">
                      <div className="st-row-title">
                        <strong>邮箱地址</strong>
                        {user.emailVerifiedAt ? (
                          <span className="badge green">已验证</span>
                        ) : (
                          <span className="badge">未绑定</span>
                        )}
                      </div>
                      {user.email && (
                        <p className="st-row-desc">
                          {user.email}
                          {user.emailVerifiedAt && ' · 可用于登录与密码找回'}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="outline small-button"
                    aria-expanded={emailOpen}
                    aria-controls={emailPanelId}
                    onClick={() => setEmailOpen((open) => !open)}
                  >
                    {emailOpen ? '收起' : user.emailVerifiedAt ? '更换邮箱' : '绑定邮箱'}
                  </button>
                </div>

                {emailOpen && (
                  <div id={emailPanelId} className="st-binding-panel">
                    <div className="st-steps" aria-label="绑定邮箱步骤">
                      <span className={`st-step ${proof ? 'is-done' : 'is-active'}`}>
                        <span className="st-step-num" aria-hidden="true">
                          {proof ? '✓' : '1'}
                        </span>
                        验证身份并发送验证码
                      </span>
                      <span className="st-step-arrow" aria-hidden="true">
                        →
                      </span>
                      <span className={`st-step ${proof ? 'is-active' : ''}`}>
                        <span className="st-step-num" aria-hidden="true">
                          2
                        </span>
                        输入 6 位邮箱验证码
                      </span>
                    </div>

                    {!proof ? (
                      <form
                        className="st-binding-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void run(async () => {
                            const result = await api<VerificationChallenge>(
                              '/auth/email/code',
                              'POST',
                              {
                                email,
                                password,
                              },
                            );
                            setProof(result.verificationToken);
                          }, '邮件验证码已发送').catch(() => {});
                        }}
                      >
                        <div className="st-field">
                          <label htmlFor={bindEmailId}>绑定邮箱</label>
                          <input
                            id={bindEmailId}
                            type="email"
                            required
                            placeholder="name@hotel.com"
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              setProof('');
                            }}
                          />
                        </div>
                        <div className="st-field">
                          <label htmlFor={bindPasswordId}>当前密码</label>
                          <input
                            id={bindPasswordId}
                            type="password"
                            required
                            autoComplete="current-password"
                            placeholder="输入当前登录密码"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                          />
                        </div>
                        <div className="st-binding-actions">
                          <button className="small-button" disabled={busy}>
                            发送绑定验证码
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            disabled={busy}
                            onClick={() => setEmailOpen(false)}
                          >
                            取消
                          </button>
                        </div>
                      </form>
                    ) : (
                      <form
                        className="st-binding-verify"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void run(async () => {
                            await api('/auth/email/verify', 'POST', {
                              verificationToken: proof,
                              code,
                            });
                            setProof('');
                            setCode('');
                            setEmail('');
                            setPassword('');
                            setEmailOpen(false);
                          }).catch(() => {});
                        }}
                      >
                        <p className="st-row-desc">
                          验证码已发送至 <strong>{email}</strong>，请在有效期内输入 6 位数字验证码。
                        </p>
                        <div className="st-binding-verify-row">
                          <div className="st-field">
                            <label htmlFor={bindCodeId}>邮件验证码</label>
                            <input
                              id={bindCodeId}
                              required
                              pattern="[0-9]{6}"
                              inputMode="numeric"
                              maxLength={6}
                              placeholder="输入 6 位验证码"
                              value={code}
                              onChange={(e) => setCode(e.target.value)}
                            />
                          </div>
                          <button className="small-button" disabled={busy}>
                            确认绑定邮箱
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            disabled={busy}
                            onClick={() => {
                              setProof('');
                              setCode('');
                            }}
                          >
                            返回修改邮箱
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>

              {(phoneAvailable || user.phone) && (
                <div className="st-setting-row">
                  <div className="st-row-top">
                    <div className="st-row-copy">
                      <strong>手机号</strong>
                      <p className="st-row-desc">
                        {user.phone
                          ? user.phone.slice(0, -8) + '****' + user.phone.slice(-4)
                          : '绑定后可用于登录，开启短信找回时可重置密码。'}
                      </p>
                    </div>
                    {phoneAvailable && (
                      <button
                        type="button"
                        className="outline small-button"
                        aria-expanded={phoneOpen}
                        onClick={() => setPhoneOpen(!phoneOpen)}
                      >
                        {phoneOpen ? '收起' : user.phone ? '更换手机号' : '绑定手机号'}
                      </button>
                    )}
                  </div>
                  {phoneOpen && (
                    <form
                      className="st-binding-panel"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void run(async () => {
                          await api('/auth/phone/verify', 'POST', {
                            verificationToken: phoneProof.phoneVerificationToken,
                            code: phoneProof.phoneCode,
                          });
                          setPhoneOpen(false);
                          setPhonePassword('');
                          setPhoneProof(emptyPhoneProof);
                        }, '手机号已验证').catch(() => {});
                      }}
                    >
                      <label htmlFor={idPrefix + '-phone-password'}>当前密码</label>
                      <input
                        id={idPrefix + '-phone-password'}
                        type="password"
                        autoComplete="current-password"
                        required
                        value={phonePassword}
                        disabled={busy}
                        onChange={(event) => {
                          setPhonePassword(event.target.value);
                          setPhoneProof({ ...emptyPhoneProof, phone: phoneProof.phone });
                        }}
                      />
                      <PhoneVerificationFields
                        value={phoneProof}
                        onChange={setPhoneProof}
                        onSend={sendPhoneCode}
                        busy={busy}
                      />
                      <button
                        className="small-button"
                        disabled={busy || !phoneProof.phoneVerificationToken}
                      >
                        确认手机号
                      </button>
                    </form>
                  )}
                </div>
              )}
              <WechatAccount onStatusChange={setWechat} />
            </div>
          </section>

          {/* Section 2: 登录密码（方案 A：默认折叠，按需展开） */}
          <section id="settings-password" className="st-card settings-password-panel">
            <div className="st-pw-summary">
              <div className="st-row-lead">
                <span className="st-row-icon" aria-hidden="true">
                  <Icon name="shield" size={17} />
                </span>
                <div className="st-row-copy">
                  <div className="st-row-title">
                    <h2>登录密码</h2>
                  </div>
                  <p className="st-row-desc">
                    定期更换高强度密码有助于保护账号与积分资产安全，更新后将退出其他设备。
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="outline st-pw-toggle"
                aria-expanded={passwordOpen}
                aria-controls={passwordFormId}
                onClick={() => setPasswordOpen((open) => !open)}
              >
                {passwordOpen ? '收起' : '修改密码'}
              </button>
            </div>

            {passwordOpen && (
              <form
                id={passwordFormId}
                className="st-pw-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    await api('/auth/password', 'POST', {
                      currentPassword,
                      newPassword,
                    });
                    setCurrentPassword('');
                    setNewPassword('');
                    setShowCurrent(false);
                    setShowNew(false);
                    setPasswordOpen(false);
                  }).catch(() => {});
                }}
              >
                <div className="st-pw-grid">
                  <div className="st-field">
                    <label htmlFor={currentPasswordId}>当前密码</label>
                    <div className="password-input">
                      <input
                        id={currentPasswordId}
                        name="currentPassword"
                        type={showCurrent ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        placeholder="输入当前登录密码"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={showCurrent ? '隐藏当前密码' : '显示当前密码'}
                        aria-pressed={showCurrent}
                        onClick={() => setShowCurrent((v) => !v)}
                      >
                        <Icon name={showCurrent ? 'eyeOff' : 'eye'} size={18} />
                      </button>
                    </div>
                  </div>

                  <div className="st-field">
                    <div className="st-field-head">
                      <label htmlFor={newPasswordId}>新密码</label>
                      {newPasswordLength > 0 && (
                        <small className={newPasswordValid ? 'st-length-ok' : 'muted'}>
                          {newPasswordValid
                            ? `已输入 ${newPasswordLength} 位 · 符合要求`
                            : newPasswordLength < newPasswordMinLength
                              ? `已输入 ${newPasswordLength} / ${newPasswordMinLength} 位`
                              : `已输入 ${newPasswordLength} 位`}
                        </small>
                      )}
                    </div>
                    <div className="password-input">
                      <input
                        id={newPasswordId}
                        name="newPassword"
                        type={showNew ? 'text' : 'password'}
                        required
                        {...newPasswordInputProps}
                        autoComplete="new-password"
                        placeholder="设置新密码"
                        aria-describedby={newPasswordHintId}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={showNew ? '隐藏新密码' : '显示新密码'}
                        aria-pressed={showNew}
                        onClick={() => setShowNew((v) => !v)}
                      >
                        <Icon name={showNew ? 'eyeOff' : 'eye'} size={18} />
                      </button>
                    </div>
                    <small id={newPasswordHintId}>{newPasswordHint}</small>
                  </div>
                </div>

                <div className="st-pw-checklist">
                  <div className="st-pw-rules" aria-label="密码规则校验">
                    <span className={`st-pw-rule${hasLength ? ' is-met' : ''}`}>
                      <span aria-hidden="true">{hasLength ? '✓' : '○'}</span> 8–16 位长度
                    </span>
                    <span className={`st-pw-rule${hasAlpha ? ' is-met' : ''}`}>
                      <span aria-hidden="true">{hasAlpha ? '✓' : '○'}</span> 含英文字母
                    </span>
                    <span className={`st-pw-rule${hasDigit ? ' is-met' : ''}`}>
                      <span aria-hidden="true">{hasDigit ? '✓' : '○'}</span> 含数字
                    </span>
                  </div>
                  {strength.level > 0 && (
                    <div className="st-strength" aria-label={`密码强度：${strength.label}`}>
                      <div className="st-strength-track">
                        <div
                          className={`st-strength-bar ${strength.tone}`}
                          style={{ width: strength.width }}
                        />
                      </div>
                      <span className={`st-strength-label ${strength.tone}`}>{strength.label}</span>
                    </div>
                  )}
                </div>

                <div className="st-pw-footer">
                  <small>建议使用字母、数字与符号组合；更新后将退出其他设备。</small>
                  <button disabled={busy}>更新密码</button>
                </div>
              </form>
            )}
          </section>

          {/* Section 3: 设备会话（首屏直达） */}
          <section id="settings-sessions" className="st-card settings-sessions-panel">
            <div className="st-card-head">
              <div className="st-sessions-title">
                <h2>设备会话</h2>
                {!loading && sessions.length > 0 && (
                  <span className="badge st-num">{sessions.length} 台有效设备</span>
                )}
              </div>
              <button
                type="button"
                className="outline st-revoke-all-btn"
                aria-label="退出其他设备"
                disabled={busy || (!loading && !error && otherSessionsCount === 0)}
                onClick={() =>
                  void run(() => api('/auth/sessions/revoke-others', 'POST')).catch(() => {})
                }
              >
                退出其他设备
                {otherSessionsCount > 0 && (
                  <span className="st-num" aria-hidden="true">
                    （{otherSessionsCount}）
                  </span>
                )}
              </button>
            </div>

            <div className="st-sessions-body">
              {loading && <Skeleton label="正在加载设备会话" />}
              {!loading && !error && sortedSessions.length === 0 && (
                <p className="muted">暂无设备会话记录。</p>
              )}
              {!loading && sortedSessions.length > 0 && (
                <div className="session-list">
                  {sortedSessions.map((session) => {
                    const relative = formatRelativeTime(session.lastSeenAt);
                    return (
                      <div
                        className={`session${session.current ? ' is-current' : ''}`}
                        key={session.id}
                      >
                        <span className="session-icon-box" aria-hidden="true">
                          <Icon
                            name={isMobileAgent(session.userAgent) ? 'mobile' : 'laptop'}
                            size={19}
                          />
                        </span>
                        <span className="session-description">
                          <span className="session-headline">
                            <strong>{deviceName(session.userAgent)}</strong>
                            {session.current && <span className="badge green">当前设备</span>}
                            {session.authMethod && (
                              <span className="badge session-auth-badge">
                                {session.authMethod === 'WECHAT' ? '微信登录' : '密码登录'}
                              </span>
                            )}
                          </span>
                          <small className="st-session-meta">
                            {relative && (
                              <>
                                <span className="st-session-rel">{relative}</span> ·{' '}
                              </>
                            )}
                            最近活动 {date(session.lastSeenAt)} ·{' '}
                            {session.expiresAt ? `到期 ${date(session.expiresAt)}` : '长期有效'}
                            （北京时间）
                          </small>
                        </span>
                        {!session.current ? (
                          <button
                            type="button"
                            className="text-button danger"
                            disabled={busy}
                            onClick={() =>
                              void run(() => api(`/auth/sessions/${session.id}`, 'DELETE')).catch(
                                () => {},
                              )
                            }
                          >
                            吊销会话
                          </button>
                        ) : (
                          <span className="st-session-protected">受保护</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="st-sessions-footnote">
                仅展示当前账号的有效会话；若发现陌生设备，建议立即吊销并修改密码。
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
