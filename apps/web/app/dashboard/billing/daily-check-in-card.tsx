import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  DailyCheckInReceipt,
  DailyCheckInStatus,
} from '../../../../../packages/contracts/src/billing';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import { Icon, number } from '../../ui';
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

  async function claim({
    businessDate,
    refreshAfterMs,
    streak,
  }: Extract<DailyCheckInStatus, { state: 'AVAILABLE' }>) {
    setBusy(true);
    setError('');
    try {
      const receipt = await api<DailyCheckInReceipt>('/billing/check-in', 'POST', { businessDate });
      setStatus({ state: 'CLAIMED', receipt, streak, refreshAfterMs });
      await onClaim();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  const receipt = status.state === 'CLAIMED' ? status.receipt : null;
  let validity = '';
  if (status.state === 'AVAILABLE') {
    const { expiration } = status;
    validity =
      expiration.mode === 'DURATION'
        ? '领取后 ' + expiration.hours + ' 小时有效'
        : expiration.mode === 'BUSINESS_DAY_END'
          ? '签到当天有效'
          : expiration.mode === 'SUBSCRIPTION_END'
            ? '随当前套餐到期'
            : '永久有效';
  }
  const revoked = Boolean(receipt?.revokedAt);
  const stateClass =
    status.state === 'AVAILABLE' ? 'is-available' : revoked ? 'is-revoked' : 'is-claimed';
  const todayAmount = status.state === 'AVAILABLE' ? status.amount : status.receipt.amount;
  const streak = revoked ? undefined : status.streak;
  const increase = streak ? parseCredits(streak.nextAmount) - parseCredits(todayAmount) : 0n;

  return (
    <section
      className={`bl-check-in bl-hub-checkin ${stateClass}`}
      aria-labelledby="billing-check-in-title"
    >
      <div className="bl-ci-left">
        <span className="bl-ci-icon" aria-hidden="true">
          {status.state === 'AVAILABLE' ? (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="8" width="18" height="4" rx="1" />
              <path d="M12 8v13M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
              <path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5" />
            </svg>
          ) : revoked ? (
            <Icon name="info" size={14} />
          ) : (
            <Icon name="check" size={14} />
          )}
        </span>
        <div className="bl-ci-content">
          <div className="bl-ci-inline">
            <h2 id="billing-check-in-title" className="bl-ci-title">
              每日签到
            </h2>
            <p className="bl-ci-copy bl-num" aria-live="polite">
              {revoked
                ? '今日积分已随订阅退款撤回'
                : receipt
                  ? '今日已领取 ' +
                    number(receipt.amount) +
                    ' 积分 · ' +
                    (receipt.expiresAt ? compactDate(receipt.expiresAt) + ' 到期' : '永久有效')
                  : [
                      status.state === 'AVAILABLE' && status.streakTier !== undefined
                        ? '连续签到第 ' + status.streakTier + ' 档'
                        : '',
                      validity,
                      '北京时间 00:00 刷新',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
            </p>
          </div>
          {streak && (
            <p className="bl-ci-copy bl-num" aria-live="polite">
              {status.state === 'AVAILABLE' ? '今天签到后，明天继续签到可领' : '明天继续签到可领'}{' '}
              <strong>{number(streak.nextAmount)} 积分</strong>
              {increase > 0n && <>，比今天多 {number(creditsString(increase))} 积分</>}
              {streak.atLastTier && '，末档每天同额'}
              。漏签一天从第 1 档开始。
            </p>
          )}
          {error && (
            <p className="bl-ci-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>

      <div className="bl-ci-right">
        {status.state === 'AVAILABLE' ? (
          <>
            <span className="bl-ci-reward bl-num">+{number(status.amount)} 积分</span>
            <button
              className="primary bl-ci-btn"
              type="button"
              disabled={busy}
              onClick={() => void claim(status)}
            >
              {busy ? '正在领取…' : `领取 ${number(status.amount)} 积分`}
            </button>
          </>
        ) : revoked ? (
          <span className="bl-pill bl-pill-amber">已随退款撤回</span>
        ) : (
          <>
            <span className="bl-pill bl-pill-green">今日已签到</span>
            <span className="bl-ci-refresh">明日 00:00 刷新</span>
          </>
        )}
      </div>
    </section>
  );
}
