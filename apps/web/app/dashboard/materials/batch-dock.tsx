'use client';
import Link from 'next/link';
import { storageSize, type MaterialView } from '../../../../../packages/contracts/src/materials';
import Modal from '../../modal';
import { BrandMark, Icon } from '../../ui';

export function BatchDock({
  selectedItems,
  visibleSelectableCount,
  allVisibleSelected,
  busy,
  onSelectAllVisible,
  onClear,
  onMoveSelected,
  onDeleteSelected,
  onClose,
}: {
  selectedItems: MaterialView[];
  visibleSelectableCount: number;
  allVisibleSelected: boolean;
  busy: boolean;
  onSelectAllVisible(): void;
  onClear(): void;
  onMoveSelected?(): void;
  onDeleteSelected(): void;
  onClose(): void;
}) {
  const readyIds = selectedItems.filter((m) => m.state === 'READY').map((m) => m.id);
  const referenceHref =
    readyIds.length === 1
      ? `/dashboard/visual-factory?material=${encodeURIComponent(readyIds[0]!)}`
      : readyIds.length > 1
        ? `/dashboard/visual-factory?materials=${readyIds.slice(0, 30).map(encodeURIComponent).join(',')}`
        : '';

  return (
    <div className="mat-batch-dock" role="region" aria-label="批量操作栏">
      <div className="mat-dock-count">
        <span className={'mat-dock-badge' + (selectedItems.length > 0 ? ' is-active' : '')}>
          {selectedItems.length}
        </span>
        <span>已选 {selectedItems.length} 张</span>
      </div>
      <span className="mat-dock-divider" aria-hidden="true" />
      {visibleSelectableCount > 0 && (
        <button
          type="button"
          className="mat-dock-link"
          disabled={busy}
          onClick={allVisibleSelected ? onClear : onSelectAllVisible}
        >
          {allVisibleSelected ? '取消全选' : '全选本页'}
        </button>
      )}
      <button
        type="button"
        className="mat-dock-link"
        disabled={busy || !selectedItems.length}
        onClick={onClear}
      >
        清空选择
      </button>
      {referenceHref && (
        <Link className="mat-dock-btn" href={referenceHref}>
          用作参考图
        </Link>
      )}
      {onMoveSelected && (
        <button
          type="button"
          className="mat-dock-link"
          disabled={busy || !readyIds.length || readyIds.length !== selectedItems.length}
          onClick={onMoveSelected}
        >
          移动到文件夹
        </button>
      )}
      <button
        type="button"
        className="mat-dock-danger"
        disabled={busy || !selectedItems.length}
        onClick={onDeleteSelected}
      >
        删除所选
      </button>
      <button
        type="button"
        className="mat-dock-close"
        aria-label="退出批量选择"
        disabled={busy}
        onClick={onClose}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

export function DeleteConfirmModal({
  targets,
  busy,
  onCancel,
  onConfirm,
}: {
  targets: MaterialView[];
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  const totalBytes = targets.reduce((sum, item) => sum + BigInt(item.totalBytes), 0n);

  return (
    <Modal title="确认删除素材" className="mat-delete-modal" busy={busy} onClose={onCancel}>
      <div className="mat-delete-head">
        <div className="mat-delete-icon" aria-hidden="true">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
          </svg>
        </div>
        <div>
          <h2>确认永久删除 {targets.length} 张素材？</h2>
          <p>
            删除后将立即停止引用并由后台异步清理源文件，不设回收站、无法撤销。正在执行中的任务所引用的素材会自动跳过。
          </p>
        </div>
      </div>

      <div className="mat-delete-strip">
        {targets.slice(0, 6).map((item) => (
          <div className="mat-delete-thumb" key={item.id} title={item.name}>
            {item.thumbnailUrl ? (
              <img src={item.thumbnailUrl} alt={item.name} referrerPolicy="no-referrer" />
            ) : (
              <BrandMark size={20} />
            )}
          </div>
        ))}
        {targets.length > 6 && <span className="mat-delete-extra">+{targets.length - 6} 张</span>}
      </div>

      <div className="mat-delete-space">
        <span>预计清理完成后释放空间</span>
        <strong>{storageSize(totalBytes)}</strong>
      </div>

      <div className="mat-delete-footer">
        <button type="button" className="outline" disabled={busy} onClick={onCancel}>
          取消
        </button>
        <button type="button" className="mat-confirm-danger" disabled={busy} onClick={onConfirm}>
          {busy ? '正在删除…' : '确认永久删除'}
        </button>
      </div>
    </Modal>
  );
}
