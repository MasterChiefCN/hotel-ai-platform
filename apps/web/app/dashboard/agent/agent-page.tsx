'use client';
import { useGenerationLimits, ContentTextarea } from '../content-limits';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import { useRouter } from 'next/navigation';
import { downloadMaterial } from '../../../../../packages/client/src/download';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import { generationFailureMessage } from '../../../../../packages/contracts/src/generation';
import {
  agentStates,
  type AgentCatalog,
  type AgentMemoryView,
  type AgentTaskView,
  type AgentActionProposalView,
} from '../../../../../packages/contracts/src/agent';
import { ErrorNotice, Skeleton, date, Icon } from '../../ui';
import Modal from '../../modal';
import ReferencePicker from '../reference-picker';
import { useDashboard } from '../shell';
import MemoryEditor from './memory-editor';
import RichText from './rich-text';
import ActionProposal from './action-proposal';
import ArtifactPreview, {
  ArtifactCard,
  artifactGroups,
  artifactName,
  type Artifact,
} from './artifacts';

type TaskPage = {
  page: number;
  total: number;
  items: { id: string; title: string; updatedAt: string; status: string }[];
};
type Run = AgentTaskView['runs'][number];
const active = ['QUEUED', 'RUNNING', 'WAITING_TOOL'];
const labels: Record<string, string> = {
  planner: '整理需求',
  propose_action: '提出创作建议',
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
function statusMessage(value: string) {
  if (value === 'AGENT_PROFILE_INCOMPLETE') return '请完善酒店资料与偏好后，发送新的要求继续。';
  if (value === 'MEMORY_CHANGED') return '酒店资料已更新，后续步骤已停止。可以发送新的要求继续。';
  return /^[A-Z][A-Z_0-9]+$/.test(value) ? generationFailureMessage(value) : value;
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
function Execution({ run }: { run: Run }) {
  const current = run.steps.find((s) => !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(s.status));
  const summary =
    run.stopRequested && active.includes(run.status)
      ? '正在停止后续步骤'
      : active.includes(run.status) && current
        ? (labels[current.name] ?? '处理任务')
        : (agentStates[run.status] ?? '等待处理');
  return (
    <details className="agent-execution">
      <summary>
        <span className={'agent-run-dot ' + run.status} />
        <span>{summary}</span>
        <small>{run.steps.length ? run.steps.length + ' 个步骤' : '任务状态'}</small>
      </summary>
      <ol className="agent-steps">
        {run.steps.map((s) => (
          <li key={s.id}>
            <span className={'agent-step-mark ' + s.status}>
              {s.status === 'SUCCEEDED' ? (
                <Icon name="check" size={14} />
              ) : s.status === 'FAILED' ? (
                '!'
              ) : (
                '·'
              )}
            </span>
            <span>
              {labels[s.name] ?? '处理任务'}
              <small>
                {s.status === 'SUCCEEDED'
                  ? '已完成'
                  : s.status === 'FAILED'
                    ? statusMessage(s.errorCode ?? 'FAILED')
                    : s.status === 'RECONCILIATION'
                      ? '等待核对'
                      : s.status === 'CANCELLED'
                        ? '已停止'
                        : '处理中'}
              </small>
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

export default function AgentWorkspace() {
  const limits = useGenerationLimits();
  const router = useRouter();
  const { refresh, user, agentView } = useDashboard();
  const savedView = useRef(agentView.current),
    latestView = useRef(agentView.current);
  const [catalog, setCatalog] = useState<AgentCatalog>(),
    [memory, setMemory] = useState<AgentMemoryView>();
  const [history, setHistory] = useState<TaskPage>(),
    [historyError, setHistoryError] = useState(''),
    [page, setPage] = useState(1);
  const [task, setTask] = useState<AgentTaskView>(),
    [taskId, setTaskId] = useState(savedView.current.taskId),
    [taskError, setTaskError] = useState('');
  const [message, setMessage] = useState(savedView.current.message),
    [webSearch, setWebSearch] = useState(savedView.current.webSearch),
    [refs, setRefs] = useState<SelectedReference[]>(savedView.current.refs);
  const [uploading, setUploading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [editor, setEditor] = useState(false),
    [target, setTarget] = useState(savedView.current.target),
    [selectedId, setSelectedId] = useState(savedView.current.selectedId),
    [panel, setPanel] = useState(savedView.current.panel);
  const [editorVersion, setEditorVersion] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const readOnlyHistory = useRef(false);
  const [compact, setCompact] = useState(false),
    [rename, setRename] = useState(false),
    [title, setTitle] = useState(''),
    [unseen, setUnseen] = useState(false);
  const alive = useRef(true),
    lock = useRef(false),
    requestKey = useRef(savedView.current.requestKey),
    pendingBody = useRef(savedView.current.pendingBody),
    currentTaskId = useRef(savedView.current.taskId),
    historySerial = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null),
    scroller = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null),
    follow = useRef(true),
    root = useRef<HTMLElement>(null);
  const run = task?.runs.find((r) => active.includes(r.status)) ?? task?.runs[0],
    running = !!run && active.includes(run.status);
  const groups = artifactGroups(task?.artifacts ?? []),
    selectedTarget = task?.artifacts.find((a) => a.id === target);
  const imageSlots =
    catalog?.imageReferenceLimit == null
      ? 9
      : Math.max(
          0,
          catalog.imageReferenceLimit -
            (memory?.logoMaterialId ? 1 : 0) -
            (selectedTarget?.visual ? 1 : 0),
        );
  // Copy tasks retain the planner's full image capability, independently of the image tool.
  const referenceLimit = Math.min(REFERENCE_MAX_FILES, catalog?.plannerReferenceLimit ?? 0);

  const loadHistory = useCallback(async (p: number) => {
    const serial = ++historySerial.current;
    try {
      const next = await api<TaskPage>('/agent/tasks?page=' + p);
      if (alive.current && serial === historySerial.current) {
        if (p > 1 && !next.items.length) {
          setPage(p - 1);
          return;
        }
        setHistory(next);
        setHistoryError('');
      }
    } catch (e) {
      if (alive.current && serial === historySerial.current) setHistoryError(messageOf(e));
    }
  }, []);
  function switchTask(id = '') {
    currentTaskId.current = id;
    follow.current = true;
    setTaskId(id);
    setTask(undefined);
    setTaskError('');
    setTarget('');
    setSelectedId('');
    setPanel(false);
    setError('');
    setNotice('');
    setMessage('');
    setRefs([]);
    setWebSearch(false);
    setUnseen(false);
    setHistoryOpen(false);
  }
  function navigate(id = '') {
    if (busy || uploading) return;
    window.history.pushState({}, '', id ? '?task=' + encodeURIComponent(id) : '/dashboard/agent');
    switchTask(id);
    if (!id) requestAnimationFrame(() => input.current?.focus());
  }
  useEffect(() => {
    latestView.current = {
      taskId,
      message,
      webSearch,
      refs,
      target,
      selectedId,
      panel,
      requestKey: requestKey.current,
      pendingBody: pendingBody.current,
    };
  }, [taskId, message, webSearch, refs, target, selectedId, panel, busy]);
  useEffect(() => {
    alive.current = true;
    const restore = () => switchTask(new URLSearchParams(window.location.search).get('task') ?? '');
    const urlTask = new URLSearchParams(window.location.search).get('task');
    if (urlTask !== null && urlTask !== savedView.current.taskId) switchTask(urlTask);
    else if (urlTask === null && savedView.current.taskId)
      window.history.replaceState({}, '', '?task=' + encodeURIComponent(savedView.current.taskId));
    window.addEventListener('popstate', restore);
    void Promise.all([api<AgentCatalog>('/agent/catalog'), api<AgentMemoryView>('/agent/memory')])
      .then(([c, m]) => {
        if (alive.current) {
          setCatalog(c);
          setMemory((old) =>
            !old || (m.revision >= old.revision && m.profileRevision >= old.profileRevision)
              ? m
              : old,
          );
        }
      })
      .catch((e) => {
        if (alive.current) setError(messageOf(e));
      });
    const media = matchMedia('(max-width: 1100px)'),
      resize = () => setCompact(media.matches);
    resize();
    media.addEventListener('change', resize);
    const shell = root.current?.closest<HTMLElement>('.agent-console');
    const viewport = () =>
      shell?.style.setProperty(
        '--agent-viewport',
        (window.visualViewport?.height ?? window.innerHeight) + 'px',
      );
    viewport();
    window.visualViewport?.addEventListener('resize', viewport);
    window.addEventListener('resize', viewport);
    return () => {
      agentView.current = latestView.current;
      alive.current = false;
      historySerial.current++;
      window.removeEventListener('popstate', restore);
      media.removeEventListener('change', resize);
      window.visualViewport?.removeEventListener('resize', viewport);
      window.removeEventListener('resize', viewport);
      shell?.style.removeProperty('--agent-viewport');
    };
  }, []);
  useEffect(() => {
    void loadHistory(page);
  }, [page, loadHistory]);
  useEffect(() => {
    if (!taskId) return;
    let current = true;
    const accept = (next: AgentTaskView) => {
      if (current && next.id === currentTaskId.current) {
        setTask((old) => (!old || next.revision >= old.revision ? next : old));
        setTaskError('');
      }
    };
    void api<AgentTaskView>('/agent/tasks/' + taskId)
      .then(accept)
      .catch((e) => {
        if (current) setTaskError(messageOf(e));
      });
    const events = new EventSource('/api/v1/agent/tasks/' + taskId + '/events');
    events.addEventListener('state', (event) => {
      try {
        accept(JSON.parse((event as MessageEvent<string>).data) as AgentTaskView);
      } catch {
        if (current) setTaskError('任务状态读取失败，请刷新');
      }
    });
    events.addEventListener('expired', () => {
      events.close();
      if (current) setTaskError('会话或任务状态已变化，请刷新');
    });
    return () => {
      current = false;
      events.close();
    };
  }, [taskId]);
  useEffect(() => {
    if (!task) return;
    void loadHistory(page);
    if (!running) {
      void refresh();
      void api<AgentMemoryView>('/agent/memory')
        .then((v) => {
          if (alive.current) {
            setMemory((old) =>
              !old || (v.revision >= old.revision && v.profileRevision >= old.profileRevision)
                ? v
                : old,
            );
          }
        })
        .catch(() => {});
    }
  }, [task?.id, run?.status]);
  useEffect(() => {
    if (memory && memory.readiness !== 'READY' && !readOnlyHistory.current) setEditor(true);
  }, [memory?.revision, memory?.readiness]);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (follow.current && scroller.current)
        scroller.current.scrollTop = scroller.current.scrollHeight;
      else if (task) setUnseen(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [task?.revision, task?.id]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (follow.current && scroller.current && taskId)
        scroller.current.scrollTop = scroller.current.scrollHeight;
    });
    if (content.current) observer.observe(content.current);
    if (scroller.current) observer.observe(scroller.current);
    return () => observer.disconnect();
  }, [taskId]);
  useLayoutEffect(() => {
    const field = input.current;
    if (field) {
      field.style.height = 'auto';
      field.style.height = Math.min(field.scrollHeight, 160) + 'px';
    }
  }, [message, taskId]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function submit() {
    if (memory?.readiness !== 'READY') {
      if (memory) setEditor(true);
      return;
    }
    if (lock.current || uploading || !message.trim() || !catalog?.ready || (taskId && !task))
      return;
    const submittingId = taskId,
      wasRunning = running;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body = {
          message: message.trim(),
          materialIds: refs.map((r) => r.id),
          webSearch: webSearch && !!catalog.searchEnabled,
          ...(target ? { targetArtifactId: target } : {}),
        },
        fingerprint = JSON.stringify({ taskId, ...body });
      if (pendingBody.current !== fingerprint) {
        pendingBody.current = fingerprint;
        requestKey.current = crypto.randomUUID();
      }
      const next = await api<AgentTaskView>(
        taskId ? '/agent/tasks/' + taskId + '/messages' : '/agent/tasks',
        'POST',
        { ...body, idempotencyKey: requestKey.current },
      );
      if (!alive.current || currentTaskId.current !== submittingId) return;
      if (!submittingId) {
        window.history.pushState({}, '', '?task=' + encodeURIComponent(next.id));
        currentTaskId.current = next.id;
        setTaskId(next.id);
      }
      follow.current = true;
      setTask((old) => (!old || next.revision >= old.revision ? next : old));
      setMessage('');
      setRefs([]);
      setTarget('');
      requestKey.current = '';
      pendingBody.current = '';
      if (wasRunning) setNotice('补充要求已排队，将在当前步骤结束后处理');
      void loadHistory(page);
    } catch (e) {
      if (alive.current && currentTaskId.current === submittingId) {
        setError(messageOf(e));
        if (e instanceof ApiError && e.code === 'AGENT_PROFILE_INCOMPLETE') {
          void api<AgentMemoryView>('/agent/memory')
            .then((v) => {
              if (alive.current) {
                setMemory(v);
                setEditor(true);
              }
            })
            .catch((e) => setError(messageOf(e)));
        }
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function proposalAction(
    proposal: AgentActionProposalView,
    action: 'approve' | 'reject' | 'edit',
    direction?: string,
  ) {
    if (!task || lock.current || running || uploading) return false;
    const id = task.id;
    lock.current = true;
    setBusy(true);
    setError('');
    const fingerprint = JSON.stringify({
      taskId: id,
      proposalId: proposal.id,
      revision: proposal.revision,
      action,
      direction,
    });
    if (pendingBody.current !== fingerprint) {
      pendingBody.current = fingerprint;
      requestKey.current = crypto.randomUUID();
    }
    try {
      const endpoint = '/agent/tasks/' + id + '/proposals/' + proposal.id;
      const next = await api<AgentTaskView>(
        action === 'edit' ? endpoint : endpoint + '/' + action,
        action === 'edit' ? 'PATCH' : 'POST',
        action === 'edit'
          ? { revision: proposal.revision, direction }
          : { revision: proposal.revision, idempotencyKey: requestKey.current },
      );
      if (alive.current && currentTaskId.current === id) {
        setTask((old) => (!old || next.revision >= old.revision ? next : old));
        follow.current = true;
        requestKey.current = '';
        pendingBody.current = '';
        void refresh();
        void loadHistory(page);
      }
      return true;
    } catch (e) {
      if (alive.current && currentTaskId.current === id) {
        setError(messageOf(e));
        // Recover the authoritative decision after a lost response; never dispatch generation again.
        try {
          const next = await api<AgentTaskView>('/agent/tasks/' + id);
          if (alive.current && currentTaskId.current === id) {
            setTask((old) => (!old || next.revision >= old.revision ? next : old));
            const saved = next.proposals.find((p) => p.id === proposal.id);
            const recovered =
              action === 'edit'
                ? saved?.revision === proposal.revision + 1 && saved.direction === direction
                : saved?.status === (action === 'approve' ? 'APPROVED' : 'REJECTED');
            if (recovered) {
              setError('');
              requestKey.current = '';
              pendingBody.current = '';
              void refresh();
              void loadHistory(page);
              return true;
            }
          }
        } catch {
          /* Keep the original error and idempotency key for an explicit retry. */
        }
      }
      return false;
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function retryRun(r: Run) {
    if (memory?.readiness !== 'READY') {
      if (memory) setEditor(true);
      return;
    }
    if (lock.current || !task || uploading || running) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const id = task.id;
    const fingerprint = 'retry:' + id + ':' + r.id;
    if (pendingBody.current !== fingerprint) {
      pendingBody.current = fingerprint;
      requestKey.current = crypto.randomUUID();
    }
    try {
      const next = await api<AgentTaskView>('/agent/tasks/' + id + '/retry', 'POST', {
        runId: r.id,
        idempotencyKey: requestKey.current,
      });
      if (alive.current && currentTaskId.current === id) {
        setTask((old) => (!old || next.revision >= old.revision ? next : old));
        follow.current = true;
        requestKey.current = '';
        pendingBody.current = '';
        void refresh();
      }
    } catch (e) {
      if (alive.current && currentTaskId.current === id) {
        setError(messageOf(e));
        if (e instanceof ApiError && e.code === 'AGENT_PROFILE_INCOMPLETE')
          void api<AgentMemoryView>('/agent/memory')
            .then((v) => {
              if (alive.current) {
                setMemory(v);
                setEditor(true);
              }
            })
            .catch((e) => setError(messageOf(e)));
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function change(action: 'stop' | 'delete' | 'rename') {
    if (!task || lock.current || uploading) return;
    const id = task.id;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api(
        '/agent/tasks/' + id + (action === 'stop' ? '/stop' : ''),
        action === 'stop' ? 'POST' : action === 'delete' ? 'DELETE' : 'PATCH',
        action === 'rename' ? { title } : {},
      );
      if (!alive.current || currentTaskId.current !== id) return;
      if (action === 'delete') {
        window.history.pushState({}, '', '/dashboard/agent');
        switchTask();
      } else {
        const next = await api<AgentTaskView>('/agent/tasks/' + id);
        if (alive.current && currentTaskId.current === id)
          setTask((old) => (!old || next.revision >= old.revision ? next : old));
        setRename(false);
      }
      void loadHistory(page);
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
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
  function adjust(a: Artifact) {
    setTarget(a.id);
    if (compact) setPanel(false);
    requestAnimationFrame(() => input.current?.focus());
  }
  function openArtifact(id: string) {
    setHistoryOpen(false);
    setSelectedId(id);
    setPanel(true);
  }

  const historyPanel = (
    <Modal title="历史对话" className="agent-history-modal" onClose={() => setHistoryOpen(false)}>
      <div className="agent-history-heading">
        <h2>历史对话</h2>
        <button
          className="icon-button"
          onClick={() => void loadHistory(page)}
          aria-label="刷新对话记录"
        >
          <Icon name="refresh" size={16} />
        </button>
      </div>
      <button className="agent-new-task" disabled={busy || uploading} onClick={() => navigate()}>
        <Icon name="edit" size={18} />
        新建对话
        <Icon name="plus" size={16} />
      </button>
      <div className="agent-task-list">
        {historyError ? (
          <p role="alert">{historyError}</p>
        ) : !history ? (
          <p>正在读取对话…</p>
        ) : !history.items.length ? (
          <p>从一个想法开始创作</p>
        ) : (
          history.items.map((t) => (
            <button
              key={t.id}
              className={'agent-history-item' + (t.id === taskId ? ' selected' : '')}
              disabled={busy || uploading}
              onClick={() => navigate(t.id)}
              aria-current={t.id === taskId ? 'true' : undefined}
              title={t.title + ' · ' + (agentStates[t.status] ?? t.status)}
            >
              <span>{t.title}</span>
              <span
                className={'agent-history-dot ' + t.status}
                aria-label={agentStates[t.status] ?? t.status}
              />
            </button>
          ))
        )}
      </div>
      {history && history.total > 12 && (
        <div className="agent-history-pagination">
          <button
            className="icon-button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
            aria-label="上一页对话"
          >
            ←
          </button>
          <span>第 {page} 页</span>
          <button
            className="icon-button"
            disabled={page * 12 >= history.total}
            onClick={() => setPage(page + 1)}
            aria-label="下一页对话"
          >
            →
          </button>
        </div>
      )}
    </Modal>
  );
  const preview = (
    <ArtifactPreview
      artifacts={task?.artifacts ?? []}
      sources={task?.sources ?? []}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onAdjust={adjust}
      onCopy={(text) => void copy(text)}
      onDownload={downloadMaterial}
      onClose={() => setPanel(false)}
    />
  );
  const knownRuns = new Set(task?.runs.map((r) => r.id));
  return (
    <section
      ref={root}
      className={
        'agent-page' +
        (taskId ? ' agent-in-chat' : '') +
        (panel && !compact ? ' agent-with-preview' : '')
      }
      aria-label="智能助手工作区"
    >
      <header className="agent-topbar">
        <div className="agent-toolbar-actions">
          <button className="outline" disabled={busy || uploading} onClick={() => navigate()}>
            <Icon name="edit" size={16} />
            新建对话
          </button>
          <button
            className="outline"
            aria-expanded={historyOpen}
            onClick={() => {
              setPanel(false);
              setHistoryOpen(true);
            }}
          >
            <Icon name="history" size={16} />
            历史对话
          </button>
        </div>
        <button
          className="text-button agent-memory-trigger"
          aria-label="酒店资料与偏好"
          onClick={() => setEditor(true)}
          disabled={!memory}
        >
          <Icon name="document" size={17} />
          酒店资料与偏好
          {memory && (
            <span className="agent-memory-state">
              {memory.readiness === 'READY' ? '已启用' : '待完善'}
            </span>
          )}
        </button>
      </header>
      {taskId && (
        <div className="agent-conversation-heading">
          <div className="agent-heading">
            <h1 title={task?.title}>{task?.title ?? '智能助手'}</h1>
            <span className="agent-task-status">
              {task ? (agentStates[run?.status ?? ''] ?? '等待处理') : '智宿AI'}
            </span>
          </div>
          <div className="agent-top-actions">
            {task && (
              <>
                <button
                  className="text-button agent-results-trigger"
                  aria-label="成果"
                  aria-expanded={panel}
                  onClick={() => {
                    setHistoryOpen(false);
                    setPanel(!panel);
                  }}
                >
                  <Icon name="panel" size={17} />
                  成果<span>{groups.length}</span>
                </button>
                <details className="agent-task-menu">
                  <summary aria-label="对话设置">
                    <Icon name="more" />
                  </summary>
                  <div>
                    <button
                      disabled={busy || uploading}
                      onClick={(e) => {
                        e.currentTarget.closest('details')?.removeAttribute('open');
                        setTitle(task.title);
                        setRename(true);
                      }}
                    >
                      重命名对话
                    </button>
                    <button
                      className="danger"
                      disabled={busy || uploading}
                      onClick={() => void change('delete')}
                    >
                      删除对话
                    </button>
                  </div>
                </details>
              </>
            )}
          </div>
        </div>
      )}
      <div className="agent-workspace">
        <div className="agent-conversation">
          <div
            className="agent-chat-scroll"
            ref={scroller}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 80;
              if (follow.current) setUnseen(false);
            }}
          >
            <div className="agent-chat-content" ref={content}>
              {catalog && !catalog.ready && (
                <p className="agent-info">
                  智能助手尚未配置就绪，请联系管理员。你仍可完善酒店资料。
                </p>
              )}
              {!catalog && !error && <Skeleton label="正在加载智能助手" />}
              {taskError && (
                <ErrorNotice message={taskError} retry={() => window.location.reload()} />
              )}
              {taskId && !task && !taskError ? (
                <Skeleton label="正在读取对话" />
              ) : !taskId ? (
                <div className="agent-welcome">
                  <span className="agent-welcome-mark">
                    <Icon name="bulb" size={28} />
                  </span>
                  <p>你好，{user.displayName ?? user.username}</p>
                  <h2>今天，为酒店创造些什么？</h2>
                  <p>从一个想法，到文案、方案和配图。</p>
                </div>
              ) : (
                task && (
                  <div className="agent-timeline">
                    {task.messages
                      .filter((m) => !m.runId || !knownRuns.has(m.runId))
                      .map((m) => (
                        <div className={'agent-message ' + m.role} key={m.id}>
                          <RichText text={m.content} sources={task.sources} />
                        </div>
                      ))}
                    {[...task.runs].reverse().map((r) => (
                      <section
                        className="agent-turn"
                        key={r.id}
                        data-run-id={r.id}
                        aria-label={'创作批次：' + date(r.createdAt)}
                      >
                        {task.messages
                          .filter((m) => m.runId === r.id && m.role === 'user')
                          .map((m) => (
                            <div className="agent-message user" key={m.id}>
                              <p>{m.content}</p>
                            </div>
                          ))}
                        <div className="agent-assistant-label">
                          <Icon name="bulb" size={19} />
                          智宿AI
                        </div>
                        <Execution run={r} />
                        {task.messages
                          .filter((m) => m.runId === r.id && m.role !== 'user')
                          .map((m) => (
                            <div className="agent-message assistant" key={m.id}>
                              <RichText text={m.content} sources={task.sources} />
                              <button
                                className="icon-button agent-copy-message"
                                aria-label="复制回复"
                                onClick={() => void copy(m.content)}
                              >
                                <Icon name="copy" size={15} />
                              </button>
                            </div>
                          ))}
                        {r.errorCode && <p className="agent-info">{statusMessage(r.errorCode)}</p>}
                        {task.proposals
                          .filter((proposal) => proposal.runId === r.id)
                          .map((proposal) => (
                            <ActionProposal
                              key={proposal.id}
                              proposal={proposal}
                              executionStatus={
                                task.runs.find((run) => run.id === proposal.approvedRunId)?.status
                              }
                              disabled={busy || uploading || running}
                              onAction={proposalAction}
                              onReplan={() => {
                                setMessage(
                                  '请先建议一张适合当前需求的宣传图，整理具体方案后等我确认。画面方向：' +
                                    proposal.direction,
                                );
                                setTarget('');
                              }}
                            />
                          ))}
                        {['FAILED', 'PARTIAL', 'STOPPED'].includes(r.status) &&
                          r.steps.some((s) => s.status === 'FAILED' && s.requestId) && (
                            <button
                              className="outline button"
                              disabled={busy || uploading || running}
                              onClick={() => void retryRun(r)}
                            >
                              重试失败步骤
                            </button>
                          )}
                        {r.steps
                          .filter(
                            (s) =>
                              s.status === 'WAITING' &&
                              s.preview &&
                              ['generate_copy', 'revise_copy'].includes(s.name),
                          )
                          .map((s) => (
                            <div className="agent-stream" key={s.id}>
                              <p>{labels[s.name]}中…</p>
                              <RichText text={readable(s.preview)} sources={task.sources} />
                            </div>
                          ))}
                        <div className="agent-artifact-list">
                          {task.artifacts
                            .filter((a) => a.runId === r.id)
                            .map((a) => (
                              <ArtifactCard key={a.id} artifact={a} onOpen={openArtifact} />
                            ))}
                        </div>
                      </section>
                    ))}
                    {task.sources.length > 0 && (
                      <details className="agent-sources">
                        <summary>
                          <Icon name="globe" size={15} />
                          本对话参考来源 · {task.sources.length}
                        </summary>
                        <ol>
                          {task.sources.map((s) => (
                            <li key={s.id}>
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
                  </div>
                )
              )}
            </div>
          </div>
          {unseen && task && (
            <button
              className="agent-jump-latest outline"
              onClick={() => {
                follow.current = true;
                setUnseen(false);
                scroller.current?.scrollTo({
                  top: scroller.current.scrollHeight,
                  behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth',
                });
              }}
            >
              <Icon name="down" size={14} />
              回到最新内容
            </button>
          )}
          <div className="agent-compose-region">
            {error && (
              <ErrorNotice
                message={error}
                retry={!memory ? () => window.location.reload() : undefined}
              />
            )}
            {selectedTarget && (
              <div className="agent-target">
                <Icon name="edit" size={16} />
                <span>
                  正在调整：{artifactName(selectedTarget)} · V
                  {selectedTarget.operation?.sequence ?? selectedTarget.visual?.sequence}
                </span>
                <button
                  className="icon-button"
                  onClick={() => setTarget('')}
                  aria-label="取消调整目标"
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            )}
            <div className="agent-composer">
              <label className="sr-only" htmlFor="agent-message">
                创作需求
              </label>
              <ContentTextarea
                ref={input}
                id="agent-message"
                rows={2}
                maxLength={limits?.textInputChars ?? undefined}
                placeholder={task ? '继续描述你想调整的内容…' : '说说你的想法，或上传图片开始创作…'}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    e.keyCode !== 229
                  ) {
                    e.preventDefault();
                    void submit();
                  }
                }}
              />
              <div className="agent-composer-toolbar">
                <ReferencePicker
                  composer
                  value={refs}
                  onChange={setRefs}
                  maximum={referenceLimit}
                  disabled={busy}
                  onBusyChange={setUploading}
                />
                {catalog?.searchEnabled && (
                  <label className={'agent-search-toggle' + (webSearch ? ' selected' : '')}>
                    <input
                      type="checkbox"
                      checked={webSearch}
                      onChange={(e) => setWebSearch(e.target.checked)}
                      disabled={busy}
                    />
                    <Icon name="globe" size={15} />
                    联网搜索
                  </label>
                )}
                <div className="agent-send-actions">
                  {running && (
                    <button
                      className="icon-button agent-stop"
                      disabled={busy || run?.stopRequested}
                      onClick={() => void change('stop')}
                      aria-label={run?.stopRequested ? '正在停止后续步骤' : '停止任务'}
                      title={run?.stopRequested ? '正在停止后续步骤' : '停止任务'}
                    >
                      <Icon name="stop" size={15} />
                    </button>
                  )}
                  {(!running || message.trim()) && (
                    <button
                      className="agent-send"
                      aria-label={running ? '发送补充要求' : task ? '发送' : '开始创作'}
                      title={running ? '发送补充要求' : '发送'}
                      disabled={
                        busy ||
                        uploading ||
                        !message.trim() ||
                        !catalog?.ready ||
                        memory?.readiness !== 'READY' ||
                        !!(taskId && !task)
                      }
                      onClick={() => void submit()}
                    >
                      <Icon name="up" size={19} />
                    </button>
                  )}
                </div>
              </div>
            </div>
            {(memory?.logoMaterialId || selectedTarget?.visual) && (
              <p className="agent-reference-limit muted">
                图片创作最多可用 {imageSlots} 张其他参考图。酒店
                Logo、调整基准图各占一个参考图位置。
              </p>
            )}
            <div className="agent-composer-caption">
              <span>
                {memory?.readiness === 'READY' ? (
                  <>
                    <Icon name="check" size={13} />
                    酒店资料与创作偏好已启用
                  </>
                ) : (
                  '请先完善并保存酒店资料与偏好，再使用智能助手'
                )}
              </span>
              <span>Enter 发送 · Shift + Enter 换行</span>
            </div>
            {!taskId && (
              <>
                <div className="agent-starters">
                  {[
                    ['活动策划', '把营销想法变成执行方案', '帮我设计一套酒店周末推广内容。'],
                    ['内容改写', '适合小红书、社群与短视频', '帮我把下面的文案改得更自然：'],
                    ['图片创作', '让酒店实景更有吸引力', '帮我结合客房照片制作一张宣传图片。'],
                  ].map(([name, description, prompt]) => (
                    <button
                      className="agent-starter"
                      key={name}
                      onClick={() => {
                        setMessage(prompt!);
                        input.current?.focus();
                      }}
                    >
                      <Icon name={name === '图片创作' ? 'image' : 'document'} />
                      <strong>{name}</strong>
                      <small>{description}</small>
                      <Icon name="external" size={14} />
                    </button>
                  ))}
                </div>
                {memory && memory.readiness !== 'READY' && (
                  <div className="agent-onboarding">
                    <div>
                      <h3>让助手更了解你的酒店</h3>
                      <p>补充位置、特色与客群，创作时会自动参考。</p>
                    </div>
                    <button className="text-button" onClick={() => setEditor(true)}>
                      完善酒店资料
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        {panel && !compact && preview}
      </div>
      <div className="agent-notice" role="status" aria-live="polite">
        {notice}
      </div>
      {historyOpen && historyPanel}
      {panel && compact && (
        <Modal title="创作成果预览" className="agent-preview-modal" onClose={() => setPanel(false)}>
          {preview}
        </Modal>
      )}
      {editor && memory && (
        <MemoryEditor
          key={editorVersion}
          value={memory}
          onClose={() => setEditor(false)}
          onExit={() => router.push('/dashboard')}
          onReadOnly={() => {
            readOnlyHistory.current = true;
            setEditor(false);
            setHistoryOpen(true);
          }}
          onReload={(v) => {
            setMemory(v);
            setEditorVersion((n) => n + 1);
            setEditor(true);
          }}
          running={!!running}
          onSaved={(v) => {
            readOnlyHistory.current = false;
            setMemory(v);
            if (v.readiness !== 'READY') setEditorVersion((n) => n + 1);
            setEditor(v.readiness !== 'READY');
            setNotice(
              v.readiness === 'READY'
                ? '酒店资料与创作偏好已保存并启用'
                : '资料已保存，请完成基础设置后使用助手',
            );
          }}
        />
      )}
      {rename && (
        <Modal title="重命名对话" onClose={() => setRename(false)} busy={busy}>
          <h2>重命名对话</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void change('rename');
            }}
          >
            <label>
              对话名称
              <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <button className="primary" disabled={busy || !title.trim()}>
              保存名称
            </button>
          </form>
        </Modal>
      )}
    </section>
  );
}
