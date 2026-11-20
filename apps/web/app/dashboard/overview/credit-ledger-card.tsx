'use client';
import Link from 'next/link';
import { ledgerKindLabel } from '../../../../../packages/contracts/src/billing';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import type { DashboardOverview } from '../../../../../packages/contracts/src/dashboard';
import { ErrorNotice, Icon, number } from '../../ui';
import { summarizeLedgerReason } from '../billing/format';
import { formatRelativeTime } from './helpers';

export default function CreditLedgerCard({
  overview,
  overviewError,
  onRetry,
}: {
  overview?: DashboardOverview;
  overviewError: string;
  onRetry(): void;
}) {
  return (
    <section className="ov-card" aria-labelledby="ov-ledger-heading">
      <div className="ov-card-head">
        <h2 id="ov-ledger-heading">近期积分变动</h2>
        <Link href="/dashboard/billing" className="text-link ov-head-link">
          完整明细 <Icon name="arrow" size={14} />
        </Link>
      </div>

      {overviewError && !overview ? (
        <ErrorNotice message={overviewError} retry={onRetry} />
      ) : !overview ? (
        <div className="ov-ledger-skeleton" aria-label="正在加载近期积分变动">
          <div className="ov-skel ov-skel-row" />
          <div className="ov-skel ov-skel-row" />
        </div>
      ) : overview.recentLedger.length === 0 ? (
        <div className="ov-ledger-empty">暂无近期积分变动记录</div>
      ) : (
        <div className="ov-ledger-list">
          {overview.recentLedger.map((entry) => {
            const deltaRemaining = parseCredits(entry.deltaRemaining);
            const deltaHeld = parseCredits(entry.deltaHeld);
            const kindLabel = ledgerKindLabel[entry.kind] ?? entry.kind;
            const reasonSummary = summarizeLedgerReason(entry.reason);
            const toneClass =
              deltaRemaining > 0n
                ? 'ov-delta-positive'
                : deltaRemaining < 0n
                  ? 'ov-delta-negative'
                  : 'ov-delta-muted';

            let deltaDisplay = `${deltaRemaining > 0n ? '+' : ''}${number(entry.deltaRemaining)}`;
            if (deltaRemaining === 0n && deltaHeld !== 0n) {
              deltaDisplay = `冻结 ${deltaHeld > 0n ? '+' : ''}${number(entry.deltaHeld)}`;
            }

            return (
              <div className="ov-ledger-row" key={entry.id}>
                <div className="ov-ledger-copy">
                  <strong>
                    {kindLabel} · {reasonSummary}
                  </strong>
                  <span>{formatRelativeTime(entry.createdAt)}</span>
                </div>
                <span className={`ov-ledger-delta ov-num ${toneClass}`}>{deltaDisplay}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
