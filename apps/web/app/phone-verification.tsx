'use client';
import { useEffect, useId, useState } from 'react';

export const emptyPhoneProof = { phone: '', phoneVerificationToken: '', phoneCode: '' };
export type PhoneProofForm = typeof emptyPhoneProof;

export function PhoneVerificationFields({
  value,
  onChange,
  onSend,
  busy,
  compact = false,
}: {
  value: PhoneProofForm;
  onChange(value: PhoneProofForm): void;
  onSend(phone: string): Promise<string | undefined>;
  busy: boolean;
  compact?: boolean;
}) {
  const id = useId();
  const [nextAt, setNextAt] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!nextAt) return;
    const timer = setInterval(() => {
      const timestamp = Date.now();
      setNow(timestamp);
      if (timestamp >= nextAt) setNextAt(0);
    }, 250);
    return () => clearInterval(timer);
  }, [nextAt]);
  const cooldown = Math.max(0, Math.ceil((nextAt - now) / 1000));

  async function send() {
    const token = await onSend(value.phone);
    if (token) {
      onChange({ ...value, phoneVerificationToken: token, phoneCode: '' });
      const start = Date.now();
      setNow(start);
      setNextAt(start + 60000);
    }
  }

  const sendButton = (
    <button
      type="button"
      className="outline auth-email-send"
      disabled={busy || cooldown > 0 || !/^(?:\+86)?1[3-9]\d{9}$/.test(value.phone)}
      onClick={() => void send()}
    >
      {cooldown
        ? compact
          ? `${cooldown} 秒后重发`
          : `${cooldown} 秒后重新发送`
        : '发送短信验证码'}
    </button>
  );
  const codeInput = (
    <input
      id={id + '-code'}
      inputMode="numeric"
      autoComplete="one-time-code"
      className="auth-code-input"
      required
      pattern="[0-9]{6}"
      maxLength={6}
      value={value.phoneCode}
      disabled={busy}
      placeholder={compact ? '6 位验证码' : '输入 6 位数字验证码'}
      onChange={(event) => onChange({ ...value, phoneCode: event.target.value })}
    />
  );

  return (
    <div className="auth-email-group">
      <div className="auth-field">
        <label htmlFor={id + '-phone'}>中国大陆手机号</label>
        <div className={compact ? 'auth-register-phone' : 'auth-email-row'}>
          <input
            id={id + '-phone'}
            type="tel"
            autoComplete="tel"
            maxLength={14}
            pattern={String.raw`(?:\+86)?1[3-9][0-9]{9}`}
            required
            disabled={busy}
            placeholder={compact ? '请输入手机号' : '输入大陆手机号'}
            value={value.phone}
            onChange={(event) => onChange({ ...emptyPhoneProof, phone: event.target.value })}
          />
          {!compact && sendButton}
        </div>
      </div>
      <div className="auth-field">
        <label htmlFor={id + '-code'}>短信验证码</label>
        {compact ? (
          <div className="auth-email-row">
            {codeInput}
            {sendButton}
          </div>
        ) : (
          codeInput
        )}
      </div>
    </div>
  );
}
