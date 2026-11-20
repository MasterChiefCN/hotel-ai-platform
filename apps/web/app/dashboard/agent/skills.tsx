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
  const [knownCategories, setKnownCategories] = useState<string[]>([]);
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
          const discovered = result.items.map((item) => item.category).filter(Boolean);
          if (discovered.length) {
            setKnownCategories((prev) => [...new Set([...prev, ...discovered])]);
          }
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

  const maxSkills = data?.maxSkills ?? 2;
  const selectedCount = data?.selectedIds.length ?? 0;
  const quotaPercent = Math.min(100, Math.round((selectedCount / Math.max(1, maxSkills)) * 100));

  return (
    <>
      <button type="button" className="agent-toolbar-btn" onClick={() => setOpen(true)}>
        <Icon name="bulb" size={15} />
        {mode === 'auto'
          ? '技能 · 自动选用'
          : '技能 · 已启用 ' + selectedCount + ' 项' + (error ? ' · 需刷新' : '')}
      </button>
      {open && (
        <Modal
          title="技能选择"
          className="agent-skill-modal"
          busy={busy}
          onClose={() => setOpen(false)}
        >
          <header className="agent-skill-head">
            <div>
              <h2>技能选择</h2>
              <p>切换使用方式从下一次发送消息开始生效，服务端按轮锁定技能版本。</p>
            </div>
          </header>

          <div
            className="agent-skill-mode-switch"
            role="radiogroup"
            aria-label="使用方式"
            data-mode={mode}
          >
            <span className="agent-skill-mode-thumb" aria-hidden="true" />
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'auto'}
              className={'agent-skill-mode-btn' + (mode === 'auto' ? ' active' : '')}
              disabled={busy}
              onClick={() => onModeChange('auto')}
            >
              自动选用
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'manual'}
              className={'agent-skill-mode-btn' + (mode === 'manual' ? ' active' : '')}
              disabled={busy}
              onClick={() => onModeChange('manual')}
            >
              手动选择
            </button>
          </div>

          {mode === 'auto' ? (
            <div className="agent-skill-auto-card">
              <div className="agent-skill-auto-icon" aria-hidden="true">
                <Icon name="bulb" size={18} />
              </div>
              <div>
                <strong>已开启自动选用模式</strong>
                <p>从下一条消息开始，助手可按任务需要自动匹配并组合已发布的适用技能。</p>
              </div>
            </div>
          ) : (
            <div className="agent-skill-manual">
              <div className="agent-skill-quota">
                <div className="agent-skill-quota-head">
                  <span>手动启用配额（从下一次发送生效）</span>
                  <strong className="agent-skill-quota-count">
                    已启用 {selectedCount} / {maxSkills} 项
                  </strong>
                </div>
                <div className="agent-skill-quota-track" aria-hidden="true">
                  <span style={{ width: quotaPercent + '%' }} />
                </div>
              </div>

              {error && <p role="alert">{error}</p>}

              <div className="agent-skill-filters">
                <div className="agent-skill-search-wrap">
                  <Icon name="search" size={14} className="agent-skill-search-icon" />
                  <input
                    type="search"
                    aria-label="搜索技能"
                    value={search}
                    disabled={busy}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="搜索技能名称或说明…"
                  />
                  {search && (
                    <button
                      type="button"
                      className="agent-skill-search-clear"
                      aria-label="清除搜索"
                      disabled={busy}
                      onClick={() => {
                        setSearch('');
                        setPage(1);
                      }}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  )}
                </div>

                {knownCategories.length > 0 && (
                  <div className="agent-skill-cats" role="group" aria-label="分类筛选">
                    <button
                      type="button"
                      className={'agent-skill-cat-pill' + (category === '' ? ' active' : '')}
                      disabled={busy}
                      onClick={() => {
                        setCategory('');
                        setPage(1);
                      }}
                    >
                      全部
                    </button>
                    {knownCategories.map((cat) => (
                      <button
                        type="button"
                        key={cat}
                        className={'agent-skill-cat-pill' + (category === cat ? ' active' : '')}
                        disabled={busy}
                        onClick={() => {
                          setCategory(cat);
                          setPage(1);
                        }}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="agent-skill-list">
                {data?.items.map((row) => {
                  const quotaLocked = !row.userEnabled && selectedCount >= maxSkills;
                  return (
                    <article
                      key={row.id}
                      className={
                        'agent-skill-card' +
                        (row.userEnabled ? ' is-enabled' : '') +
                        (quotaLocked ? ' is-locked' : '')
                      }
                    >
                      <label>
                        <input
                          type="checkbox"
                          className="agent-skill-native-check"
                          checked={row.userEnabled}
                          disabled={busy || quotaLocked}
                          onChange={() => void toggle(row)}
                        />
                        <span className="agent-skill-check-visual" aria-hidden="true">
                          {row.userEnabled && <Icon name="check" size={13} />}
                        </span>
                        <span className="agent-skill-card-head">
                          <strong>{row.name}</strong>
                          <small>
                            {row.category} · V{row.version}
                          </small>
                        </span>
                      </label>
                      <p>{row.description}</p>
                    </article>
                  );
                })}
                {data?.total === 0 && (
                  <p className="agent-skill-empty">
                    {search || category
                      ? '没有匹配的技能。'
                      : '暂无可用技能，管理员发布后可在这里启用。'}
                  </p>
                )}
              </div>

              <div className="agent-skill-pagination">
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
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
