'use client';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  SkillMode,
  UserSkillPage,
  UserSkillView,
} from '../../../../../packages/contracts/src/agent-capabilities';
import type { PublicAgentShowcaseResponse } from '../../../../../packages/contracts/src/guest';
import Modal from '../../modal';
import { Icon } from '../../ui';

export function SkillSelector({
  mode,
  onModeChange,
  onChange,
  onReady,
  isGuest = false,
  guestSkills,
  onRequireAuth,
}: {
  mode: SkillMode;
  onModeChange: (mode: SkillMode) => void;
  onChange: (ids: string[]) => void;
  onReady: (ready: boolean) => void;
  isGuest?: boolean;
  guestSkills?: PublicAgentShowcaseResponse['skills'];
  onRequireAuth?: () => void;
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
    if (isGuest) {
      const items = guestSkills?.items ?? [];
      const categories = [...new Set(items.map((item) => item.category).filter(Boolean))];
      setKnownCategories(categories);
      const q = search.trim().toLowerCase();
      const filtered = items.filter((item) => {
        if (category && item.category !== category) return false;
        if (
          q &&
          !item.name.toLowerCase().includes(q) &&
          !item.description.toLowerCase().includes(q) &&
          !item.code.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
      const offset = (page - 1) * 20;
      const paged: UserSkillView[] = filtered.slice(offset, offset + 20).map((item) => ({
        id: item.id,
        code: item.code,
        name: item.name,
        description: item.description,
        category: item.category,
        autoSelectable: item.autoSelectable,
        status: 'ACTIVE',
        revision: 0,
        userEnabled: false,
      }));
      setData({
        items: paged,
        total: filtered.length,
        page,
        selectedIds: [],
        maxSkills: guestSkills?.maxSkills ?? 2,
      });
      onChange([]);
      onReady(true);
      setError('');
      return;
    }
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
  }, [open, path, onChange, onReady, isGuest, guestSkills, search, category, page]);

  async function toggle(row: UserSkillView) {
    if (isGuest) {
      onRequireAuth?.();
      return;
    }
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
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));
  const quotaFull = selectedCount >= maxSkills;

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
          <div className={'agent-skill-top' + (mode === 'manual' ? ' is-manual' : '')}>
            <header className="agent-skill-head">
              <div>
                <h2>技能选择</h2>
                <p>切换使用方式从下一次发送消息开始生效。</p>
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
          </div>

          {mode === 'auto' ? (
            <div className="agent-skill-auto-wrap">
              <div className="agent-skill-auto-card">
                <div className="agent-skill-auto-icon" aria-hidden="true">
                  <Icon name="bulb" size={18} />
                </div>
                <div>
                  <strong>已开启自动选用模式</strong>
                  <p>助手可按任务需要自动匹配并组合已启用的适用技能。</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="agent-skill-manual">
              {isGuest && (
                <p
                  className="agent-skill-error"
                  role="status"
                  style={{ background: '#f5f5f3', color: '#444440', borderColor: '#e2e2dc' }}
                >
                  游客可浏览平台技能目录；登录后可自定义启用技能与保存个人偏好。
                </p>
              )}
              <div className="agent-skill-toolbar">
                <div className={'agent-skill-quota' + (quotaFull ? ' is-full' : '')}>
                  <div className="agent-skill-quota-info">
                    <span>手动启用配额</span>
                    <small>
                      {quotaFull ? '已达上限，取消一项后可更换' : `最多同时启用 ${maxSkills} 项`}
                    </small>
                  </div>
                  <div className="agent-skill-quota-meter">
                    <div className="agent-skill-quota-track" aria-hidden="true">
                      <span style={{ width: quotaPercent + '%' }} />
                    </div>
                    <strong className="agent-skill-quota-count">
                      {selectedCount} / {maxSkills}
                    </strong>
                  </div>
                </div>

                {error && (
                  <p className="agent-skill-error" role="alert">
                    {error}
                  </p>
                )}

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
              </div>

              <div className="agent-skill-list">
                {!data && !error && <p className="agent-skill-loading">正在加载技能列表…</p>}
                {data?.items.map((row) => {
                  const quotaLocked = !row.userEnabled && quotaFull;
                  const checkId = 'agent-skill-check-' + row.id;
                  const titleId = 'agent-skill-title-' + row.id;
                  const descId = 'agent-skill-desc-' + row.id;
                  return (
                    <article
                      key={row.id}
                      className={
                        'agent-skill-card' +
                        (row.userEnabled ? ' is-enabled' : '') +
                        (quotaLocked ? ' is-locked' : '')
                      }
                    >
                      <label htmlFor={checkId} className="agent-skill-card-label">
                        <input
                          id={checkId}
                          type="checkbox"
                          className="agent-skill-native-check"
                          aria-labelledby={titleId}
                          aria-describedby={row.description ? descId : undefined}
                          checked={row.userEnabled}
                          disabled={busy || quotaLocked}
                          onChange={() => void toggle(row)}
                        />
                        <span className="agent-skill-check-visual" aria-hidden="true">
                          {row.userEnabled && <Icon name="check" size={12} />}
                        </span>
                        <span className="agent-skill-card-body">
                          <span className="agent-skill-card-head">
                            <strong id={titleId} className="agent-skill-card-title">
                              {row.name}
                            </strong>
                            <span className="agent-skill-card-meta">
                              {row.userEnabled && (
                                <span className="agent-skill-state-pill">已启用</span>
                              )}
                              {quotaLocked && (
                                <span className="agent-skill-locked-pill">配额已满</span>
                              )}
                              {row.category && (
                                <span className="agent-skill-cat-tag">{row.category}</span>
                              )}
                            </span>
                          </span>
                          {row.description && (
                            <span id={descId} className="agent-skill-card-desc">
                              {row.description}
                            </span>
                          )}
                        </span>
                      </label>
                    </article>
                  );
                })}
                {data?.total === 0 && (
                  <div className="agent-skill-empty">
                    <p>
                      {search || category
                        ? '没有匹配的技能。'
                        : '暂无可用技能，管理员发布后可在这里启用。'}
                    </p>
                    {(search || category) && (
                      <button
                        type="button"
                        className="agent-skill-reset-btn"
                        disabled={busy}
                        onClick={() => {
                          setSearch('');
                          setCategory('');
                          setPage(1);
                        }}
                      >
                        重置筛选
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="agent-skill-pagination">
                <span className="agent-skill-page-meta">
                  共 {total} 项 · 第 {page} / {totalPages} 页
                </span>
                <div className="agent-skill-page-actions">
                  {!isGuest && (
                    <>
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
                        <Icon name="refresh" size={13} />
                        刷新
                      </button>
                      <span className="agent-skill-page-sep" aria-hidden="true" />
                    </>
                  )}
                  <button
                    type="button"
                    className="outline"
                    disabled={busy || page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    className="outline"
                    disabled={busy || !data || page * 20 >= data.total}
                    onClick={() => setPage(page + 1)}
                  >
                    下一页
                  </button>
                </div>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
