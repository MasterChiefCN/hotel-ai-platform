import { yuan } from '../../../../packages/contracts/src/billing';
import type { UserView } from '../../../../packages/contracts/src/identity';

export function formatUserContacts(user: Pick<UserView, 'phone' | 'phoneVerifiedAt' | 'email'>) {
  const phone = user.phoneVerifiedAt && user.phone?.match(/^(?:\+86)?(1[3-9]\d)\d{4}(\d{4})$/);
  const maskedPhone = phone ? `${phone[1]}****${phone[2]}` : undefined;
  return [maskedPhone, user.email].filter(Boolean).join(' · ') || '未绑定手机号或邮箱';
}

export function formatBeijingTime(value: string | Date, withSeconds = true): string {
  return new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    ...(withSeconds
      ? {}
      : { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
  });
}

export function formatInteger(value: string): string {
  return BigInt(value).toLocaleString('zh-CN');
}

export function formatPriceYuan(minor: string): string {
  const [whole, cents] = yuan(minor).split('.');
  return `¥${formatInteger(whole!)}${cents === '00' ? '' : `.${cents}`}`;
}

export function toBeijingInputValue(value: string | null): string {
  return value ? new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 16) : '';
}

export function fromBeijingInputValue(value?: string): string | null {
  return value ? new Date(`${value}:00+08:00`).toISOString() : null;
}
