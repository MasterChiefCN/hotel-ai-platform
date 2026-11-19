'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { storageSize, type MaterialSummary } from '../../../../../packages/contracts/src/materials';

export function CapacityCapsule({ summary }: { summary: MaterialSummary }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const quota = Number(summary.quotaBytes);
  const used = Number(summary.usedBytes);
  const upload = Number(summary.uploadBytes);
  const generated = Number(summary.generatedBytes);
  const reserved = Number(summary.reservedBytes);
  const available = BigInt(summary.availableBytes);
  const ratio = quota > 0 ? Math.min(100, (used / quota) * 100) : 0;
  const uploadPct = quota > 0 ? Math.min(100, (upload / quota) * 100) : 0;
  const generatedPct =
    quota > 0 ? Math.min(Math.max(0, 100 - uploadPct), (generated / quota) * 100) : 0;
  const reservedPct =
    quota > 0 && reserved > 0
      ? Math.min(Math.max(0, 100 - uploadPct - generatedPct), (reserved / quota) * 100)
      : 0;
  const isFull = available === 0n;
  const isWarn = !isFull && ratio >= 90;

  return (
    <section ref={rootRef} className="mat-capacity" aria-label="素材库容量">
      <button
        ref={triggerRef}
        type="button"
        className="mat-capacity-btn"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label="展开存储空间明细"
        onClick={() => setOpen((v) => !v)}
      >
        <div className="mat-capacity-summary">
          <div className="mat-capacity-line">
            <strong>
              {storageSize(summary.usedBytes)} <span>/ {storageSize(summary.quotaBytes)}</span>
            </strong>
            <span className={'mat-capacity-pct' + (isFull ? ' is-full' : isWarn ? ' is-warn' : '')}>
              {ratio.toFixed(1)}%
            </span>
          </div>
          <div
            className="mat-capacity-track"
            role="progressbar"
            aria-label="素材容量使用比例"
            aria-valuenow={Number(ratio.toFixed(1))}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span className="mat-seg-upload" style={{ width: `${uploadPct}%` }} />
            <span
              className={'mat-seg-gen' + (isFull ? ' is-full' : isWarn ? ' is-warn' : '')}
              style={{ width: `${generatedPct}%` }}
            />
            {reservedPct > 0 && (
              <span className="mat-seg-reserve" style={{ width: `${reservedPct}%` }} />
            )}
          </div>
        </div>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={'mat-capacity-chevron' + (open ? ' is-open' : '')}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div id={popoverId} className="mat-capacity-popover">
          <div className="mat-capacity-pop-head">
            <strong>存储空间明细</strong>
            <span>{summary.count} 张素材</span>
          </div>
          <dl className="mat-capacity-sources">
            <div>
              <dt>
                <span className="mat-dot mat-dot-upload" aria-hidden="true" />
                上传图片
              </dt>
              <dd>{storageSize(summary.uploadBytes)}</dd>
            </div>
            <div>
              <dt>
                <span className="mat-dot mat-dot-gen" aria-hidden="true" />
                AI 生成与排版
              </dt>
              <dd>{storageSize(summary.generatedBytes)}</dd>
            </div>
          </dl>
          {BigInt(summary.reservedBytes) > 0n && (
            <p className="mat-capacity-reserved">
              <span>处理中预留</span>
              <strong>{storageSize(summary.reservedBytes)}</strong>
            </p>
          )}
          <div className="mat-capacity-avail">
            <span>剩余可用空间</span>
            <strong>{storageSize(summary.availableBytes)}</strong>
          </div>
          <p className="mat-capacity-note">
            正常图片长期保留，不随套餐到期清理；每次生图临时预留约 16.25 MiB，完成后按实扣减。
          </p>
        </div>
      )}
    </section>
  );
}

export function QuotaBanner({
  summary,
  onQuickClean,
}: {
  summary: MaterialSummary;
  onQuickClean: () => void;
}) {
  const quota = Number(summary.quotaBytes);
  const used = Number(summary.usedBytes);
  const available = BigInt(summary.availableBytes);
  const ratio = quota > 0 ? Math.min(100, (used / quota) * 100) : 0;

  if (available === 0n) {
    return (
      <div className="mat-quota-banner is-full" role="status">
        <div className="mat-quota-banner-text">
          <span>空间已满，请删除素材或联系管理员调整容量。</span>
        </div>
        <button type="button" className="mat-quota-action" onClick={onQuickClean}>
          清理素材
        </button>
      </div>
    );
  }

  if (ratio >= 90) {
    return (
      <div className="mat-quota-banner is-warn" role="status">
        <div className="mat-quota-banner-text">
          <span>
            存储空间即将用尽（{ratio.toFixed(1)}%），剩余 {storageSize(summary.availableBytes)}。AI
            生图需预留约 16.25 MiB，建议清理冗余素材。
          </span>
        </div>
        <button type="button" className="mat-quota-action" onClick={onQuickClean}>
          快速清理
        </button>
      </div>
    );
  }

  return null;
}
