'use client';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  SkillMode,
  UserSkillPage,
  UserSkillView,
} from '../../../../../packages/contracts/src/agent-capabilities';
import Modal from '../../modal';
import { Icon } from '../../ui';

export function SkillSelector({
  mode,
  onModeChange,
  onChange,
  onReady,
}: {
  mode: SkillMode;
  onModeChange: (mode: SkillMode) => void;
  onChange: (ids: string[]) => void;
  onReady: (ready: boolean) => void;
}) {
  const requestSerial = useRef(0);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<UserSkillPage>();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path =
    '/agent/skills?page=' +
    page +
    '&search=' +
    encodeURIComponent(search) +
    '&category=' +
    encodeURIComponent(category);
  useEffect(() => {
    let alive = true;
    const serial = ++requestSerial.current;
    const timer = setTimeout(() => {
      void api<UserSkillPage>(path)
        .then((result) => {
          if (!alive || serial !== requestSerial.current) return;
          setData(result);
          onChange(result.selectedIds);
          onReady(true);
          setError('');
        })
        .catch((e) => {
          if (alive && serial === requestSerial.current) {
            setError(messageOf(e));
            onReady(false);
          }
        });
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, path, onChange, onReady]);
  async function toggle(row: UserSkillView) {
    ++requestSerial.current;
    const previous = data;
    setData((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) =>
              item.id === row.id ? { ...item, userEnabled: !row.userEnabled } : item,
            ),
          }
        : current,
    );
    setBusy(true);
    onReady(false);
    setError('');
    try {
      await api('/agent/skills/' + row.id + '/preference', 'PATCH', {
        revision: row.revision,
        enabled: !row.userEnabled,
      });
      const result = await api<UserSkillPage>(path);
      setData(result);
      onChange(result.selectedIds);
      onReady(true);
    } catch (e) {
      setData(previous);
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="agent-toolbar-btn" onClick={() => setOpen(true)}>
        <Icon name="bulb" size={15} />
        {mode === 'auto'
          ? '技能 · 自动选用'
          : '技能 · 已启用 ' + (data?.selectedIds.length ?? 0) + ' 项' + (error ? ' · 需刷新' : '')}
      </button>
      {open && (
        <Modal title="技能选择" busy={busy} onClose={() => setOpen(false)}>
          <h2>技能选择</h2>
          <div className="generation-form">
            <label>
              使用方式
              <select
                value={mode}
                disabled={busy}
                onChange={(e) => onModeChange(e.target.value === 'auto' ? 'auto' : 'manual')}
              >
                <option value="manual">手动选择</option>
                <option value="auto">自动选用</option>
              </select>
            </label>
          </div>
          {mode === 'auto' ? (
            <p>从下一条消息开始，助手会按任务需要，从平台允许自动选用的技能中选择。</p>
          ) : (
            <>
              <p>
                启用后，助手会按任务需要使用。从下一次发送消息开始生效；最多启用{' '}
                {data?.maxSkills ?? 2} 项。
              </p>
              {error && <p role="alert">{error}</p>}
              <div className="generation-form">
                <label>
                  搜索技能
                  <input
                    value={search}
                    disabled={busy}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="名称或说明"
                  />
                </label>
                <label>
                  分类筛选
                  <input
                    value={category}
                    disabled={busy}
                    onChange={(e) => {
                      setCategory(e.target.value);
                      setPage(1);
                    }}
                    placeholder="输入分类，留空显示全部"
                  />
                </label>
              </div>
              <div className="agent-skill-list">
                {data?.items.map((row) => (
                  <article key={row.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={row.userEnabled}
                        disabled={
                          busy || (!row.userEnabled && data.selectedIds.length >= data.maxSkills)
                        }
                        onChange={() => void toggle(row)}
                      />
                      <strong>{row.name}</strong>
                    </label>
                    <small>
                      {row.category} · V{row.version}
                    </small>
                    <p>{row.description}</p>
                  </article>
                ))}
                {data?.total === 0 && (
                  <p>
                    {search || category
                      ? '没有匹配的技能。'
                      : '暂无可用技能，管理员发布后可在这里启用。'}
                  </p>
                )}
              </div>
              <div className="material-actions">
                <button
                  type="button"
                  className="outline"
                  disabled={busy || page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  上一页
                </button>
                <span>
                  第 {page} 页 · 共 {data?.total ?? 0} 项
                </span>
                <button
                  type="button"
                  className="outline"
                  disabled={busy || !data || page * 20 >= data.total}
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void api<UserSkillPage>(path)
                      .then((v) => {
                        setData(v);
                        onChange(v.selectedIds);
                        onReady(true);
                        setError('');
                      })
                      .catch((e) => setError(messageOf(e)))
                      .finally(() => setBusy(false));
                  }}
                >
                  刷新
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
