import type { Metadata } from 'next';
import SupplierDetails from '../supplier-details';

export const metadata: Metadata = { title: '供货详情 · 智宿AI' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ category?: string | string[]; product?: string | string[] }>;
}) {
  const { id } = await params;
  const { category, product } = await searchParams;
  const key = typeof category === 'string' ? category : undefined;
  const productId = typeof product === 'string' ? product.toLowerCase() : undefined;
  return (
    <SupplierDetails
      key={`${id}:${key ?? ''}:${productId ?? ''}`}
      id={id}
      category={key}
      productId={productId}
    />
  );
}
