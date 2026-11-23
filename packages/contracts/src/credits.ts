// Public values are decimal credit strings; database values are hundredths of a credit.
export const CREDIT_SCALE = 100n;
export const MAX_CREDIT_UNITS = 9223372036854775807n;
export const CREDIT_PATTERN = /^(0|[1-9][0-9]{0,16})(\.[0-9]{1,2})?$/;

// A combined balance can exceed the range of any single stored amount.
export function parseCreditTotal(value: string): bigint {
  if (!/^-?(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/.test(value))
    throw new RangeError('积分必须为最多两位小数的十进制字符串');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const units = BigInt(whole!) * CREDIT_SCALE + BigInt(fraction.padEnd(2, '0'));
  return negative ? -units : units;
}

export function parseCredits(value: string): bigint {
  const units = parseCreditTotal(value);
  if (units > MAX_CREDIT_UNITS || units < -MAX_CREDIT_UNITS)
    throw new RangeError('积分超出支持范围');
  return units;
}

export function creditsString(units: bigint): string {
  const magnitude = units < 0n ? -units : units;
  return `${units < 0n ? '-' : ''}${magnitude / CREDIT_SCALE}.${(magnitude % CREDIT_SCALE).toString().padStart(2, '0')}`;
}

export function displayCredits(value: string): string {
  const normalized = creditsString(parseCreditTotal(value));
  const [whole, fraction] = normalized.split('.');
  const negative = whole!.startsWith('-');
  const integer = BigInt(negative ? whole!.slice(1) : whole!);
  return `${negative ? '-' : ''}${integer.toLocaleString('zh-CN')}.${fraction}`;
}
