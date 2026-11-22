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

export type FolderDialog = { mode: 'create' | 'manage' } | { mode: 'move'; items: MaterialView[] };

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
    { id: '', name: '全部图片' },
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
}: {
  dialog: FolderDialog;
  folders: MaterialFolderView[];
  onClose(): void;
  onSaved(message: string, deletedId?: string): void;
}) {
  const [name, setName] = useState('');
  const [destination, setDestination] = useState('');
  const [removing, setRemoving] = useState<MaterialFolderView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const title =
    dialog.mode === 'move'
      ? '移动到文件夹'
      : dialog.mode === 'create'
        ? '新建文件夹'
        : removing
          ? '删除文件夹'
          : '管理文件夹';
  const className =
    dialog.mode === 'move'
      ? ''
      : dialog.mode === 'manage'
        ? 'mat-folder-modal mat-folder-manage-modal'
        : 'mat-folder-modal';

  async function save(action: () => Promise<unknown>, message: string, deletedId?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      onSaved(message, deletedId);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={title} className={className} busy={busy} onClose={onClose}>
      {dialog.mode === 'move' ? (
        <h2>{title}</h2>
      ) : (
        <header className="mat-folder-dialog-head">
          <span className={`mat-folder-dialog-icon${removing ? ' is-danger' : ''}`}>
            <Icon
              name={dialog.mode === 'create' ? 'folderPlus' : removing ? 'trash' : 'folder'}
              size={22}
            />
          </span>
          <h2>{title}</h2>
        </header>
      )}
      {error && dialog.mode === 'move' && <ErrorNotice message={error} />}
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
                    removing.id,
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
        <form
          className="mat-rename-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save(
              () =>
                api('/materials/folder', 'PATCH', {
                  ids: dialog.items.map(({ id }) => id),
                  folderId: destination === UNFILED_MATERIALS ? null : destination,
                }),
              `已移动 ${dialog.items.length} 张图片`,
            );
          }}
        >
          <label>
            选择文件夹
            <select
              autoFocus
              required
              disabled={busy}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
            >
              <option value="" disabled>
                请选择
              </option>
              <MaterialFolderOptions folders={folders} />
            </select>
          </label>
          <button className="primary" type="submit" disabled={busy || !destination}>
            确认移动
          </button>
        </form>
      )}
    </Modal>
  );
}
