export const usernameHint = '3–32 位，英文字母开头，可含数字、下划线，不区分大小写。';

export const newPasswordMinLength = 8;
const newPasswordMaxLength = 16;
export const newPasswordHint = `密码须为 ${newPasswordMinLength}–${newPasswordMaxLength} 位，且至少包含一个英文字母和一个数字。`;
export const newPasswordInputProps = {
  pattern: String.raw`(?=[^\r\n]*[A-Za-z])(?=[^\r\n]*[0-9])[^\r\n]{${newPasswordMinLength},${newPasswordMaxLength}}`,
  title: newPasswordHint,
};
const newPasswordPattern = new RegExp(`^(?:${newPasswordInputProps.pattern})$`, 'u');

export function isValidNewPassword(password: string): boolean {
  return newPasswordPattern.test(password);
}

export interface UserView {
  id: string;
  username: string;
  email: string | null;
  emailVerifiedAt: string | null;
  phone?: string | null;
  phoneVerifiedAt?: string | null;
  displayName: string | null;
  status: 'ACTIVE' | 'DISABLED';
  platformRole: 'USER' | 'ADMIN';
  createdAt: string;
}

export const adminUserFilters = ['ALL', 'ADMIN', 'USER', 'DISABLED'] as const;
export type AdminUserFilter = (typeof adminUserFilters)[number];
export const adminUserPageSizes = [10, 20, 50, 100] as const;

export interface AdminUserPage {
  items: UserView[];
  total: number;
  page: number;
  counts: Record<AdminUserFilter, number>;
}

export interface AuthOptions {
  setupRequired: boolean;
  emailVerificationRequired: boolean;
  passwordResetAvailable: boolean;
  wechatLoginAvailable?: boolean;
  guestModeEnabled?: boolean;
  registrationTrialEnabled?: boolean;
  phoneBindingAvailable?: boolean;
  smsPasswordResetAvailable?: boolean;
  loginMethods?: Record<'PHONE' | 'EMAIL', boolean>;
  registration?: Record<
    'PHONE' | 'EMAIL' | 'WECHAT',
    { enabled: boolean; phone: boolean; email: boolean }
  >;
}
export interface LoginMethodsView {
  revision: number;
  phoneLoginEnabled: boolean;
  emailLoginEnabled: boolean;
}
export interface PlatformGuestSettingsView {
  guestModeEnabled: boolean;
  revision: number;
}
export interface VerificationChallenge {
  verificationToken: string;
  expiresIn: number;
  email: string;
}
export interface PhoneChallengeView {
  verificationToken: string;
  expiresIn: number;
  phone: string;
}
export interface RegistrationPolicyView {
  revision: number;
  enabled: boolean;
  phoneEnabled: boolean;
  emailEnabled: boolean;
  wechatEnabled: boolean;
  requireBoth: boolean;
  requireEmail: boolean;
  emailDomains: string[];
  wechatVerification: 'PHONE' | 'EMAIL' | 'LEGACY';
}
export interface SmsSettingsView {
  revision: number;
  enabled: boolean;
  recoveryEnabled: boolean;
  hasSecret: boolean;
  secretId?: string;
  appId?: string;
  signName?: string;
  registrationTemplate?: string;
  bindingTemplate?: string;
  recoveryTemplate?: string;
}
export interface AuthActivityPage {
  items: {
    id: string;
    category: 'LOGIN' | 'SMS' | 'EMAIL';
    purpose: string;
    destination: string;
    outcome: 'SUCCEEDED' | 'ACCEPTED' | 'FAILED';
    reason: string | null;
    createdAt: string;
  }[];
  total: number;
  page: number;
  pageSize: number;
}
export interface RecoveryChallenge extends VerificationChallenge {
  message: string;
}
export type LoginResult = { user: UserView };
export interface SessionView {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string | null;
  userAgent: string | null;
  current: boolean;
  authMethod?: 'PASSWORD' | 'WECHAT';
}
export interface SmtpView {
  configured: boolean;
  enabled: boolean;
  host?: string;
  port?: number;
  security?: 'TLS' | 'STARTTLS' | 'NONE';
  username?: string;
  hasPassword?: boolean;
  fromEmail?: string;
  fromName?: string;
}
