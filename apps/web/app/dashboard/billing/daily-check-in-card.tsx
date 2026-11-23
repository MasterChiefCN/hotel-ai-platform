import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  DailyCheckInReceipt,
  DailyCheckInStatus,
} from '../../../../../packages/contracts/src/billing';
import { number } from '../../ui';
import { compactDate } from './format';

export default function DailyCheckInCard({
  revision,
  onClaim,
}: {
  revision: number;
  onClaim: () => Promise<void>;
}) {
  const [status, setStatus] = useState<DailyCheckInStatus>();
  const [dayRevision, setDayRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    api<DailyCheckInStatus>('/billing/check-in')
      .then((next) => {
        if (!active) return;
        setStatus(next);
        if (next.state !== 'UNAVAILABLE') {
          timer = setTimeout(() => setDayRevision((value) => value + 1), next.refreshAfterMs);
        }
      })
      .catch(() => {
        if (active) setStatus(undefined);
      });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [revision, dayRevision, busy]);

  if (!status || status.state === 'UNAVAILABLE') return null;

  async function claim(businessDate: string, refreshAfterMs: number) {
    setBusy(true);
    setError('');
    try {
      const receipt = await api<DailyCheckInReceipt>('/billing/check-in', 'POST', { businessDate });
      setStatus({ state: 'CLAIMED', receipt, refreshAfterMs });
      await onClaim();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  const receipt = status.state === 'CLAIMED' ? status.receipt : null;
  return (
    <section className="panel bl-check-in" aria-labelledby="billing-check-in-title">
      <div>
        <h2 id="billing-check-in-title">每日签到</h2>
        <p aria-live="polite">
          {receipt?.revokedAt
            ? '今日积分已随订阅退款撤回'
            : receipt
              ? `今日已领取 ${number(receipt.amount)} 积分 · ${compactDate(receipt.expiresAt)} 到期`
              : '每天可领一次，北京时间 00:00 刷新。'}
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
      {status.state === 'AVAILABLE' && (
        <button
          className="primary"
          type="button"
          disabled={busy}
          onClick={() => void claim(status.businessDate, status.refreshAfterMs)}
        >
          {busy ? '正在领取…' : `领取 ${number(status.amount)} 积分`}
        </button>
      )}
    </section>
  );
}
