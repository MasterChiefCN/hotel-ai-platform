import { useEffect, useState } from 'react';
import { Icon } from '../design-system/icons';

export type ToastTone = 'success' | 'error' | 'info';

interface ToastPayload {
  id: number;
  tone: ToastTone;
  text: string;
}

type Listener = (toast: ToastPayload | null) => void;

let currentToast: ToastPayload | null = null;
let toastSeq = 0;
let dismissTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<Listener>();

function emit(next: ToastPayload | null) {
  currentToast = next;
  for (const listener of listeners) listener(next);
}

export function showToast(text: string, tone: ToastTone = 'success', durationMs = 6000) {
  if (dismissTimer) clearTimeout(dismissTimer);
  const next: ToastPayload = { id: ++toastSeq, tone, text };
  emit(next);
  if (durationMs > 0) {
    dismissTimer = setTimeout(() => {
      if (currentToast?.id === next.id) emit(null);
    }, durationMs);
  }
}

export function clearToast() {
  if (dismissTimer) clearTimeout(dismissTimer);
  emit(null);
}

export const toast = {
  success: (text: string) => showToast(text, 'success'),
  error: (text: string) => showToast(text, 'error', 8000),
  info: (text: string) => showToast(text, 'info'),
};

export function ToastViewport() {
  const [active, setActive] = useState<ToastPayload | null>(currentToast);
  useEffect(() => {
    listeners.add(setActive);
    return () => {
      listeners.delete(setActive);
    };
  }, []);

  if (!active) return null;
  return (
    <div className={`admin-toast admin-toast-${active.tone}`} role="status" aria-live="polite">
      <span className="admin-toast-dot" aria-hidden="true" />
      <span className="admin-toast-text">{active.text}</span>
      <button
        type="button"
        className="admin-toast-close"
        aria-label="关闭提示"
        onClick={clearToast}
      >
        <Icon name="plus" size={14} />
      </button>
    </div>
  );
}
