import { yuan } from '../../../../packages/contracts/src/billing';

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
