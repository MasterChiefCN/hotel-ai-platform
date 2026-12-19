import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { findSupplyCategory } from '../../../../../../../packages/contracts/src/hotel-suppliers';
import CategoryDetails from '../../category-details';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ key: string }>;
}): Promise<Metadata> {
  const category = findSupplyCategory((await params).key);
  return { title: category ? `${category.name} · 酒店供应链` : '酒店供应链 · 智宿AI' };
}

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!findSupplyCategory(key)) notFound();
  return <CategoryDetails key={key} categoryKey={key} />;
}
