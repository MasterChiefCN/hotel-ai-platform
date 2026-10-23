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
}
export interface VerificationChallenge {
  verificationToken: string;
  expiresIn: number;
  email: string;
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
export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type HotelRole = 'ADMIN' | 'MEMBER' | 'VIEWER';
export interface WorkspaceView {
  id: string;
  name: string;
  role: WorkspaceRole;
  _count: { memberships: number; hotels: number };
}
export interface MemberView {
  userId: string;
  role: WorkspaceRole;
  user: Pick<UserView, 'id' | 'username' | 'displayName' | 'status'>;
}
export interface HotelView {
  id: string;
  name: string;
  timezone: string;
  role: HotelRole;
}
export interface HotelMemberView {
  userId: string;
  role: HotelRole;
  user: Pick<UserView, 'id' | 'username' | 'displayName' | 'status'>;
}
export interface InvitationView {
  id: string;
  workspaceId: string;
  email: string | null;
  inviteeId: string | null;
  role: WorkspaceRole;
  hotelRole: HotelRole | null;
  hotelId: string | null;
  expiresAt: string;
  workspace?: { name: string };
  hotel?: { name: string } | null;
}
export interface SessionView {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
  current: boolean;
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
