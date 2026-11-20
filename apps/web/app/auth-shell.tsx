'use client';
import type { ReactNode } from 'react';
import { Geometry, Icon } from './ui';
import { isValidNewPassword, newPasswordMinLength } from '../../../packages/contracts/src/identity';

export interface AuthPillar {
  title: string;
  description: string;
}

export const AUTH_BRAND_PILLARS: readonly AuthPillar[] = [
  { title: '智能助手', description: '结合酒店档案与偏好，连续打磨文案、方案与物料' },
  { title: '视图工厂', description: '客房、餐饮、营销与自由创作四场景 AI 视觉输出' },
  { title: 'OTA 运营', description: '差评回复建议、异常报备与详情页长图一键排版' },
];

export interface AuthStepItem {
  label: string;
  state: 'done' | 'active' | 'pending';
}

export function AuthSplitShell({
  eyebrow = '为酒店管理者与从业者打造',
  headline = '让酒店经营，多一种可能。',
  summary = '一个账号统一管理酒店档案、AI 创作素材库与订阅积分。',
  pillars = AUTH_BRAND_PILLARS,
  sidePanel,
  children,
  className = '',
}: {
  eyebrow?: string;
  headline?: string;
  summary?: string;
  pillars?: readonly AuthPillar[];
  sidePanel?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`auth auth-split ${className}`.trim()}>
      <aside className="auth-brand-panel" aria-label="平台说明">
        {sidePanel ?? (
          <>
            <div className="auth-brand-copy">
              <span className="auth-brand-eyebrow">
                <i className="auth-brand-dot" aria-hidden="true" />
                {eyebrow}
              </span>
              <h2>{headline}</h2>
              <p>{summary}</p>
              <div className="auth-brand-art">
                <Geometry variant="hero" />
              </div>
            </div>
            <ul className="auth-pillars">
              {pillars.map((pillar) => (
                <li key={pillar.title}>
                  <span className="auth-pillar-icon" aria-hidden="true">
                    <Icon name="check" size={13} />
                  </span>
                  <div>
                    <strong>{pillar.title}</strong>
                    <p>{pillar.description}</p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
      <div className="auth-card">{children}</div>
    </section>
  );
}

export function AuthSteps({
  steps,
  ariaLabel = '操作步骤',
  centered = false,
}: {
  steps: readonly AuthStepItem[];
  ariaLabel?: string;
  centered?: boolean;
}) {
  return (
    <nav className={`auth-steps ${centered ? 'centered' : ''}`.trim()} aria-label={ariaLabel}>
      {steps.map((step, index) => (
        <span key={step.label} className="auth-step-group">
          <span className={`auth-step is-${step.state}`}>
            <span className="auth-step-num" aria-hidden="true">
              {step.state === 'done' ? <Icon name="check" size={12} /> : index + 1}
            </span>
            <span>{step.label}</span>
          </span>
          {index < steps.length - 1 && (
            <span className="auth-step-sep" aria-hidden="true">
              —
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function AuthPasswordToggle({
  visible,
  onToggle,
  showLabel = '显示密码',
  hideLabel = '隐藏密码',
}: {
  visible: boolean;
  onToggle: () => void;
  showLabel?: string;
  hideLabel?: string;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={visible ? hideLabel : showLabel}
      aria-pressed={visible}
      onClick={onToggle}
    >
      <Icon name={visible ? 'eyeOff' : 'eye'} size={18} />
    </button>
  );
}

const USERNAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{2,31}$/;

export function UsernameStatusBadge({ value }: { value: string }) {
  if (!value) return null;
  const ok = USERNAME_PATTERN.test(value);
  return (
    <span className={`auth-inline-badge ${ok ? 'is-ok' : 'is-warn'}`}>
      {ok ? '格式可用' : '待调整'}
    </span>
  );
}

function getPasswordStrength(password: string): {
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

export function PasswordChecklist({ password }: { password: string }) {
  const charCount = [...password].length;
  const hasLength = charCount >= newPasswordMinLength && charCount <= 16;
  const hasAlpha = /[A-Za-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const valid = isValidNewPassword(password);
  const strength = getPasswordStrength(password);

  const countText = !password
    ? '须 8–16 位，含字母与数字'
    : !hasLength && charCount < newPasswordMinLength
      ? `已输入 ${charCount} / ${newPasswordMinLength} 位`
      : valid
        ? `已输入 ${charCount} 位 · 符合要求`
        : `已输入 ${charCount} 位`;

  return (
    <div className="auth-pw-feedback">
      <div className="auth-pw-meta">
        <span className={valid ? 'auth-pw-count is-ok' : 'auth-pw-count'}>{countText}</span>
        {strength.level > 0 && (
          <div className="auth-strength" aria-label={`密码强度：${strength.label}`}>
            <div className="auth-strength-track">
              <div
                className={`auth-strength-bar ${strength.tone}`}
                style={{ width: strength.width }}
              />
            </div>
            <span className={`auth-strength-label ${strength.tone}`}>{strength.label}</span>
          </div>
        )}
      </div>
      <div className="auth-pw-rules" aria-label="密码规则校验">
        <span className={`auth-pw-rule ${hasLength ? 'is-met' : ''}`}>
          <span aria-hidden="true">{hasLength ? '✓' : '○'}</span> 8–16 位长度
        </span>
        <span className={`auth-pw-rule ${hasAlpha ? 'is-met' : ''}`}>
          <span aria-hidden="true">{hasAlpha ? '✓' : '○'}</span> 含英文字母
        </span>
        <span className={`auth-pw-rule ${hasDigit ? 'is-met' : ''}`}>
          <span aria-hidden="true">{hasDigit ? '✓' : '○'}</span> 含数字
        </span>
      </div>
    </div>
  );
}
