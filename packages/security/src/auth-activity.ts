import type { PrismaClient } from '@prisma/client';

export function maskDestination(value: string): string {
  if (/^(?:\+86)?1[3-9]\d{9}$/.test(value)) return value.slice(0, -8) + '****' + value.slice(-4);
  const at = value.indexOf('@');
  if (at > 0) return value.slice(0, 1) + '***' + value.slice(at);
  return value ? value.slice(0, 1) + '***' : '';
}

export async function recordAuthActivity(
  db: Pick<PrismaClient, 'authActivity'>,
  category: 'LOGIN' | 'SMS' | 'EMAIL',
  purpose: string,
  destination: string,
  outcome: 'SUCCEEDED' | 'ACCEPTED' | 'FAILED',
  reason?: string,
) {
  try {
    await db.authActivity.create({
      data: {
        category,
        purpose,
        destination: maskDestination(destination).slice(0, 150),
        outcome,
        reason,
      },
    });
  } catch {
    // 日志不可用时保留认证和投递本身的结果。数据库约束和审计事务仍在业务调用中执行。
  }
}
