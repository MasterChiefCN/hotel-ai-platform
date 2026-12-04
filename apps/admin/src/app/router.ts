import { ADMIN_MODULES, type AdminModuleKey } from './navigation';

export interface AdminRoute {
  module: AdminModuleKey;
  sub?: string;
}

const VALID_SUBS: Partial<Record<AdminModuleKey, readonly string[]>> = {
  users: ['groups'],
  channels: ['channels', 'models', 'generation', 'reconciliation'],
  agent: ['settings', 'starters', 'guest-showcase', 'search', 'skills', 'runs', 'feedback'],
  'visual-factory': ['video'],
  ota: ['information', 'rules', 'templates', 'layouts', 'runs'],
  billing: ['plans', 'orders', 'accounts', 'check-in', 'gifts', 'registration-trials'],
  payments: ['configuration', 'reconciliation'],
};

const SUB_ALIASES: Record<string, string> = {
  providers: 'channels',
  global: 'generation',
};

export function parseAdminHash(rawHash = location.hash): AdminRoute {
  const cleaned = rawHash.replace(/^#\/?/, '').split('?')[0] ?? '';
  if (!cleaned) return { module: 'overview' };
  const [rawModule, rawSub] = cleaned.split('/');
  if (rawModule === 'billing' && rawSub === 'payments') {
    return { module: 'payments' };
  }
  const meta = ADMIN_MODULES.find((m) => m.key === rawModule);
  if (!meta) return { module: 'overview' };
  const normalizedSub = rawSub ? (SUB_ALIASES[rawSub] ?? rawSub) : undefined;
  const allowed = VALID_SUBS[meta.key];
  const sub =
    normalizedSub && allowed?.includes(normalizedSub) && normalizedSub !== meta.defaultSub
      ? normalizedSub
      : undefined;
  return { module: meta.key, sub };
}

export function buildAdminHash(moduleKey: AdminModuleKey, sub?: string): string {
  const meta = ADMIN_MODULES.find((m) => m.key === moduleKey);
  if (!meta) return 'overview';
  if (!sub || sub === meta.defaultSub) return moduleKey;
  const allowed = VALID_SUBS[moduleKey];
  if (allowed && !allowed.includes(sub)) return moduleKey;
  return `${moduleKey}/${sub}`;
}

export function navigateAdmin(moduleKey: AdminModuleKey, sub?: string) {
  const nextHash = buildAdminHash(moduleKey, sub);
  if (location.hash.slice(1) !== nextHash) {
    location.hash = nextHash;
  }
}
