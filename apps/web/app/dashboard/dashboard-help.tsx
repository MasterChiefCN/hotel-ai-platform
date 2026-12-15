import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import type { CustomerSupportView } from '../../../../packages/contracts/src/customer-support';
import Modal from '../modal';
import { Icon, Skeleton } from '../ui';

export default function DashboardHelp({ isGuest }: { isGuest: boolean }) {
  const path = isGuest ? '/public/customer-support' : '/customer-support';
  const [config, setConfig] = useState<CustomerSupportView>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  const showSupport = Boolean(config?.enabled && config.revision);
  const guideUrl = config?.guideEnabled ? config.guideUrl : '';
  const showGuide = Boolean(guideUrl);

  useEffect(() => {
    if (open) return;
    function loadConfig() {
      const id = ++requestId.current;
      void api<CustomerSupportView>(path, 'GET', undefined, { timeoutMs: 10000 })
        .then((next) => {
          if (id === requestId.current) setConfig(next);
        })
        .catch(() => {});
    }
    loadConfig();
    window.addEventListener('focus', loadConfig);
    return () => {
      window.removeEventListener('focus', loadConfig);
    };
  }, [path, open]);

  async function show() {
    const id = ++requestId.current;
    setOpen(true);
    setPending(true);
    setError('');
    try {
      const latest = await api<CustomerSupportView>(path, 'GET', undefined, { timeoutMs: 10000 });
      if (id !== requestId.current) return;
      setConfig(latest);
      if (!latest.enabled || !latest.revision) setOpen(false);
    } catch (cause) {
      if (id === requestId.current) setError(messageOf(cause));
    } finally {
      if (id === requestId.current) setPending(false);
    }
  }

  if (!config || (!showSupport && !showGuide)) return null;
  return (
    <div className="dashboard-help">
      {showSupport && (
        <button
          type="button"
          className="text-button"
          aria-label="联系客服"
          title="联系客服"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => void show()}
        >
          <Icon name="headset" size={17} />
          <span>联系客服</span>
        </button>
      )}
      {guideUrl && (
        <Link
          href={guideUrl}
          aria-label="使用说明"
          title="使用说明"
          className="text-button"
          target="_blank"
          rel="noreferrer"
          prefetch={false}
        >
          <Icon name="bookOpen" size={17} />
          <span>使用说明</span>
        </Link>
      )}
      {showSupport && open && (
        <Modal
          title="联系客服"
          className="support-dialog"
          onClose={() => {
            requestId.current++;
            setOpen(false);
          }}
        >
          <h2>联系客服</h2>
          {pending ? (
            <Skeleton label="正在读取客服二维码" />
          ) : error ? (
            <div className="support-error">
              <p role="alert">{error}</p>
              <button type="button" className="secondary-button" onClick={() => void show()}>
                重新加载
              </button>
            </div>
          ) : (
            <>
              <img
                key={config.revision}
                className="support-qr"
                src={`/api/v1${path}/qr/${config.revision}`}
                alt="客服二维码"
                onError={() => setError('暂时无法显示客服二维码')}
              />
              {config.description && <p className="support-note">{config.description}</p>}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
