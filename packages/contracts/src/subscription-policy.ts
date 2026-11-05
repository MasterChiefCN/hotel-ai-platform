import { parseCredits } from './credits';

export const BILLING_DAYS = 30;
export const BILLING_PERIOD_MS = BILLING_DAYS * 24 * 60 * 60 * 1000;

export function periodEnd(startsAt: Date): Date {
  return new Date(startsAt.getTime() + BILLING_PERIOD_MS);
}

export function isUpgrade(
  current: { priceMinor: string | bigint; periodCredits: string | bigint },
  next: { priceMinor: string | bigint; periodCredits: string | bigint },
): boolean {
  return (
    BigInt(next.priceMinor) > BigInt(current.priceMinor) &&
    (typeof next.periodCredits === 'bigint'
      ? next.periodCredits
      : parseCredits(next.periodCredits)) >
      (typeof current.periodCredits === 'bigint'
        ? current.periodCredits
        : parseCredits(current.periodCredits))
  );
}
