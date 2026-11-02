'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import {
  agentStates,
  type AgentCatalog,
  type AgentMemoryView,
  type AgentTaskView,
  type SearchSource,
} from '../../../../../packages/contracts/src/agent';
import { operationText } from '../../../../../packages/contracts/src/operations';
import { PageHeading, ErrorNotice, Skeleton, date, Icon } from '../../ui';
import Modal from '../../modal';
import ReferencePicker from '../reference-picker';
import { useDashboard } from '../shell';

type TaskPage = {
  page: number;
  total: number;
  items: { id: string; title: string; updatedAt: string; status: string }[];
};
const active = ['QUEUED', 'RUNNING', 'WAITING_TOOL', 'RECONCILIATION'];
const labels: Record<string, string> = {
  planner: '整理需求',
  read_profile: '读取酒店资料',
  find_materials: '查找素材',
  read_creation: '读取创作版本',
  generate_copy: '生成文案',
  revise_copy: '调整文案',
  generate_image: '制作配图',
  revise_image: '调整图片',
  get_job_result: '查询生成结果',
  update_profile: '更新酒店资料',
  update_preferences: '更新创作偏好',
  web_search: '联网搜索',
  read_webpage: '阅读网页',
};
function CitedText({ text, sources }: { text: string; sources: SearchSource[] }) {
  return (
    <>
      {text.split(/(\[\d{1,4}\])/g).map((part, i) => {
        const n = /^\[(\d+)\]$/.exec(part),
          source = n ? sources.find((s) => s.number === Number(n[1])) : undefined;
        return source ? (
          <a
            key={i}
            className="agent-citation"
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            title={source.title}
            aria-label={'来源 ' + source.number + '：' + source.title}
          >
            {part}
          </a>
        ) : (
          part
        );
      })}
    </>
  );
}
function readable(raw: string) {
  if (!raw.startsWith('{')) return raw;
  return [...raw.matchAll(/"(?:title|body|narration)"\s*:\s*"((?:\\.|[^"\\])*)/g)]
    .map((m) => {
      try {
        return JSON.parse('"' + m[1]!.replace(/\\$/, '') + '"') as string;
      } catch {
        return '';
      }
    })
    .filter(Boolean)
    .join('\n\n');
}
function statusMessage(value: string) {
  if (value === 'MEMORY_CHANGED') return '酒店资料已更新，后续步骤已停止。可以发送新的要求继续。';
  return /^[A-Z][A-Z_]+$/.test(value) ? '此步骤未完成，请查看原请求状态或补充要求。' : value;
}
function MemoryEditor({
  value,
  onClose,
  onSaved,
}: {
  value: AgentMemoryView;
  onClose(): void;
  onSaved(v: AgentMemoryView): void;
}) {
  const [groups, setGroups] = useState(['', '', '']);
  const [extra, setExtra] = useState(value.facts),
    [preferences, setPreferences] = useState(value.preferences.join('\n')),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const names = ['酒店名称与位置', '酒店定位与特色', '主要客群'];
  async function save(clear = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const facts = clear
        ? ''
        : [...groups.map((v, i) => (v.trim() ? names[i] + '：' + v.trim() : '')), extra.trim()]
            .filter(Boolean)
            .join('\n');
      const next = await api<AgentMemoryView>('/agent/memory', 'PATCH', {
        ...value,
        facts,
        preferences: clear
          ? []
          : preferences
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean),
        onboardingDismissed: true,
      });
      onSaved(next);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="我的资料" onClose={onClose} busy={busy} className="agent-memory-modal">
      <h2>我的资料</h2>
      <p className="muted">
        告诉助手酒店的位置、特色和客群，之后创作时会自动参考。所有项目均可留空。
      </p>
      {error && <ErrorNotice message={error} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h3>酒店资料</h3>
        {names.map((name, i) => (
          <label key={name}>
            {name}
            <textarea
              rows={2}
              maxLength={600}
              value={groups[i]}
              placeholder={
                [
                  '酒店名称、所在城市或区域',
                  '酒店类型、已确认的特色与服务',
                  '亲子家庭、商务客或周末度假客',
                ][i]
              }
              onChange={(e) => setGroups(groups.map((v, n) => (n === i ? e.target.value : v)))}
            />
          </label>
        ))}
        <label>
          已有资料与其他信息
          <textarea
            rows={4}
            maxLength={1600}
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
        </label>
        <h3>创作偏好</h3>
        <label>
          品牌语气、常用风格或禁用词，每行一项
          <textarea
            rows={4}
            maxLength={2400}
            value={preferences}
            placeholder="自然可信，不夸张宣传"
            onChange={(e) => setPreferences(e.target.value)}
          />
        </label>
        <div className="agent-actions">
          <button className="primary" disabled={busy}>
            保存资料
          </button>
          <button
            type="button"
            className="text-button danger"
            disabled={busy}
            onClick={() => void save(true)}
          >
            清空长期资料与偏好
          </button>
        </div>
      </form>
    </Modal>
  );
}
export default function AgentPage() {
  const { refresh, user } = useDashboard();
  const [catalog, setCatalog] = useState<AgentCatalog>(),
    [memory, setMemory] = useState<AgentMemoryView>(),
    [history, setHistory] = useState<TaskPage>(),
    [task, setTask] = useState<AgentTaskView>(),
    [taskId, setTaskId] = useState(''),
    [showHistory, setShowHistory] = useState(false),
    [page, setPage] = useState(1),
    [message, setMessage] = useState(''),
    [webSearch, setWebSearch] = useState(false),
    [refs, setRefs] = useState<SelectedReference[]>([]),
    [uploading, setUploading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [editor, setEditor] = useState(false),
    [target, setTarget] = useState(''),
    [tab, setTab] = useState('conversation'),
    [filter, setFilter] = useState('all'),
    [rename, setRename] = useState(false),
    [title, setTitle] = useState('');
  const alive = useRef(true),
    lock = useRef(false),
    requestKey = useRef(''),
    pendingBody = useRef('');
  const run = task?.runs.find((r) => active.includes(r.status)) ?? task?.runs[0],
    running = !!run && active.includes(run.status);
  function navigate(id = '') {
    window.history.pushState({}, '', id ? '?task=' + encodeURIComponent(id) : '/dashboard/agent');
    setTaskId(id);
    setTask(undefined);
    setTarget('');
    setShowHistory(false);
    setError('');
  }
  async function loadHistory(p = page) {
    try {
      const h = await api<TaskPage>('/agent/tasks?page=' + p);
      if (alive.current) setHistory(h);
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    }
  }
  useEffect(() => {
    alive.current = true;
    const restore = () => {
      setTaskId(new URLSearchParams(window.location.search).get('task') ?? '');
      setTask(undefined);
      setTarget('');
    };
    restore();
    window.addEventListener('popstate', restore);
    void Promise.all([api<AgentCatalog>('/agent/catalog'), api<AgentMemoryView>('/agent/memory')])
      .then(([c, m]) => {
        if (alive.current) {
          setCatalog(c);
          setMemory(m);
        }
      })
      .catch((e) => {
        if (alive.current) setError(messageOf(e));
      });
    return () => {
      alive.current = false;
      window.removeEventListener('popstate', restore);
    };
  }, []);
  useEffect(() => {
    void loadHistory();
  }, [page, showHistory]);
  useEffect(() => {
    if (!taskId) return;
    let current = true;
    void api<AgentTaskView>('/agent/tasks/' + taskId)
      .then((v) => {
        if (current) setTask(v);
      })
      .catch((e) => {
        if (current) setError(messageOf(e));
      });
    const events = new EventSource('/api/v1/agent/tasks/' + taskId + '/events');
    events.addEventListener('state', (event) => {
      try {
        const value = JSON.parse((event as MessageEvent<string>).data) as AgentTaskView;
        if (current && value.id === taskId)
          setTask((old) => (!old || value.revision >= old.revision ? value : old));
      } catch {
        if (current) setError('任务状态读取失败，请刷新');
      }
    });
    events.addEventListener('expired', () => {
      events.close();
      if (current) setError('会话或任务状态已变化，请刷新');
    });
    return () => {
      current = false;
      events.close();
    };
  }, [taskId]);
  useEffect(() => {
    if (task && !running) {
      void refresh();
      void api<AgentMemoryView>('/agent/memory')
        .then((v) => {
          if (alive.current) setMemory(v);
        })
        .catch(() => {});
    }
  }, [task?.id, run?.status]);
  async function submit() {
    if (lock.current || uploading || !message.trim() || !catalog?.ready) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body = {
          message: message.trim(),
          materialIds: refs.map((r) => r.id),
          webSearch: webSearch && !!catalog?.searchEnabled,
          ...(target ? { targetArtifactId: target } : {}),
        },
        fingerprint = JSON.stringify({ taskId, ...body });
      if (pendingBody.current !== fingerprint) {
        pendingBody.current = fingerprint;
        requestKey.current = crypto.randomUUID();
      }
      const v = await api<AgentTaskView>(
        taskId ? '/agent/tasks/' + taskId + '/messages' : '/agent/tasks',
        'POST',
        { ...body, idempotencyKey: requestKey.current },
      );
      if (!alive.current) return;
      if (!taskId) navigate(v.id);
      setTask(v);
      setMessage('');
      setRefs([]);
      setTarget('');
      requestKey.current = '';
      pendingBody.current = '';
      if (running) setNotice('补充要求已排队，将在当前步骤结束后处理');
      setTab('conversation');
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function change(action: 'stop' | 'delete' | 'rename') {
    if (!task || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api(
        '/agent/tasks/' + task.id + (action === 'stop' ? '/stop' : ''),
        action === 'stop' ? 'POST' : action === 'delete' ? 'DELETE' : 'PATCH',
        action === 'rename' ? { title } : {},
      );
      if (action === 'delete') {
        navigate();
        void loadHistory();
      } else {
        setTask(await api<AgentTaskView>('/agent/tasks/' + task.id));
        setRename(false);
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('已复制');
    } catch {
      setError('复制失败，可在创作页面复制或下载');
    }
  }
  async function download(id: string) {
    try {
      const v = await api<{ url: string }>('/materials/' + id + '/download');
      const a = document.createElement('a');
      a.href = v.url;
      a.download = '智宿AI原图';
      a.rel = 'noopener';
      a.click();
    } catch (e) {
      setError(messageOf(e));
    }
  }
  const composer = (
    <form
      className="agent-composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {target && (
        <div className="agent-target">
          正在调整选中成果
          <button type="button" className="text-button" onClick={() => setTarget('')}>
            取消选择
          </button>
        </div>
      )}
      <label className="sr-only" htmlFor="agent-message">
        创作需求
      </label>
      <textarea
        id="agent-message"
        rows={task ? 3 : 5}
        maxLength={2500}
        placeholder={task ? '继续描述你想调整的内容……' : '帮我用客房照片，做一套周末亲子推广内容……'}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      <ReferencePicker
        compact
        value={refs}
        onChange={setRefs}
        maximum={9}
        disabled={busy}
        onBusyChange={setUploading}
      />
      <div className="agent-actions">
        {catalog?.searchEnabled && (
          <label className="agent-search-toggle">
            <input
              type="checkbox"
              checked={webSearch}
              onChange={(e) => setWebSearch(e.target.checked)}
              disabled={busy}
            />
            联网搜索
          </label>
        )}
        <button type="button" className="text-button" onClick={() => setEditor(true)}>
          我的资料
        </button>
        <button
          className="primary"
          disabled={busy || uploading || !message.trim() || !catalog?.ready}
        >
          {running ? '发送补充要求' : task ? '发送' : '开始创作'} <Icon name="arrow" size={16} />
        </button>
      </div>
    </form>
  );
  return (
    <div className="agent-page">
      <PageHeading
        title={task?.title ?? '智能助手'}
        description={
          task
            ? (agentStates[run?.status ?? ''] ?? '正在读取任务')
            : '描述你的目标，我来整理资料、创作文案与配图。'
        }
      >
        <div className="agent-actions">
          <button
            className="outline"
            onClick={() => {
              setShowHistory(!showHistory);
              void loadHistory();
            }}
          >
            任务记录
          </button>
          {task && (
            <button className="outline" onClick={() => navigate()}>
              新建任务
            </button>
          )}
          {running && (
            <button
              className="outline"
              disabled={busy || run?.stopRequested}
              onClick={() => void change('stop')}
            >
              {run?.stopRequested ? '正在停止后续步骤' : '停止任务'}
            </button>
          )}
        </div>
      </PageHeading>
      {error && <ErrorNotice message={error} />}
      <div role="status" aria-live="polite">
        {notice}
      </div>
      {catalog && !catalog.ready && (
        <p className="agent-info">智能助手尚未配置就绪，请联系管理员。你仍可完善酒店资料。</p>
      )}
      {!catalog && !error && <Skeleton label="正在加载智能助手" />}
      {showHistory ? (
        <section className="agent-history">
          <h2>任务记录</h2>
          {history?.items.length === 0 && <p className="muted">还没有任务，从一个想法开始创作。</p>}
          {history?.items.map((t) => (
            <button className="agent-task-row" key={t.id} onClick={() => navigate(t.id)}>
              <span>
                {t.title}
                <small>{date(t.updatedAt)}</small>
              </span>
              <span>
                {agentStates[t.status] ?? t.status} <Icon name="arrow" size={16} />
              </span>
            </button>
          ))}
          {history && history.total > 12 && (
            <div className="agent-pagination">
              <button className="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <span>第 {page} 页</span>
              <button
                className="outline"
                disabled={page * 12 >= history.total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </section>
      ) : task ? (
        <>
          <div className="agent-task-tools">
            <button
              className="text-button"
              onClick={() => {
                setTitle(task.title);
                setRename(true);
              }}
            >
              重命名任务
            </button>
            <button
              className="text-button danger"
              disabled={busy}
              onClick={() => void change('delete')}
            >
              删除记录
            </button>
          </div>
          <div className="tabs agent-mobile-tabs">
            <button
              className={tab === 'conversation' ? 'active' : ''}
              onClick={() => setTab('conversation')}
            >
              对话
            </button>
            <button className={tab === 'results' ? 'active' : ''} onClick={() => setTab('results')}>
              成果
            </button>
          </div>
          <div className="agent-workspace">
            <section
              className={
                'agent-panel agent-chat ' + (tab === 'conversation' ? 'mobile-selected' : '')
              }
            >
              <h2>需求与对话</h2>
              <div className="agent-messages">
                {task.messages.map((m) => (
                  <div key={m.id} className={'agent-message ' + m.role}>
                    <span className="agent-avatar">
                      {m.role === 'user' ? (
                        (user.displayName ?? user.username).slice(0, 1)
                      ) : (
                        <Icon name="bulb" size={18} />
                      )}
                    </span>
                    <div>
                      <p>
                        <CitedText text={m.content} sources={task.sources} />
                      </p>
                      <small>{date(m.createdAt)}</small>
                    </div>
                  </div>
                ))}
              </div>
              {run && (
                <ol className="agent-steps" aria-label="执行步骤">
                  {run.steps.map((s) => (
                    <li key={s.id}>
                      <span className={'agent-step-mark ' + s.status}>
                        {s.status === 'SUCCEEDED' ? '✓' : s.status === 'FAILED' ? '!' : '·'}
                      </span>
                      <span>
                        {labels[s.name] ?? '处理任务'}
                        <small>
                          {s.status === 'SUCCEEDED'
                            ? '已完成'
                            : s.status === 'FAILED'
                              ? statusMessage(s.errorCode ?? '未完成')
                              : s.status === 'RECONCILIATION'
                                ? '等待核对'
                                : '处理中'}
                        </small>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {run?.errorCode && <p className="agent-info">{statusMessage(run.errorCode)}</p>}
              {task.sources.length > 0 && (
                <details className="agent-sources" open>
                  <summary>参考来源 · {task.sources.length}</summary>
                  <ol>
                    {task.sources.map((s) => (
                      <li key={s.id} id={'source-' + s.number}>
                        <a href={s.url} target="_blank" rel="noopener noreferrer">
                          [{s.number}] {s.title} ↗
                        </a>
                        <small>
                          {new URL(s.url).hostname}
                          {s.publishedAt ? ' · 发布于 ' + date(s.publishedAt) : ''} · 检索于{' '}
                          {date(s.retrievedAt)}
                        </small>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {composer}
            </section>
            <section
              className={
                'agent-panel agent-results ' + (tab === 'results' ? 'mobile-selected' : '')
              }
            >
              <div className="agent-results-heading">
                <h2>创作成果</h2>
                <Link href="/dashboard/materials">查看素材库 ↗</Link>
              </div>
              <div className="tabs">
                {[
                  ['all', '全部成果'],
                  ['copy', '文案'],
                  ['image', '图片'],
                ].map(([v, label]) => (
                  <button
                    key={v}
                    className={filter === v ? 'active' : ''}
                    onClick={() => setFilter(v!)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {!task.artifacts.length && (
                <p className="muted">
                  {running ? '正在整理需求，成果将逐步显示在这里。' : '本任务还没有生成成果。'}
                </p>
              )}
              {task.artifacts
                .filter((a) => filter === 'all' || (filter === 'copy' ? a.operation : a.visual))
                .map((a) => (
                  <article
                    className={'agent-artifact ' + (target === a.id ? 'selected' : '')}
                    key={a.id}
                  >
                    {a.operation ? (
                      <>
                        <div className="agent-artifact-heading">
                          <strong>{a.operation.template.name}</strong>
                          <span>V{a.operation.sequence}</span>
                        </div>
                        <h3>{a.operation.output?.title ?? '文案结果'}</h3>
                        {a.operation.output?.sections.map((s, i) => (
                          <section key={i}>
                            <strong>{s.heading}</strong>
                            <p>
                              <CitedText text={s.body} sources={task.sources} />
                            </p>
                          </section>
                        ))}
                        {!a.operation.output && <pre>{a.operation.rawText}</pre>}
                        <div className="agent-actions">
                          <button
                            className="outline"
                            onClick={() =>
                              void copy(
                                a.operation!.output
                                  ? operationText(a.operation!.output)
                                  : a.operation!.rawText,
                              )
                            }
                          >
                            复制文案
                          </button>
                          <Link
                            className="outline"
                            href={
                              '/dashboard/operations?creation=' +
                              a.operationCreationId +
                              '&revision=' +
                              a.operation.id
                            }
                          >
                            在运营策划中打开 ↗
                          </Link>
                          <button
                            className="text-button"
                            onClick={() => {
                              setTarget(a.id);
                              setTab('conversation');
                            }}
                          >
                            调整此文案
                          </button>
                        </div>
                      </>
                    ) : a.visual ? (
                      <>
                        <div className="agent-artifact-heading">
                          <strong>{a.visual.template.name}</strong>
                          <span>V{a.visual.sequence}</span>
                        </div>
                        {a.visual.thumbnailUrl ? (
                          <img src={a.visual.thumbnailUrl} alt="生成图片预览" />
                        ) : (
                          <p className="muted">图片已删除或暂不可用</p>
                        )}
                        <div className="agent-actions">
                          <button
                            className="outline"
                            disabled={!a.visual.generation.assets.some((m) => m.available)}
                            onClick={() =>
                              void download(
                                a.visual!.generation.assets.find((m) => m.available)!.id,
                              )
                            }
                          >
                            下载原图
                          </button>
                          <Link
                            className="outline"
                            href={
                              '/dashboard/visual-factory?creation=' +
                              a.visualCreationId +
                              '&revision=' +
                              a.visual.id
                            }
                          >
                            在视图工厂中打开 ↗
                          </Link>
                          <button
                            className="text-button"
                            onClick={() => {
                              setTarget(a.id);
                              setTab('conversation');
                            }}
                          >
                            调整此图片
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="muted">原创作已删除</p>
                    )}
                  </article>
                ))}
              {run?.steps
                .filter((s) => s.status === 'WAITING' && s.preview)
                .map((s) => (
                  <section className="agent-stream" key={s.id}>
                    <h3>{labels[s.name]}中…</h3>
                    <pre>{readable(s.preview)}</pre>
                  </section>
                ))}
            </section>
          </div>
        </>
      ) : taskId ? (
        <Skeleton label="正在读取任务" />
      ) : (
        <>
          <div className="agent-welcome">
            <p>你好，{user.displayName ?? user.username}</p>
            <h2>从一个想法，开始一整套创作</h2>
          </div>
          {memory && !memory.onboardingDismissed && (
            <section className="agent-onboarding">
              <div>
                <h3>让助手更了解你的酒店</h3>
                <p>
                  告诉我酒店的位置、特色和主要客群，之后创作时我会自动参考。你也可以先开始，稍后补充。
                </p>
              </div>
              <div className="agent-actions">
                <button className="outline" onClick={() => setEditor(true)}>
                  完善酒店资料
                </button>
                <button
                  className="text-button"
                  onClick={() => {
                    void api<AgentMemoryView>('/agent/memory', 'PATCH', {
                      ...memory,
                      onboardingDismissed: true,
                    })
                      .then(setMemory)
                      .catch((e) => setError(messageOf(e)));
                  }}
                >
                  稍后填写
                </button>
              </div>
            </section>
          )}
          {composer}
          <div className="agent-starters">
            {[
              ['活动推广', '帮我设计一套酒店周末推广内容。'],
              ['内容改写', '帮我把下面的文案改得更自然：'],
              ['图片创作', '帮我结合客房照片制作一张宣传图片。'],
            ].map(([name, prompt]) => (
              <button key={name} className="agent-starter" onClick={() => setMessage(prompt!)}>
                <Icon name={name === '图片创作' ? 'image' : 'document'} />
                <strong>{name}</strong>
                <Icon name="arrow" size={16} />
              </button>
            ))}
          </div>
          <section className="agent-history">
            <div className="agent-results-heading">
              <h2>最近任务</h2>
              <button className="text-button" onClick={() => setShowHistory(true)}>
                查看全部 →
              </button>
            </div>
            {history?.items.slice(0, 4).map((t) => (
              <button className="agent-task-row" key={t.id} onClick={() => navigate(t.id)}>
                <span>{t.title}</span>
                <span>
                  {agentStates[t.status] ?? t.status} <Icon name="arrow" size={16} />
                </span>
              </button>
            ))}
          </section>
        </>
      )}
      {editor && memory && (
        <MemoryEditor
          value={memory}
          onClose={() => setEditor(false)}
          onSaved={(v) => {
            setMemory(v);
            setEditor(false);
            setNotice('酒店资料与创作偏好已保存');
          }}
        />
      )}
      {rename && (
        <Modal title="重命名任务" onClose={() => setRename(false)} busy={busy}>
          <h2>重命名任务</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void change('rename');
            }}
          >
            <label>
              任务名称
              <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <button className="primary" disabled={busy || !title.trim()}>
              保存名称
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
