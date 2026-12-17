import type { Metadata } from 'next';
import SupplierDirectory from './supplier-directory';

export const metadata: Metadata = {
  title: '酒店用品供应商 · 智宿AI',
  description: '浏览酒店消耗品和建议售价。登录后可查看供应商详情。',
};

export default function Page() {
  return <SupplierDirectory />;
}
