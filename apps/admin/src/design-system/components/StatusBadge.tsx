import type { ReactNode } from 'react';
import { Tag } from 'antd';

export type StatusTone = 'neutral' | 'success' | 'warning' | 'error';

export function StatusBadge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: StatusTone;
}) {
  return (
    <Tag className={`status-tag status-${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      {children}
    </Tag>
  );
}
