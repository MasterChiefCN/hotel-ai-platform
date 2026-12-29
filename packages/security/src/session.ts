// 旧会话保留原期限，长期会话使用 NULL。
export function sessionExpired(session: { expiresAt: Date | null }, now = new Date()) {
  return session.expiresAt !== null && session.expiresAt <= now;
}

export function sessionValidity(now = new Date()) {
  return { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}
