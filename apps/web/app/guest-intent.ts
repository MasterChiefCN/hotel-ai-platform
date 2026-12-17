import type { OtaScene } from '../../../packages/contracts/src/ota';

const RETURN_TO_KEY = 'hotel-ai:guest-return-to';
const DRAFT_KEY_PREFIX = 'hotel-ai:guest-draft:';
const TTL_MS = 3600000;

export type GuestDraftScope = 'agent' | `ota-${OtaScene}`;

export const dashboardHome = '/dashboard/agent';
export const dashboardSuppliers = '/dashboard/suppliers';

export function safeReturnTo(raw: string | null | undefined): string {
  const path = raw?.trim();
  if (!path || path.includes('\\')) return dashboardHome;
  if (path === '/dashboard' || path === '/dashboard/') return dashboardHome;
  if (path.startsWith('/dashboard?')) return dashboardHome + path.slice('/dashboard'.length);
  if (path === '/suppliers') return dashboardSuppliers;
  if (/^\/suppliers\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(path))
    return '/dashboard' + path;
  return path.startsWith('/dashboard/') ? path : dashboardHome;
}

export function rememberGuestReturnTo(path: string) {
  if (typeof window === 'undefined') return;
  const safe = safeReturnTo(path);
  window.sessionStorage.setItem(RETURN_TO_KEY, JSON.stringify({ path: safe, at: Date.now() }));
}

export function peekGuestReturnTo(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const raw = window.sessionStorage.getItem(RETURN_TO_KEY);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (
      typeof parsed.path === 'string' &&
      typeof parsed.at === 'number' &&
      Date.now() - parsed.at < TTL_MS
    ) {
      return safeReturnTo(parsed.path);
    }
  } catch {
    /* Ignore malformed intent. */
  }
  return undefined;
}

export function takeGuestReturnTo(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const value = peekGuestReturnTo();
  window.sessionStorage.removeItem(RETURN_TO_KEY);
  return value;
}

export function rememberGuestDraft(scope: GuestDraftScope, payload: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(
    DRAFT_KEY_PREFIX + scope,
    JSON.stringify({ payload, at: Date.now() }),
  );
}

export function takeGuestDraft<T>(scope: GuestDraftScope): T | undefined {
  if (typeof window === 'undefined') return undefined;
  const key = DRAFT_KEY_PREFIX + scope;
  const raw = window.sessionStorage.getItem(key);
  window.sessionStorage.removeItem(key);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { payload?: unknown; at?: unknown };
    if (
      parsed &&
      typeof parsed.at === 'number' &&
      Date.now() - parsed.at < TTL_MS &&
      parsed.payload &&
      typeof parsed.payload === 'object'
    ) {
      return parsed.payload as T;
    }
  } catch {
    /* Ignore expired or corrupted draft. */
  }
  return undefined;
}
