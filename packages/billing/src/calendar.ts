// 固定 UTC+8 自然月；没有夏令时，也不依赖服务器所在时区。
export const BILLING_TIMEZONE = 'Asia/Shanghai';
const offset = 8 * 60 * 60 * 1000;
export function monthStart(now: Date): Date {
  const local = new Date(now.getTime() + offset);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - offset);
}
export function monthEnd(now: Date): Date {
  const local = new Date(now.getTime() + offset);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - offset);
}
export class BillingError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
