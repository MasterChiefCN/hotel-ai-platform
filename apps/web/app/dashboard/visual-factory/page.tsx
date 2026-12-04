import { Suspense } from 'react';
import { Skeleton } from '../../ui';
import FactoryPage from './factory-page';
import './styles.css';
import './video/styles.css';
export default function VisualFactory() {
  return (
    <Suspense fallback={<Skeleton label="正在加载创作场景" />}>
      <FactoryPage />
    </Suspense>
  );
}
