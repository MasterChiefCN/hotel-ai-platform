export interface UserView {
  id: string;
  username: string;
  email: string | null;
  emailVerifiedAt: string | null;
  displayName: string | null;
  status: 'ACTIVE' | 'DISABLED';
  platformRole: 'USER' | 'ADMIN';
  createdAt: string;
}
export interface AuthOptions {
  setupRequired: boolean;
  emailVerificationRequired: boolean;
  passwordResetAvailable: boolean;
  wechatLoginAvailable?: boolean;
}
export interface VerificationChallenge {
  verificationToken: string;
  expiresIn: number;
  email: string;
}
export interface RecoveryChallenge extends VerificationChallenge {
  message: string;
}
export type LoginResult =
  | { user: UserView }
  | {
      requiresEmailVerification: true;
      requiresEmail: boolean;
      verificationToken?: string;
      email?: string;
      message?: string;
    };
export interface SessionView {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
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
