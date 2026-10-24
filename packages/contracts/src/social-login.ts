import type { UserView, VerificationChallenge } from './identity';
export interface SocialLoginView {
  enabled: boolean;
  configured: boolean;
  revision: number;
  appId: string;
  hasSecret: boolean;
  callbackUrl: string;
  callbackDomain: string;
  testedAt: string | null;
}
export interface WechatQr {
  appId: string;
  state: string;
  callbackUrl: string;
}
export interface WechatFlowView {
  state: 'CREATED' | 'EXCHANGING' | 'IDENTIFIED' | 'EMAIL' | 'DONE' | 'FAILED' | 'CANCELLED';
  purpose: 'LOGIN' | 'BIND' | 'TEST';
  expiresAt: string;
  linked: boolean;
  emailRequired: boolean;
  needsEmail: boolean;
  email: string | null;
  mode: string | null;
  error: string | null;
}
export type WechatResult =
  { user: UserView } | ({ requiresEmailVerification: true } & VerificationChallenge);
export interface WechatIdentityView {
  linked: boolean;
  available: boolean;
  createdAt: string | null;
}
