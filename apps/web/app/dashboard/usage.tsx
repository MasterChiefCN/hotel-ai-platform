import { parseCredits, parseCreditTotal } from '../../../../packages/contracts/src/credits';
import type { BillingSummary } from '../../../../packages/contracts/src/billing';
import { number } from '../ui';
export default function Usage({ summary }: { summary: BillingSummary }) {
  const quota = parseCredits(summary.subscription?.periodCredits ?? '0');
  const used = parseCreditTotal(summary.periodUsed);
  const percent = quota > 0n ? Math.min(100, Number((used * 10000n) / quota) / 100) : 0;
  return (
    <div className="usage">
      <div className="usage-numbers">
        <p>
          <strong>{number(summary.periodUsed)}</strong>
          <span>/ {number(summary.subscription?.periodCredits ?? '0')}</span>
        </p>
        <span className="usage-percent">{percent}%</span>
      </div>
      <div
        className="usage-track"
        role="progressbar"
        aria-label="本期积分使用比例"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div style={{ width: `${percent}%` }} />
      </div>
      <div className="usage-legend">
        <span>
          <i />
          已用 {number(summary.periodUsed)}
        </span>
        <span>
          <i />
          可用 {number(summary.available)}
        </span>
        {parseCreditTotal(summary.held) > 0n && <span>冻结 {number(summary.held)}</span>}
      </div>
      {!summary.subscription && (
        <p className="muted fine-print">尚未订阅，开通后可查看额度使用进度。</p>
      )}
    </div>
  );
}
