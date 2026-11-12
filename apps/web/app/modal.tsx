'use client';
import { useEffect, useRef } from 'react';
import { Icon } from './ui';
export default function Modal({
  title,
  onClose,
  busy = false,
  className = '',
  children,
  closeOnBackdrop = true,
  hideClose = false,
}: {
  title: string;
  onClose(): void;
  busy?: boolean;
  className?: string;
  children: React.ReactNode;
  closeOnBackdrop?: boolean;
  hideClose?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={`modal ${className}`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget && !busy) {
          const rect = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            onClose();
        }
      }}
    >
      {!hideClose && (
        <button
          autoFocus
          className="icon-button modal-close"
          aria-label="关闭窗口"
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      )}
      {children}
    </dialog>
  );
}
