import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { CustomerSupportView } from '../../../../../packages/contracts/src/customer-support';
import Modal from '../../modal';
import { Icon, Skeleton } from '../../ui';

export default function OverviewHelp({ isGuest }: { isGuest: boolean }) {
  const path = isGuest ? '/public/customer-support' : '/customer-support';
  const [config, setConfig] = useState<CustomerSupportView>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [docked, setDocked] = useState(false);
  const requestId = useRef(0);
  const actions = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    const page = actions.current?.closest('.ov-page');
    const footer = page?.closest('.console-body')?.querySelector('.console-footer');
    if (!page || !footer) return;
    let frame = 0;
    const desktop = window.matchMedia('(min-width: 960px)');
    // Reserve the existing footer space once the floating controls reach the content column.
    function update() {
      frame = 0;
      const column = page?.querySelector('.ov-workspace-grid > .ov-col-stack:last-child');
      const floatingInset = showSupport && showGuide ? 152 : 100;
      setDocked(
        desktop.matches &&
          Boolean(footer && footer.getBoundingClientRect().top < window.innerHeight) &&
          Boolean(
            column && column.getBoundingClientRect().bottom > window.innerHeight - floatingInset,
          ),
      );
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }
    const sizes = new ResizeObserver(schedule);
    sizes.observe(page);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      sizes.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [showSupport, showGuide]);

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
    <div ref={actions} className="ov-help-actions" data-docked={docked ? '' : undefined}>
      {showSupport && (
        <button
          type="button"
          className="ov-help-trigger ov-support-button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => void show()}
        >
          <Icon name="headset" size={17} />
          联系客服
        </button>
      )}
      {guideUrl && (
        <Link
          href={guideUrl}
          className="ov-help-trigger ov-guide-link"
          target="_blank"
          rel="noreferrer"
          prefetch={false}
        >
          <Icon name="bookOpen" size={17} />
          使用教程
        </Link>
      )}
      {showSupport && open && (
        <Modal
          title="联系客服"
          className="ov-support-dialog"
          onClose={() => {
            requestId.current++;
            setOpen(false);
          }}
        >
          <h2>联系客服</h2>
          {pending ? (
            <Skeleton label="正在读取客服二维码" />
          ) : error ? (
            <div className="ov-support-error">
              <p role="alert">{error}</p>
              <button type="button" className="secondary-button" onClick={() => void show()}>
                重新加载
              </button>
            </div>
          ) : (
            <>
              <img
                key={config.revision}
                className="ov-support-qr"
                src={`/api/v1${path}/qr/${config.revision}`}
                alt="客服二维码"
                onError={() => setError('暂时无法显示客服二维码')}
              />
              {config.description && <p className="ov-support-note">{config.description}</p>}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
