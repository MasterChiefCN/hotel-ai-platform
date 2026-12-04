import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  MATERIAL_FOLDER_NAME_MAX,
  UNFILED_MATERIALS,
  type MaterialFolderView,
  type MaterialView,
} from '../../../../../packages/contracts/src/materials';
import Modal from '../../modal';
import { ErrorNotice, Icon } from '../../ui';

type MoveDialog = { mode: 'move'; items: MaterialView[]; batch: boolean };
export type FolderDialog = { mode: 'create' | 'manage' } | MoveDialog;
type FolderChange = { deletedId: string } | { ids: string[]; folderId: string | null };

export function materialFolderName(
  id: MaterialView['folderId'],
  folders: MaterialFolderView[] | undefined,
) {
  if (!id) return '未分类';
  return folders?.find((folder) => folder.id === id)?.name ?? '文件夹暂不可用';
}

export function MaterialFolderLocation({
  name,
  busy,
  onChange,
}: {
  name: string;
  busy: boolean;
  onChange?(): void;
}) {
  return (
    <div className="mat-material-folder">
      <div>
        <span className="mat-lb-field-label">所在文件夹</span>
        <span className="mat-material-folder-name">
          <Icon name="folder" size={16} />
          <span>{name}</span>
        </span>
      </div>
      {onChange && (
        <button
          type="button"
          className="mat-material-folder-edit"
          disabled={busy}
          onClick={onChange}
        >
          更改
        </button>
      )}
    </div>
  );
}

export function useMaterialFolders(enabled = true) {
  const [folders, setFolders] = useState<MaterialFolderView[]>();
  const [folderError, setFolderError] = useState('');
  const sequence = useRef(0);

  const refreshFolders = useCallback(async () => {
    const version = ++sequence.current;
    setFolderError('');
    try {
      const data = await api<MaterialFolderView[]>('/materials/folders');
      if (!Array.isArray(data)) throw new Error();
      if (version === sequence.current) setFolders(data);
    } catch (cause) {
      if (version !== sequence.current) return;
      if (cause instanceof ApiError && (cause.status === 400 || cause.status === 404)) {
        setFolders(undefined);
      }
      setFolderError('文件夹暂不可用，请刷新重试。');
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refreshFolders();
    return () => {
      sequence.current++;
    };
  }, [enabled, refreshFolders]);

  return { folders, folderError, refreshFolders };
}

export function MaterialFolderOptions({ folders }: { folders: MaterialFolderView[] }) {
  return (
    <>
      <option value={UNFILED_MATERIALS}>未分类</option>
      {folders.map(({ id, name }) => (
        <option value={id} key={id}>
          {name}
        </option>
      ))}
    </>
  );
}

export function MaterialFolderBar({
  folders,
  folder,
  busy,
  onSelect,
  onCreate,
  onManage,
}: {
  folders?: MaterialFolderView[];
  folder: string;
  busy: boolean;
  onSelect(id: string): void;
  onCreate(): void;
  onManage(): void;
}) {
  const filters = [
    { id: '', name: '全部素材' },
    ...(folders ?? []),
    ...(folders ? [{ id: UNFILED_MATERIALS, name: '未分类' }] : []),
  ];
  return (
    <div className="mat-folder-bar" role="group" aria-label="文件夹">
      <span className="mat-folder-label">文件夹</span>
      <div className="mat-folder-actions">
        <button className="outline" type="button" disabled={busy || !folders} onClick={onCreate}>
          <Icon name="plus" size={15} /> 新建文件夹
        </button>
        <button className="outline" type="button" disabled={busy || !folders} onClick={onManage}>
          管理文件夹
        </button>
      </div>
      <div className="mat-folder-filters">
        {filters.map(({ id, name }) => (
          <button
            className="mat-folder-filter"
            type="button"
            key={id || 'all'}
            aria-pressed={folder === id}
            disabled={busy}
            onClick={() => onSelect(id)}
          >
            <Icon name="folder" size={15} /> <span>{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function MaterialFolderDialog({
  dialog,
  folders,
  onClose,
  onSaved,
  onMoveConflict,
}: {
  dialog: FolderDialog;
  folders: MaterialFolderView[];
  onClose(): void;
  onSaved(message: string, change?: FolderChange): void;
  onMoveConflict(): Promise<boolean>;
}) {
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<MaterialFolderView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [moveBlocked, setMoveBlocked] = useState(false);
  const lock = useRef(false);
  const title =
    dialog.mode === 'move'
      ? dialog.batch
        ? '批量移动'
        : '移动到文件夹'
      : dialog.mode === 'create'
        ? '新建文件夹'
        : removing
          ? '删除文件夹'
          : '管理文件夹';
  const className =
    dialog.mode === 'move'
      ? 'mat-folder-modal mat-folder-move-modal'
      : dialog.mode === 'manage'
        ? 'mat-folder-modal mat-folder-manage-modal'
        : 'mat-folder-modal';

  async function save(action: () => Promise<unknown>, message: string, change?: FolderChange) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      onSaved(message, change);
    } catch (e) {
      if (change && 'ids' in change && e instanceof ApiError && e.status === 409) {
        const refreshed = await onMoveConflict();
        setMoveBlocked(!refreshed);
        setError(refreshed ? e.message : '图片所在文件夹已变化。请关闭弹窗，刷新素材列表后重试。');
        return 'conflict' as const;
      }
      setError(messageOf(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={title} className={className} busy={busy} onClose={onClose}>
      <header className="mat-folder-dialog-head">
        <span className={`mat-folder-dialog-icon${removing ? ' is-danger' : ''}`}>
          <Icon
            name={dialog.mode === 'create' ? 'folderPlus' : removing ? 'trash' : 'folder'}
            size={22}
          />
        </span>
        <div className="mat-folder-dialog-heading">
          <h2>{title}</h2>
          {dialog.mode === 'move' && (
            <p>{dialog.batch ? `已选 ${dialog.items.length} 张` : dialog.items[0]?.name}</p>
          )}
        </div>
      </header>
      {dialog.mode === 'create' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save(
              () => api('/materials/folders', 'POST', { name: name.trim() }),
              '已新建文件夹',
            );
          }}
        >
          <div className="mat-folder-dialog-body">
            <label className="mat-folder-name-field">
              文件夹名称
              <input
                autoFocus
                required
                disabled={busy}
                maxLength={MATERIAL_FOLDER_NAME_MAX}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {error && <ErrorNotice message={error} />}
          </div>
          <footer className="mat-folder-dialog-actions">
            <button className="outline" type="button" disabled={busy} onClick={onClose}>
              取消
            </button>
            <button className="primary" type="submit" disabled={busy || !name.trim()}>
              创建
            </button>
          </footer>
        </form>
      )}
      {dialog.mode === 'manage' &&
        (removing ? (
          <>
            <div className="mat-folder-dialog-body">
              <p className="mat-folder-delete-copy">
                删除「{removing.name}」后，其中的图片会移到「未分类」。
              </p>
              {error && <ErrorNotice message={error} />}
            </div>
            <footer className="mat-folder-dialog-actions">
              <button
                className="outline"
                type="button"
                disabled={busy}
                onClick={() => {
                  setRemoving(undefined);
                  setError('');
                }}
              >
                返回
              </button>
              <button
                className="mat-confirm-danger"
                type="button"
                disabled={busy}
                onClick={() =>
                  void save(
                    () => api(`/materials/folders/${removing.id}`, 'DELETE'),
                    '已删除文件夹',
                    { deletedId: removing.id },
                  )
                }
              >
                确认删除文件夹
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="mat-folder-dialog-body">
              {folders.length ? (
                <ul className="mat-folder-list">
                  {folders.map((item) => (
                    <li key={item.id}>
                      <span className="mat-folder-row-icon">
                        <Icon name="folder" size={16} />
                      </span>
                      <span className="mat-folder-row-name">{item.name}</span>
                      <button
                        className="mat-folder-remove"
                        type="button"
                        aria-label={`删除文件夹 ${item.name}`}
                        onClick={() => setRemoving(item)}
                      >
                        <Icon name="trash" size={15} /> 删除
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mat-folder-dialog-empty">暂无文件夹</p>
              )}
            </div>
            <footer className="mat-folder-dialog-actions">
              <button className="primary" type="button" onClick={onClose}>
                完成
              </button>
            </footer>
          </>
        ))}
      {dialog.mode === 'move' && (
        <FolderMoveForm
          dialog={dialog}
          folders={folders}
          busy={busy}
          blocked={moveBlocked}
          error={error}
          onClose={onClose}
          onMove={(items, folderId) => {
            const ids = items.map(({ id }) => id);
            const expectedFolderIds = Object.fromEntries(
              items.map(({ id, folderId }) => [id, folderId ?? null]),
            );
            return save(
              () => api('/materials/folder', 'PATCH', { ids, folderId, expectedFolderIds }),
              `已移动 ${ids.length} 张图片`,
              { ids, folderId },
            );
          }}
        />
      )}
    </Modal>
  );
}

function FolderMoveForm({
  dialog,
  folders,
  busy,
  blocked,
  error,
  onClose,
  onMove,
}: {
  dialog: MoveDialog;
  folders: MaterialFolderView[];
  busy: boolean;
  blocked: boolean;
  error: string;
  onClose(): void;
  onMove(items: MaterialView[], folderId: string | null): Promise<'conflict' | undefined>;
}) {
  const [destination, setDestination] = useState('');
  const [includeFiled, setIncludeFiled] = useState(false);
  const { items, batch } = dialog;
  const choices = [...folders, { id: UNFILED_MATERIALS, name: '未分类' }];
  const target = choices.find((folder) => folder.id === destination);
  const targetId = destination === UNFILED_MATERIALS ? null : destination;
  const currentId = items[0]?.folderId ?? null;
  const alreadyThere = items.filter((item) => (item.folderId ?? null) === targetId).length;
  const unfiled = items.filter((item) => !item.folderId && targetId !== null);
  const otherFolders = items.filter((item) => item.folderId && item.folderId !== targetId);
  const moving = batch
    ? includeFiled
      ? [...unfiled, ...otherFolders]
      : unfiled
    : items.filter((item) => (item.folderId ?? null) !== targetId);
  const canMove = Boolean(!blocked && target && moving.length);

  return (
    <form
      className="mat-folder-move-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && canMove) {
          void onMove(moving, targetId).then((result) => {
            if (result === 'conflict') setIncludeFiled(false);
          });
        }
      }}
    >
      <div className="mat-folder-dialog-body">
        <fieldset className="mat-folder-move-options" disabled={busy || blocked || !items.length}>
          <legend>目标文件夹</legend>
          <div className="mat-folder-move-list">
            {choices.map(({ id, name }) => {
              const current = !batch && id === (currentId ?? UNFILED_MATERIALS);
              const selected = id === destination;
              return (
                <label className="mat-folder-move-choice" key={id}>
                  <input
                    type="radio"
                    name="material-folder-destination"
                    value={id}
                    checked={selected}
                    disabled={current}
                    onChange={() => {
                      setDestination(id);
                      setIncludeFiled(false);
                    }}
                  />
                  <span className="mat-folder-move-option">
                    <Icon name="folder" size={17} />
                    <span>{name}</span>
                    {current && <small>当前位置</small>}
                    {selected && <Icon name="check" size={18} />}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        {target &&
          (batch ? (
            <>
              <ul className="mat-folder-move-summary" aria-label="移动预览" aria-live="polite">
                {unfiled.length > 0 && (
                  <li>
                    <span>有 {unfiled.length} 张未分类</span>
                  </li>
                )}
                {otherFolders.length > 0 && (
                  <li>
                    <span id="material-other-folder-count">
                      有 {otherFolders.length} 张已在其他文件夹中
                    </span>
                  </li>
                )}
                {alreadyThere > 0 && (
                  <li>
                    <span>
                      有 {alreadyThere} 张已在「{target.name}」中
                    </span>
                  </li>
                )}
              </ul>
              {otherFolders.length > 0 && (
                <label className="mat-folder-move-include">
                  <input
                    type="checkbox"
                    checked={includeFiled}
                    disabled={busy || blocked}
                    aria-describedby="material-other-folder-count"
                    onChange={(event) => setIncludeFiled(event.target.checked)}
                  />
                  依旧移动
                </label>
              )}
            </>
          ) : (
            <p className="mat-folder-move-path" role="status">
              <span>{materialFolderName(currentId, folders)}</span>
              <span aria-hidden="true">→</span>
              <span className="sr-only">移到</span>
              <strong>{target.name}</strong>
            </p>
          ))}
        {error && <ErrorNotice message={error} />}
      </div>
      <footer className="mat-folder-dialog-actions">
        <button className="outline" type="button" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button className="primary" type="submit" disabled={busy || !canMove}>
          {busy
            ? '移动中…'
            : !batch || !canMove
              ? '确认移动'
              : includeFiled
                ? `移动 ${moving.length} 张`
                : `归类 ${moving.length} 张未分类图片`}
        </button>
      </footer>
    </form>
  );
}
