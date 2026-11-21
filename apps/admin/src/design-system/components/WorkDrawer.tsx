import type { ReactNode } from 'react';
import { Drawer } from 'antd';

export function WorkDrawer({
  title,
  open,
  onClose,
  width = 860,
  busy = false,
  className = '',
  extra,
  footer,
  destroyOnHidden = true,
  children,
}: {
  title: ReactNode;
  open: boolean;
  onClose: () => void;
  width?: number | string;
  busy?: boolean;
  className?: string;
  extra?: ReactNode;
  footer?: ReactNode;
  destroyOnHidden?: boolean;
  children: ReactNode;
}) {
  const responsiveWidth = typeof width === 'number' ? `min(${width}px, 100vw)` : width;

  return (
    <Drawer
      title={title}
      open={open}
      width={responsiveWidth}
      rootClassName={`work-drawer ${className}`.trim()}
      closable={busy ? false : { 'aria-label': '关闭抽屉' }}
      maskClosable={!busy}
      keyboard={!busy}
      destroyOnHidden={destroyOnHidden}
      extra={extra}
      footer={footer}
      onClose={() => {
        if (!busy) onClose();
      }}
      styles={{ wrapper: { maxWidth: '100vw', transitionProperty: 'transform' } }}
    >
      {children}
    </Drawer>
  );
}
