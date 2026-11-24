import { yuan, type PlanSaleView } from '../../../packages/contracts/src/billing';

export function formatCompactYuan(minor: string): string {
  return yuan(minor).replace(/\.00$/, '');
}

export function planSaleSavingsMinor(
  sale: Pick<PlanSaleView, 'priceMinor' | 'showCompareAtPrice'>,
  regularPriceMinor: string,
): string | null {
  if (!sale.showCompareAtPrice) return null;
  const diff = BigInt(regularPriceMinor) - BigInt(sale.priceMinor);
  return diff > 0n ? diff.toString() : null;
}
