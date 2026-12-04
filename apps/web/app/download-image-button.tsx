'use client';
import { useRef, useState } from 'react';
import { messageOf } from '../../../packages/client/src';

export default function DownloadImageButton({
  download,
  className,
  disabled = false,
  label = '下载原图',
}: {
  download(): Promise<void>;
  className?: string;
  disabled?: boolean;
  label?: string;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await download();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled || busy}
        onClick={() => void save()}
      >
        {busy ? '正在下载…' : label}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
