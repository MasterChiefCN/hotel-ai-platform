'use client';
import { useEffect, useState } from 'react';
import type { OtaCreation, OtaRevision, OtaScene } from '../../../../../packages/contracts/src/ota';
import { Icon } from '../../ui';
import { SCENE_META, sceneNameOf } from './helpers';

export default function TaskContextBar({
  work,
  revision,
  busy,
  onSelectVersion,
  onRename,
  onNewDraft,
  onRequestDelete,
}: {
  work: OtaCreation;
  revision?: OtaRevision;
  busy: boolean;
  onSelectVersion(versionId: string): void;
  onRename(nextTitle: string): Promise<boolean>;
  onNewDraft(scene: OtaScene): void;
  onRequestDelete(): void;
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(work.title);

  useEffect(() => {
    setDraftTitle(work.title);
    setEditingTitle(false);
  }, [work.id, work.title]);

  const meta = SCENE_META[work.scene];

  return (
    <div className="panel ota-context-bar">
      <div className="ota-context-main">
        <span className={`ota-scene-badge ${meta.badgeClass}`}>{meta.short}任务</span>
        {editingTitle ? (
          <div className="ota-context-rename">
            <input
              aria-label="记录名称"
              value={draftTitle}
              maxLength={120}
              disabled={busy}
              onChange={(e) => setDraftTitle(e.target.value)}
            />
            <button
              type="button"
              className="ota-mini-btn is-primary"
              disabled={busy || !draftTitle.trim()}
              onClick={() => {
                void onRename(draftTitle.trim()).then((saved) => {
                  if (saved) setEditingTitle(false);
                });
              }}
            >
              保存名称
            </button>
            <button
              type="button"
              className="ota-mini-btn"
              disabled={busy}
              onClick={() => {
                setDraftTitle(work.title);
                setEditingTitle(false);
              }}
            >
              取消
            </button>
          </div>
        ) : (
          <>
            <strong className="ota-context-title">{work.title}</strong>
            <button
              type="button"
              className="text-button ota-context-edit-btn"
              disabled={busy}
              onClick={() => setEditingTitle(true)}
            >
              重命名
            </button>
          </>
        )}
      </div>

      <div className="ota-context-meta">
        <label className="ota-version-select">
          <span>版本</span>
          <select
            aria-label="选择运营版本"
            disabled={busy}
            value={revision?.id ?? ''}
            onChange={(e) => onSelectVersion(e.target.value)}
          >
            {work.revisions.map((r) => (
              <option value={r.id} key={r.id}>
                v{r.sequence} ·{' '}
                {r.source === 'AI' ? 'AI' : r.source === 'EDIT' ? '人工编辑' : '手工草稿'}
              </option>
            ))}
          </select>
        </label>
        {revision?.generation && (
          <span className="ota-cost-pill">已扣 {revision.generation.charged} 积分</span>
        )}
        <button
          type="button"
          className="ota-mini-btn"
          disabled={busy}
          onClick={() => onNewDraft(work.scene)}
        >
          <Icon name="plus" size={14} />
          新建{sceneNameOf(work.scene)}
        </button>
        <button
          type="button"
          className="text-button ota-danger-text"
          disabled={busy}
          onClick={onRequestDelete}
        >
          删除记录
        </button>
      </div>
    </div>
  );
}
