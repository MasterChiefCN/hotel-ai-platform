import type { Metadata } from 'next';
import SupplierDetails from '../supplier-details';

export const metadata: Metadata = { title: '供应商详情 · 智宿AI' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SupplierDetails key={id} id={id} />;
}
