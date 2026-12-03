'use client';
import { useGenerationLimits } from '../content-limits';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';
import { hotelProfileTypeLabel } from '../../../../../packages/contracts/src/agent-memory';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { downloadMaterial } from '../../../../../packages/client/src/download';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import { generationFailureMessage } from '../../../../../packages/contracts/src/generation';
import {
  agentStates,
  canUseAgentMemory,
  type AgentCatalog,
  type AgentMemoryView,
  type AgentRunAttachmentView,
  type AgentTaskView,
  type AgentActionProposalView,
} from '../../../../../packages/contracts/src/agent';
import { ErrorNotice, Skeleton, date, Icon, BrandMark } from '../../ui';
import Modal from '../../modal';
import ReferencePicker from '../reference-picker';
import { useDashboard } from '../shell';
import { AttachmentLightbox, UserAttachments } from './attachments';
import MemoryEditor from './memory-editor';
import RichText from './rich-text';
import ActionProposal from './action-proposal';
import { TaskFeedback, TaskOutcomeSummary, TaskProgress } from './capabilities';
import { SkillSelector } from './skills';
import { AgentStarterCards } from './starter-cards';
import {
  capabilityLabels,
  type SkillMode,
} from '../../../../../packages/contracts/src/agent-capabilities';
import type {
  PublicAgentSampleView,
  PublicAgentShowcaseResponse,
} from '../../../../../packages/contracts/src/guest';
import { rememberGuestDraft, takeGuestDraft } from '../../guest-intent';
import { BUILTIN_AGENT_GUEST_DEMO } from './guest-demo';
import ArtifactPreview, {
  ArtifactCard,
  artifactName,
  summarizeTaskDeliverables,
  type Artifact,
  type DeliverableDoc,
  type StudioTab,
} from './artifacts';

type TaskPage = {
  page: number;
  total: number;
  items: { id: string; title: string; updatedAt: string; status: string }[];
};
type Run = AgentTaskView['runs'][number];
const active = ['QUEUED', 'RUNNING', 'WAITING_TOOL'];
const feedbackReadyStates = ['SUCCEEDED', 'PARTIAL', 'FAILED', 'STOPPED'];
const labels: Record<string, string> = {
  ...capabilityLabels,
  planner: '整理需求',
  propose_action: '提出创作建议',
  read_profile: '读取酒店资料',
  find_materials: '查找素材',
  read_creation: '读取创作版本',
  generate_image: '制作配图',
  revise_image: '调整图片',
  get_job_result: '查询生成结果',
  update_profile: '更新酒店资料',
  update_preferences: '更新创作偏好',
  web_search: '联网搜索',
  read_webpage: '阅读网页',
};
function statusMessage(value: string) {
  if (value === 'TASK_NEEDS_INPUT') return '请补充回复中列出的必要资料后继续。';
  if (value === 'TASK_INCOMPLETE') return '部分交付尚未完成，可以查看任务计划后继续。';
  if (value === 'AGENT_PROFILE_INCOMPLETE') return '请完善酒店资料与偏好后，发送新的要求继续。';
  if (value === 'MEMORY_CHANGED') return '酒店资料已更新，后续步骤已停止。可以发送新的要求继续。';
  if (value === 'SKILL_DELETED') return '本轮引用的技能已永久删除，请发送新的要求继续。';
  if (value === 'SKILL_CHANGED') return '本轮使用的技能已更新，请发送新的要求继续。';
  return /^[A-Z][A-Z_0-9]+$/.test(value) ? generationFailureMessage(value) : value;
}
function formatDuration(ms?: number) {
  if (ms === undefined) return '';
  if (ms < 100) return '<0.1s';
  if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
  return Math.floor(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's';
}
function extractClarificationItems(content: string, status: string): string[] {
  const trigger =
    status === 'WAITING_INPUT' ||
    /(?:先明确|先确认|请确认|需要(?:你|您)?确认|请补充|补充以下|明确.{0,8}前提|回答以下|确认以下)/.test(
      content.slice(0, 400),
    );
  if (!trigger) return [];
  const items: string[] = [];
  for (const line of content.split('\n')) {
    const match = /^\s*\d+[.、)）]\s*(?:\*\*([^*：\n:]{2,30})\*\*|([^：\n:*]{2,24})[：:])/.exec(
      line,
    );
    const label = (match?.[1] ?? match?.[2] ?? '').replace(/[*`]/g, '').trim();
    if (label && !items.includes(label)) items.push(label);
  }
  return items.length >= 2 && items.length <= 8 ? items : [];
}
function shanghaiDateKey(d: Date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}
function formatHistoryTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  if (shanghaiDateKey(d) === shanghaiDateKey(now)) {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  }
  const thisYear = shanghaiDateKey(now).slice(0, 4);
  if (shanghaiDateKey(d).slice(0, 4) === thisYear) {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  }
  return shanghaiDateKey(d).replace(/-/g, '/');
}
function groupHistoryItems(items: TaskPage['items']) {
  const now = new Date();
  const todayKey = shanghaiDateKey(now);
  const sevenDayKey = shanghaiDateKey(new Date(now.getTime() - 7 * 86400 * 1000));
  const groups: { label: '今天' | '近 7 天' | '更早记录'; items: TaskPage['items'] }[] = [
    { label: '今天', items: [] },
    { label: '近 7 天', items: [] },
    { label: '更早记录', items: [] },
  ];
  for (const item of items) {
    const key = shanghaiDateKey(new Date(item.updatedAt));
    if (key === todayKey) groups[0]!.items.push(item);
    else if (key >= sevenDayKey) groups[1]!.items.push(item);
    else groups[2]!.items.push(item);
  }
  return groups.filter((g) => g.items.length > 0);
}
function Execution({ run }: { run: Run }) {
  const isRunning = active.includes(run.status);
  const needsAttention = ['FAILED', 'PARTIAL'].includes(run.status);
  const [open, setOpen] = useState(isRunning || needsAttention);
  const userToggled = useRef(false);
  useEffect(() => {
    if (userToggled.current) return;
    if (isRunning || needsAttention) setOpen(true);
    else if (run.status === 'SUCCEEDED') setOpen(false);
  }, [isRunning, needsAttention, run.status]);

  const toolSteps = run.steps.filter((s) => s.name !== 'planner');
  const visibleSteps = toolSteps.length
    ? run.steps.filter((s) => !(s.name === 'planner' && s.status === 'SUCCEEDED'))
    : run.steps;
  const completedStepCount = visibleSteps.filter((s) => s.status === 'SUCCEEDED').length;
  const railPercent = visibleSteps.length
    ? Math.round((completedStepCount / visibleSteps.length) * 100)
    : 0;
  const current = run.steps.find((s) => !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(s.status));
  const summaryNames = [...new Set(visibleSteps.map((s) => labels[s.name] ?? '处理任务'))];
  const summary =
    run.stopRequested && isRunning
      ? '正在停止后续步骤'
      : isRunning && current
        ? (labels[current.name] ?? '处理任务') + (current.detail ? '：' + current.detail : '')
        : run.status === 'SUCCEEDED' && toolSteps.length > 0
          ? '已完成 · ' +
            summaryNames.slice(0, 3).join('、') +
            (summaryNames.length > 3 ? ' 等' : '')
          : (agentStates[run.status] ?? '等待处理');
  const stepBadge = run.execution.totalSteps
    ? `${run.execution.completedSteps}/${run.execution.totalSteps} 项步骤`
    : '任务状态';

  return (
    <details
      className="agent-execution"
      data-status={run.status}
      data-open={open ? 'true' : 'false'}
      open
    >
      <summary
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          userToggled.current = true;
          setOpen((v) => !v);
        }}
      >
        <span
          className={'agent-run-dot ' + run.status + (isRunning ? ' is-pulsing' : '')}
          aria-hidden="true"
        />
        <span
          className={'agent-execution-label' + (isRunning ? ' is-shimmer' : '')}
          aria-live="polite"
          aria-atomic="true"
        >
          {summary}
        </span>
        {isRunning && run.execution.detail && (
          <code className="agent-execution-detail">{run.execution.detail}</code>
        )}
        <small>{stepBadge}</small>
        <Icon name="down" size={14} className="agent-execution-chevron" />
      </summary>
      <div className="agent-collapse" aria-hidden={!open}>
        <div className="agent-collapse-inner">
          <div className="agent-steps-wrap">
            <span className="agent-steps-rail" aria-hidden="true">
              <span style={{ height: railPercent + '%' }} />
            </span>
            <ol className="agent-steps">
              {visibleSteps.map((s, idx) => {
                const stepActive = !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(s.status);
                return (
                  <li
                    key={s.id}
                    data-step-status={s.status}
                    style={{ animationDelay: Math.min(idx * 45, 240) + 'ms' }}
                  >
                    <span
                      className={
                        'agent-step-mark ' +
                        s.status +
                        (isRunning && stepActive ? ' is-pulsing' : '')
                      }
                    >
                      {s.status === 'SUCCEEDED' ? (
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                          className="agent-step-check"
                        >
                          <path className="agent-check-path" d="m5 12 4 4L19 6" />
                        </svg>
                      ) : s.status === 'FAILED' ? (
                        '!'
                      ) : (
                        <span className="agent-step-dot" aria-hidden="true" />
                      )}
                    </span>
                    <div className="agent-step-text">
                      <div className="agent-step-head">
                        <span className="agent-step-name">{labels[s.name] ?? '处理任务'}</span>
                        {s.detail && (
                          <code
                            className={
                              'agent-step-detail' + (s.name === 'load_skill' ? ' is-skill' : '')
                            }
                          >
                            {s.detail}
                          </code>
                        )}
                        <span className="agent-step-right">
                          {s.durationMs !== undefined && s.status !== 'PENDING' && (
                            <span className="agent-step-duration">
                              {formatDuration(s.durationMs)}
                            </span>
                          )}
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
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </details>
  );
}

export default function AgentWorkspace() {
  const limits = useGenerationLimits();
  const router = useRouter();
  const { refresh, user, isGuest, requireAuth, agentView, summary } = useDashboard();
  const [guestShowcase, setGuestShowcase] = useState<PublicAgentShowcaseResponse>();
  const [guestViewMode, setGuestViewMode] = useState<'sample' | 'welcome'>('sample');
  const [guestSampleChoice, setGuestSampleChoice] = useState<'admin' | 'builtin'>('admin');
  const savedView = useRef(agentView.current),
    latestView = useRef(agentView.current);
  const [catalog, setCatalog] = useState<AgentCatalog>(),
    [memory, setMemory] = useState<AgentMemoryView>();
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [skillMode, setSkillMode] = useState<SkillMode>(savedView.current.skillMode);
  const [skillsReady, setSkillsReady] = useState(false);
  const canUseSkills = skillMode === 'auto' || skillsReady;
  const [history, setHistory] = useState<TaskPage>(),
    [recent, setRecent] = useState<TaskPage>(),
    [historyError, setHistoryError] = useState(''),
    [historySearch, setHistorySearch] = useState(''),
    [historyQuery, setHistoryQuery] = useState(''),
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
  const [billingError, setBillingError] = useState('');
  const [editor, setEditor] = useState(false),
    [target, setTarget] = useState(savedView.current.target),
    [selectedId, setSelectedId] = useState(savedView.current.selectedId),
    [selectedDocId, setSelectedDocId] = useState(savedView.current.selectedDocId ?? ''),
    [studioTab, setStudioTab] = useState<StudioTab>(savedView.current.studioTab ?? 'visual'),
    [panel, setPanel] = useState(savedView.current.panel);
  const [composerPulse, setComposerPulse] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{
    items: AgentRunAttachmentView[];
    index: number;
  } | null>(null);
  const readOnlyHistory = useRef(false);
  const openProfileOnLoad = useRef(false);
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
    root = useRef<HTMLElement>(null),
    pulseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const run = task?.runs.find((r) => active.includes(r.status)) ?? task?.runs[0],
    running = !!run && active.includes(run.status);
  const showFeedback = !busy && feedbackReadyStates.includes(run?.status ?? '');
  const {
    groups,
    docs: deliverableDocs,
    total: deliverableCount,
  } = summarizeTaskDeliverables(task);
  const selectedTarget = task?.artifacts.find((a) => a.id === target);
  const assistantAvailable = canUseAgentMemory(memory);
  const hasHotelLogo = memory?.readiness === 'READY' && !!memory.logoMaterialId;
  const imageSlots =
    catalog?.imageReferenceLimit == null
      ? 9
      : Math.max(
          0,
          catalog.imageReferenceLimit - (hasHotelLogo ? 1 : 0) - (selectedTarget?.visual ? 1 : 0),
        );
  // Copy tasks retain the planner's full image capability, independently of the image tool.
  const referenceLimit = Math.min(REFERENCE_MAX_FILES, catalog?.plannerReferenceLimit ?? 0);

  const loadHistory = useCallback(async (p: number, q = '') => {
    if (isGuest) return;
    const serial = ++historySerial.current;
    const trimmed = q.trim();
    const url =
      '/agent/tasks?page=' + p + (trimmed ? '&search=' + encodeURIComponent(trimmed) : '');
    try {
      const next = await api<TaskPage>(url);
      if (alive.current && serial === historySerial.current) {
        if (p > 1 && !next.items.length) {
          setPage(p - 1);
          return;
        }
        setHistory(next);
        if (!trimmed && p === 1) setRecent(next);
        setHistoryError('');
      }
    } catch (e) {
      if (alive.current && serial === historySerial.current) setHistoryError(messageOf(e));
    }
  }, []);
  function closeHistory() {
    setHistoryOpen(false);
    setHistorySearch('');
    setHistoryQuery('');
    setPage(1);
  }
  function switchTask(id = '') {
    currentTaskId.current = id;
    follow.current = true;
    setTaskId(id);
    setTask(undefined);
    setTaskError('');
    setTarget('');
    setSelectedId('');
    setSelectedDocId('');
    setStudioTab('visual');
    setPanel(false);
    setError('');
    setNotice('');
    setMessage('');
    setRefs([]);
    setWebSearch(true);
    setUnseen(false);
    setSourcesOpen(false);
    setLightbox(null);
    closeHistory();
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
      skillMode,
      refs,
      target,
      selectedId,
      selectedDocId,
      studioTab,
      panel,
      requestKey: requestKey.current,
      pendingBody: pendingBody.current,
    };
  }, [
    taskId,
    message,
    webSearch,
    skillMode,
    refs,
    target,
    selectedId,
    selectedDocId,
    studioTab,
    panel,
    busy,
  ]);
  useEffect(() => {
    alive.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get('profile') === '1') {
      openProfileOnLoad.current = true;
      params.delete('profile');
      const next = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (next ? '?' + next : ''));
    }
    const restore = () => switchTask(new URLSearchParams(window.location.search).get('task') ?? '');
    const urlTask = params.get('task');
    if (isGuest) {
      if (urlTask) window.history.replaceState({}, '', '/dashboard/agent');
      void api<PublicAgentShowcaseResponse>('/public/agent/showcase')
        .then((showcase) => {
          if (alive.current) {
            setGuestShowcase(showcase);
            setCatalog(showcase.catalog);
          }
        })
        .catch((e) => {
          if (alive.current) setError(messageOf(e));
        });
    } else {
      const draft = takeGuestDraft<{ message?: string }>('agent');
      if (draft?.message && !savedView.current.message) setMessage(draft.message);
      if (urlTask !== null && urlTask !== savedView.current.taskId) switchTask(urlTask);
      else if (urlTask === null && savedView.current.taskId)
        window.history.replaceState(
          {},
          '',
          '?task=' + encodeURIComponent(savedView.current.taskId),
        );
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
            if (openProfileOnLoad.current) {
              openProfileOnLoad.current = false;
              setEditor(true);
            }
          }
        })
        .catch((e) => {
          if (alive.current) setError(messageOf(e));
        });
    }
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
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
    };
  }, [isGuest]);
  useEffect(() => {
    if (!historyOpen || historySearch === historyQuery) return undefined;
    const timer = setTimeout(() => {
      setHistoryQuery(historySearch);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [historyOpen, historySearch, historyQuery]);
  useEffect(() => {
    if (isGuest) return;
    void loadHistory(page, historyQuery);
  }, [isGuest, page, historyQuery, loadHistory]);
  useEffect(() => {
    if (isGuest || !taskId) return;
    let current = true;
    let events: EventSource | null = null;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let streaming = true;
    const shouldStream = (value: AgentTaskView) => active.includes(value.runs[0]?.status ?? '');
    const accept = (next: AgentTaskView) => {
      if (current && next.id === currentTaskId.current) {
        setTask((old) => (!old || next.revision >= old.revision ? next : old));
        setTaskError('');
        streaming = shouldStream(next);
      }
    };
    const sync = () =>
      api<AgentTaskView>('/agent/tasks/' + taskId)
        .then(accept)
        .catch((e) => {
          if (current) setTaskError(messageOf(e));
        });
    const scheduleReconnect = () => {
      if (!current || !streaming || reconnect) return;
      reconnect = setTimeout(() => {
        reconnect = undefined;
        connect();
      }, 1200);
    };
    const connect = () => {
      if (!current || !streaming) return;
      events?.close();
      events = new EventSource('/api/v1/agent/tasks/' + taskId + '/events');
      events.addEventListener('state', (event) => {
        try {
          accept(JSON.parse((event as MessageEvent<string>).data) as AgentTaskView);
        } catch {
          if (current) setTaskError('任务状态读取失败，正在重新连接');
        }
      });
      events.addEventListener('expired', () => {
        void sync();
        events?.close();
        scheduleReconnect();
      });
      events.onerror = () => {
        events?.close();
        void sync();
        scheduleReconnect();
      };
    };
    void sync().then(connect);
    return () => {
      current = false;
      streaming = false;
      if (reconnect) clearTimeout(reconnect);
      events?.close();
    };
  }, [taskId, run?.status]);
  useEffect(() => {
    if (!task) return;
    void loadHistory(page, historyQuery);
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
    if (!isGuest && memory && !assistantAvailable && !readOnlyHistory.current) setEditor(true);
  }, [isGuest, memory?.revision, assistantAvailable]);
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
    if (isGuest) {
      if (!message.trim()) return;
      rememberGuestDraft('agent', { message: message.trim() });
      requireAuth({
        actionLabel: '发送智能助手需求并生成方案',
        returnTo: '/dashboard/agent',
        preserveNote: '你刚才输入的需求草稿已暂存在本浏览器会话中，登录后将自动恢复到输入框。',
      });
      return;
    }
    if (!assistantAvailable) {
      if (memory) setEditor(true);
      return;
    }
    if (
      lock.current ||
      uploading ||
      !message.trim() ||
      !catalog?.ready ||
      !canUseSkills ||
      (taskId && !task)
    )
      return;
    const submittingId = taskId,
      wasRunning = running;
    lock.current = true;
    setBusy(true);
    setError('');
    setBillingError('');
    setNotice('');
    try {
      const body = {
          message: message.trim(),
          ...(skillMode === 'auto' ? { skillMode } : { skillIds: [...selectedSkillIds].sort() }),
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
      void loadHistory(page, historyQuery);
    } catch (e) {
      if (alive.current && currentTaskId.current === submittingId) {
        const message = messageOf(e);
        setError(message);
        if (e instanceof ApiError && e.status === 402) setBillingError(message);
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
        void loadHistory(page, historyQuery);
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
              void loadHistory(page, historyQuery);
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
    if (!assistantAvailable) {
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
      void loadHistory(page, historyQuery);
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
  function triggerComposerPulse() {
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
    setComposerPulse(true);
    pulseTimer.current = setTimeout(() => setComposerPulse(false), 950);
  }
  function fillReplyTemplate(items: string[]) {
    setMessage('补充以下信息：\n' + items.map((item, idx) => `${idx + 1}. ${item}：`).join('\n'));
    triggerComposerPulse();
    requestAnimationFrame(() => {
      const field = input.current;
      if (!field) return;
      field.focus();
      const afterHeader = field.value.indexOf('\n');
      const firstLineEnd = afterHeader >= 0 ? field.value.indexOf('\n', afterHeader + 1) : -1;
      const pos = firstLineEnd > 0 ? firstLineEnd : field.value.length;
      field.setSelectionRange(pos, pos);
    });
  }
  function adjust(a: Artifact) {
    setTarget(a.id);
    if (compact) setPanel(false);
    triggerComposerPulse();
    requestAnimationFrame(() => input.current?.focus());
  }
  function refineDoc(doc: DeliverableDoc) {
    setMessage(`基于「${doc.title}（V${doc.version}）」继续调整：`);
    if (compact) setPanel(false);
    triggerComposerPulse();
    requestAnimationFrame(() => input.current?.focus());
  }
  function openArtifact(id: string) {
    setHistoryOpen(false);
    setSelectedId(id);
    setStudioTab('visual');
    setPanel(true);
  }
  function openDoc(docId: string) {
    setHistoryOpen(false);
    setSelectedDocId(docId);
    setStudioTab('doc');
    setPanel(true);
  }
  function openStudioPanel() {
    setHistoryOpen(false);
    if (!selectedId && !groups.length && !(task?.otaResults?.length ?? 0)) {
      setStudioTab(deliverableDocs.length ? 'doc' : 'context');
    } else if (selectedId && groups.length > 0 && studioTab !== 'doc') {
      setStudioTab('visual');
    }
    setPanel(true);
  }
  function toggleStudioPanel() {
    if (panel) {
      setPanel(false);
      return;
    }
    openStudioPanel();
  }

  const groupedHistory = history ? groupHistoryItems(history.items) : [];
  const historyPanel = (
    <Modal title="历史对话" className="agent-history-modal" onClose={closeHistory}>
      <div className="agent-history-heading">
        <h2>历史对话</h2>
        <button
          type="button"
          className="icon-button"
          onClick={() => void loadHistory(page, historyQuery)}
          aria-label="刷新对话记录"
        >
          <Icon name="refresh" size={16} />
        </button>
      </div>
      <button
        type="button"
        className="agent-new-task"
        disabled={busy || uploading}
        onClick={() => navigate()}
      >
        <Icon name="edit" size={16} />
        新建对话
        <Icon name="plus" size={15} />
      </button>
      <div className="agent-history-search">
        <Icon name="search" size={14} className="agent-history-search-icon" />
        <input
          type="search"
          aria-label="搜索历史对话"
          placeholder="搜索历史对话标题…"
          maxLength={120}
          value={historySearch}
          onChange={(e) => setHistorySearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              setHistoryQuery(historySearch);
              setPage(1);
            }
          }}
        />
        {historySearch && (
          <button
            type="button"
            className="agent-history-search-clear"
            aria-label="清除搜索"
            onClick={() => {
              setHistorySearch('');
              setHistoryQuery('');
              setPage(1);
            }}
          >
            <Icon name="close" size={13} />
          </button>
        )}
      </div>
      <div className="agent-task-list">
        {historyError ? (
          <p role="alert">{historyError}</p>
        ) : !history ? (
          <p>正在读取对话…</p>
        ) : !history.items.length ? (
          historyQuery.trim() ? (
            <div className="agent-history-empty">
              <p>没有匹配的历史对话</p>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setHistorySearch('');
                  setHistoryQuery('');
                  setPage(1);
                }}
              >
                清空搜索
              </button>
            </div>
          ) : (
            <p>从一个想法开始创作</p>
          )
        ) : (
          groupedHistory.map((group) => (
            <div key={group.label} className="agent-history-group">
              <div className="agent-history-group-label">{group.label}</div>
              {group.items.map((t, idx) => (
                <button
                  type="button"
                  key={t.id}
                  className={'agent-history-item' + (t.id === taskId ? ' selected' : '')}
                  style={{ animationDelay: Math.min(idx * 35, 180) + 'ms' }}
                  disabled={busy || uploading}
                  onClick={() => navigate(t.id)}
                  aria-current={t.id === taskId ? 'true' : undefined}
                  title={t.title + ' · ' + (agentStates[t.status] ?? t.status)}
                >
                  <span
                    className={'agent-history-dot ' + t.status}
                    aria-label={agentStates[t.status] ?? t.status}
                  />
                  <span className="agent-history-title">{t.title}</span>
                  <time className="agent-history-time" dateTime={t.updatedAt}>
                    {formatHistoryTime(t.updatedAt)}
                  </time>
                </button>
              ))}
            </div>
          ))
        )}
      </div>
      {history && history.total > 12 && (
        <div className="agent-history-pagination">
          <button
            type="button"
            className="icon-button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
            aria-label="上一页对话"
          >
            ←
          </button>
          <span>第 {page} 页</span>
          <button
            type="button"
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
      docs={deliverableDocs}
      otaResults={task?.otaResults ?? []}
      plan={task?.plan ?? null}
      sources={task?.sources ?? []}
      activeTab={studioTab}
      onTabChange={setStudioTab}
      selectedDocId={selectedDocId}
      onSelectDoc={setSelectedDocId}
      onRefineDoc={refineDoc}
      onCopyDoc={(text) => void copy(text)}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onAdjust={adjust}
      onDownload={downloadMaterial}
      onClose={() => setPanel(false)}
    />
  );
  const knownRuns = new Set(task?.runs.map((r) => r.id));
  const hotelProfile = memory?.hotelProfile;
  const hotelType = hotelProfile ? hotelProfileTypeLabel(hotelProfile) : '';
  const hotelMeta = [
    hotelProfile?.city,
    hotelProfile?.district,
    hotelType,
    hotelProfile?.starRating,
  ]
    .filter(Boolean)
    .join(' · ');
  const recentItems = (recent?.items ?? history?.items ?? []).slice(0, 3);
  const adminSample = guestShowcase?.sample ?? null;
  const activeGuestSample: PublicAgentSampleView =
    adminSample && guestSampleChoice === 'admin' ? adminSample : BUILTIN_AGENT_GUEST_DEMO;
  const sampleFirstUserPrompt =
    activeGuestSample.messages.find((m) => m.role === 'user')?.content ?? '';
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
          <button
            type="button"
            className="agent-toolbar-btn"
            disabled={busy || uploading}
            onClick={() => {
              if (isGuest) {
                setGuestViewMode('welcome');
                requestAnimationFrame(() => input.current?.focus());
                return;
              }
              navigate();
            }}
          >
            <Icon name="edit" size={15} />
            新建对话
          </button>
          <button
            type="button"
            className="agent-toolbar-btn"
            aria-expanded={historyOpen}
            onClick={() => {
              if (isGuest) {
                requireAuth({
                  actionLabel: '查看个人历史对话记录',
                  returnTo: '/dashboard/agent',
                });
                return;
              }
              setPanel(false);
              setHistoryOpen(true);
            }}
          >
            <Icon name="history" size={15} />
            历史对话
          </button>
        </div>
        {taskId && (
          <div className="agent-heading">
            <h1 title={task?.title}>{task?.title ?? '智能助手'}</h1>
            <span className="agent-task-status" data-status={run?.status ?? ''}>
              <span
                className={'agent-status-dot' + (running ? ' is-pulsing' : '')}
                aria-hidden="true"
              />
              {task ? (agentStates[run?.status ?? ''] ?? '等待处理') : '智宿AI'}
            </span>
          </div>
        )}
        <div className="agent-topbar-right">
          <SkillSelector
            mode={skillMode}
            onModeChange={setSkillMode}
            onChange={setSelectedSkillIds}
            onReady={setSkillsReady}
            isGuest={isGuest}
            guestSkills={guestShowcase?.skills}
            onRequireAuth={() =>
              requireAuth({
                actionLabel: '自定义启用智能助手技能',
                returnTo: '/dashboard/agent',
              })
            }
          />
          {taskId && task && (
            <div className="agent-top-actions">
              <button
                type="button"
                className={'agent-results-trigger' + (panel ? ' active' : '')}
                aria-label="成果"
                title="打开成果与方案工作台"
                aria-expanded={panel}
                onClick={toggleStudioPanel}
              >
                <Icon name="panel" size={15} />
                成果<span>{deliverableCount}</span>
              </button>
              <details className="agent-task-menu">
                <summary aria-label="对话设置">
                  <Icon name="more" size={16} />
                </summary>
                <div>
                  <button
                    type="button"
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
                    type="button"
                    className="danger"
                    disabled={busy || uploading}
                    onClick={() => void change('delete')}
                  >
                    删除对话
                  </button>
                </div>
              </details>
            </div>
          )}
          <button
            type="button"
            className="agent-memory-trigger"
            aria-label="酒店资料与偏好"
            onClick={() => {
              if (isGuest) {
                requireAuth({
                  actionLabel: '配置专属酒店档案与创作偏好',
                  returnTo: '/dashboard/agent?profile=1',
                });
                return;
              }
              setEditor(true);
            }}
            disabled={!isGuest && !memory}
          >
            <Icon name="document" size={15} />
            <span className="agent-memory-name">
              {memory?.readiness === 'READY' && hotelProfile?.name
                ? hotelProfile.name
                : '酒店资料与偏好'}
            </span>
            {isGuest ? (
              <span className="agent-memory-state" data-ready="false">
                登录后配置
              </span>
            ) : (
              memory && (
                <span
                  className="agent-memory-state"
                  data-ready={memory.readiness === 'READY' ? 'true' : 'false'}
                >
                  <span className="agent-memory-dot" aria-hidden="true" />
                  {memory.readiness === 'READY' ? '已启用' : '待完善'}
                </span>
              )
            )}
          </button>
        </div>
      </header>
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
              {!isGuest && catalog && !catalog.ready && (
                <p className="agent-info">
                  智能助手尚未配置就绪，请联系管理员。你仍可完善酒店资料。
                </p>
              )}
              {!catalog && !error && <Skeleton label="正在加载智能助手" />}
              {taskError && (
                <ErrorNotice message={taskError} retry={() => window.location.reload()} />
              )}
              {isGuest && guestViewMode === 'sample' ? (
                <section className="agent-guest-showcase" aria-label="智能助手示例对话">
                  <div className="agent-guest-showcase-bar">
                    <div className="agent-guest-badge-group">
                      <span className="agent-guest-badge">
                        {activeGuestSample.source === 'builtin'
                          ? '平台内置精选案例'
                          : '管理员配置示例'}
                      </span>
                      <span className="agent-guest-badge is-readonly">只读示例对话</span>
                    </div>
                    <div className="agent-guest-switcher">
                      {adminSample && (
                        <>
                          <button
                            type="button"
                            className={guestSampleChoice === 'admin' ? 'is-active' : ''}
                            onClick={() => setGuestSampleChoice('admin')}
                          >
                            管理员配置示例
                          </button>
                          <button
                            type="button"
                            className={guestSampleChoice === 'builtin' ? 'is-active' : ''}
                            onClick={() => setGuestSampleChoice('builtin')}
                          >
                            平台内置精选案例
                          </button>
                        </>
                      )}
                      <button type="button" onClick={() => setGuestViewMode('welcome')}>
                        切换到空白对话区
                      </button>
                    </div>
                  </div>

                  <h2 className="agent-guest-title">{activeGuestSample.title}</h2>

                  {activeGuestSample.planGoal && (
                    <div className="agent-guest-plan">
                      <strong>任务目标与规划摘要</strong>
                      <span>{activeGuestSample.planGoal}</span>
                    </div>
                  )}

                  {activeGuestSample.steps.length > 0 && (
                    <ol className="agent-guest-steps" aria-label="示例执行步骤">
                      {activeGuestSample.steps.map((step) => (
                        <li key={step.id}>
                          <strong>{labels[step.name] ?? step.name}</strong>
                          {step.detail ? `：${step.detail}` : ''}
                        </li>
                      ))}
                    </ol>
                  )}

                  <div className="agent-timeline">
                    {activeGuestSample.messages.map((m) => (
                      <div key={m.id} className={'agent-message ' + m.role}>
                        {m.role === 'user' ? (
                          <p>{m.content}</p>
                        ) : (
                          <>
                            <RichText text={m.content} sources={[]} />
                            <div className="agent-message-actions">
                              <button
                                type="button"
                                className="icon-button agent-copy-message"
                                aria-label="复制示例回复"
                                onClick={() => void copy(m.content)}
                              >
                                <Icon name="copy" size={14} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>

                  {activeGuestSample.proposal && (
                    <div className="agent-guest-proposal">
                      <div className="agent-guest-proposal-copy">
                        <h4>
                          配套视觉提案：{activeGuestSample.proposal.title}
                          {activeGuestSample.proposal.size
                            ? `（${activeGuestSample.proposal.size}）`
                            : ''}
                        </h4>
                        <p>{activeGuestSample.proposal.description}</p>
                      </div>
                      <button
                        type="button"
                        className="outline"
                        onClick={() =>
                          requireAuth({
                            actionLabel: '生成示例方案对应的宣传图',
                            returnTo: '/dashboard/agent',
                          })
                        }
                      >
                        登录后生成此宣传图
                      </button>
                    </div>
                  )}

                  <div className="agent-guest-footer">
                    {sampleFirstUserPrompt && (
                      <button
                        type="button"
                        className="outline"
                        onClick={() => {
                          setMessage(sampleFirstUserPrompt);
                          input.current?.focus();
                        }}
                      >
                        将示例提示词填入输入框试写
                      </button>
                    )}
                    <button
                      type="button"
                      className="button"
                      onClick={() =>
                        requireAuth({
                          actionLabel: '开启我的酒店专属 AI 对话',
                          returnTo: '/dashboard/agent',
                        })
                      }
                    >
                      登录开始我的酒店专属对话
                    </button>
                  </div>
                </section>
              ) : taskId && !task && !taskError ? (
                <Skeleton label="正在读取对话" />
              ) : !taskId ? (
                <div className="agent-welcome">
                  <div className="agent-welcome-pill agent-stagger-item agent-stagger-1">
                    <span className="agent-welcome-mark" aria-hidden="true">
                      <BrandMark size={18} />
                    </span>
                    <span>你好，{user?.displayName ?? user?.username ?? '访客'}</span>
                    {memory?.readiness === 'READY' && hotelProfile?.name && (
                      <span className="agent-welcome-hotel" aria-hidden="true">
                        {hotelProfile.name}
                      </span>
                    )}
                  </div>
                  <h2 className="agent-stagger-item agent-stagger-2">今天，为酒店创造些什么？</h2>
                  <p className="agent-welcome-sub agent-stagger-item agent-stagger-3">
                    整合酒店档案、联网情报与视觉创作，从一句需求直接产出可执行方案与成图。
                  </p>
                  {isGuest && (
                    <div style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="outline"
                        onClick={() => setGuestViewMode('sample')}
                      >
                        查看精选酒店示例对话
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                task && (
                  <div className="agent-timeline">
                    <TaskProgress task={task} onFillMissing={fillReplyTemplate} />
                    {task.messages
                      .filter((m) => !m.runId || !knownRuns.has(m.runId))
                      .map((m) => (
                        <div className={'agent-message ' + m.role} key={m.id}>
                          <RichText text={m.content} sources={task.sources} />
                        </div>
                      ))}
                    {[...task.runs].reverse().map((r) => {
                      const runMessages = task.messages.filter(
                        (m) => m.runId === r.id && m.role !== 'user',
                      );
                      const userMessages = task.messages.filter(
                        (m) => m.runId === r.id && m.role === 'user',
                      );
                      const runAttachments = r.attachments ?? [];
                      const isLatestRun = r.id === task.runs[0]?.id;
                      return (
                        <section
                          className="agent-turn"
                          key={r.id}
                          data-run-id={r.id}
                          aria-label={'创作批次：' + date(r.createdAt)}
                        >
                          {(runAttachments.length > 0 || userMessages.length > 0) && (
                            <div className="agent-user-turn">
                              {runAttachments.length > 0 && (
                                <UserAttachments
                                  attachments={runAttachments}
                                  onOpen={(items, index) => setLightbox({ items, index })}
                                />
                              )}
                              {userMessages.map((m) => (
                                <div className="agent-message user" key={m.id}>
                                  <p>{m.content}</p>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="agent-assistant-label">
                            <span className="agent-assistant-avatar" aria-hidden="true">
                              <BrandMark size={14} />
                            </span>
                            <span>智宿AI</span>
                            <span className="agent-assistant-role" aria-hidden="true">
                              酒店运营顾问
                            </span>
                          </div>
                          <Execution run={r} />
                          {runMessages.map((m, mIdx) => {
                            const isDeliverable = deliverableDocs.some((d) => d.id === m.id);
                            const clarifyItems =
                              isLatestRun && !running && mIdx === runMessages.length - 1
                                ? extractClarificationItems(m.content, r.status)
                                : [];
                            return (
                              <div key={m.id}>
                                <div className="agent-message assistant">
                                  <RichText text={m.content} sources={task.sources} />
                                  <div className="agent-message-actions">
                                    {isDeliverable && (
                                      <button
                                        type="button"
                                        className="agent-open-studio-btn"
                                        onClick={() => openDoc(m.id)}
                                      >
                                        <Icon name="panel" size={13} />
                                        在工作台展开
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="icon-button agent-copy-message"
                                      aria-label="复制回复"
                                      onClick={() => void copy(m.content)}
                                    >
                                      <Icon name="copy" size={14} />
                                    </button>
                                  </div>
                                </div>
                                {clarifyItems.length > 0 && (
                                  <div
                                    className="agent-clarify-bar"
                                    role="region"
                                    aria-label="快捷补充前提"
                                  >
                                    <div className="agent-clarify-head">
                                      <span>待确认前提（{clarifyItems.length} 项）</span>
                                      <button
                                        type="button"
                                        className="agent-clarify-fill"
                                        onClick={() => fillReplyTemplate(clarifyItems)}
                                      >
                                        <Icon name="edit" size={13} />
                                        一键填入回复模板
                                      </button>
                                    </div>
                                    <div className="agent-clarify-chips">
                                      {clarifyItems.map((item, idx) => (
                                        <span key={item} className="agent-clarify-chip">
                                          {idx + 1}. {item}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {r.steps
                            .filter(
                              (s) => s.name === 'planner' && s.status === 'WAITING' && s.preview,
                            )
                            .map((s) => (
                              <div
                                className="agent-message assistant is-streaming"
                                key={s.id}
                                aria-label="正在撰写回复"
                              >
                                <RichText text={s.preview} sources={task.sources} />
                                <div className="agent-streaming-foot" aria-hidden="true">
                                  <span className="agent-streaming-caret" />
                                  <span>正在生成回复…</span>
                                </div>
                                <span className="agent-streaming-bar" aria-hidden="true">
                                  <span />
                                </span>
                              </div>
                            ))}
                          {r.errorCode && (
                            <p className="agent-info">{statusMessage(r.errorCode)}</p>
                          )}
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
                          {(r.canRetry ??
                            (['FAILED', 'PARTIAL', 'STOPPED'].includes(r.status) &&
                              r.steps.some((s) => s.status === 'FAILED' && s.requestId))) && (
                            <button
                              type="button"
                              className="outline button agent-retry-btn"
                              disabled={busy || uploading || running}
                              onClick={() => void retryRun(r)}
                            >
                              重试失败步骤
                            </button>
                          )}
                          <div className="agent-artifact-list">
                            {task.artifacts
                              .filter((a) => a.runId === r.id)
                              .map((a) => (
                                <ArtifactCard key={a.id} artifact={a} onOpen={openArtifact} />
                              ))}
                          </div>
                        </section>
                      );
                    })}
                    <TaskOutcomeSummary
                      task={task}
                      deliverableCount={deliverableCount}
                      onOpenStudio={deliverableCount ? openStudioPanel : undefined}
                      onContinue={(prompt) => {
                        setMessage(prompt);
                        input.current?.focus();
                      }}
                    />
                    {showFeedback && (
                      <TaskFeedback
                        taskId={task.id}
                        value={task.feedback}
                        onSubmitted={(feedback) =>
                          setTask((current) =>
                            current?.id === task.id ? { ...current, feedback } : current,
                          )
                        }
                      />
                    )}
                    {task.sources.length > 0 && (
                      <details
                        className="agent-sources"
                        data-open={sourcesOpen ? 'true' : 'false'}
                        open
                      >
                        <summary
                          aria-expanded={sourcesOpen}
                          onClick={(e) => {
                            e.preventDefault();
                            setSourcesOpen((v) => !v);
                          }}
                        >
                          <Icon name="globe" size={15} />
                          <span>本对话参考来源 · {task.sources.length}</span>
                          <Icon name="down" size={14} className="agent-sources-chevron" />
                        </summary>
                        <div className="agent-collapse" aria-hidden={!sourcesOpen}>
                          <div className="agent-collapse-inner">
                            <ol>
                              {task.sources.map((s) => (
                                <li key={s.id}>
                                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                                    [{s.number}] {s.title} ↗
                                  </a>
                                  <small>
                                    {new URL(s.url).hostname}
                                    {s.publishedAt ? ' · 发布于 ' + date(s.publishedAt) : ''} ·
                                    检索于 {date(s.retrievedAt)}
                                  </small>
                                </li>
                              ))}
                            </ol>
                          </div>
                        </div>
                      </details>
                    )}
                  </div>
                )
              )}
            </div>
          </div>
          {unseen && task && (
            <button
              type="button"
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
            {error &&
              error === billingError &&
              summary?.registrationTrial &&
              (!summary.subscription || summary.subscription.source === 'REGISTRATION_TRIAL') && (
                <Link className="text-link" href="/dashboard/billing">
                  查看积分和正式套餐
                </Link>
              )}
            {selectedTarget && (
              <div className="agent-target">
                <Icon name="edit" size={16} />
                <span>
                  正在调整：{artifactName(selectedTarget)} · V{selectedTarget.visual?.sequence}
                </span>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setTarget('')}
                  aria-label="取消调整目标"
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            )}
            <div
              className={
                'agent-composer-shell' +
                (!taskId ? ' agent-stagger-item agent-stagger-4' : '') +
                (composerPulse ? ' is-highlighted' : '')
              }
            >
              <div className="agent-composer">
                <label className="sr-only" htmlFor="agent-message">
                  创作需求
                </label>
                <textarea
                  ref={input}
                  id="agent-message"
                  rows={taskId ? 1 : 2}
                  maxLength={limits?.textInputChars ?? undefined}
                  placeholder={
                    task ? '继续描述你想调整的内容…' : '说说你的想法，或上传图片开始创作…'
                  }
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
                    maximum={isGuest ? 1 : referenceLimit}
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
                        type="button"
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
                        type="button"
                        className="agent-send"
                        aria-label={running ? '发送补充要求' : task ? '发送' : '开始创作'}
                        title={running ? '发送补充要求' : '发送'}
                        disabled={
                          isGuest
                            ? !message.trim()
                            : busy ||
                              uploading ||
                              !message.trim() ||
                              !catalog?.ready ||
                              !canUseSkills ||
                              !assistantAvailable ||
                              !!(taskId && !task)
                        }
                        onClick={() => void submit()}
                      >
                        <Icon name="up" size={18} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
            {(hasHotelLogo || selectedTarget?.visual) && (
              <p className="agent-reference-limit muted">
                图片创作最多可用 {imageSlots} 张其他参考图。酒店
                Logo、调整基准图各占一个参考图位置。
              </p>
            )}
            <div className="agent-composer-caption">
              <span>
                {isGuest ? (
                  '游客可自由编辑需求或点击快捷卡片预填，发送时登录后自动恢复草稿'
                ) : memory?.readiness === 'READY' ? (
                  <>
                    <Icon name="check" size={13} />
                    酒店资料与创作偏好已启用
                  </>
                ) : assistantAvailable ? (
                  '可随时补充酒店资料与创作偏好'
                ) : (
                  '请完成基础设置或点击「跳过」'
                )}
              </span>
              <span>Enter 发送 · Shift + Enter 换行</span>
            </div>
            {!taskId && (
              <>
                <AgentStarterCards
                  isGuest={isGuest}
                  guestItems={guestShowcase?.starters}
                  onSelect={(prompt) => {
                    setMessage(prompt);
                    input.current?.focus();
                  }}
                />
                <div className="agent-home-dock agent-stagger-item agent-stagger-5">
                  <section className="agent-dock-card agent-recent-card" aria-label="近期对话">
                    <div className="agent-dock-head">
                      <h3>{recentItems.length ? '继续近期对话' : '三步完成酒店创作'}</h3>
                      {recentItems.length > 0 && (
                        <button
                          type="button"
                          className="agent-dock-link"
                          disabled={busy || uploading}
                          onClick={() => {
                            setPanel(false);
                            setHistoryOpen(true);
                          }}
                        >
                          全部记录 →
                        </button>
                      )}
                    </div>
                    {recentItems.length ? (
                      <div className="agent-recent-list">
                        {recentItems.map((t) => (
                          <button
                            type="button"
                            key={t.id}
                            className="agent-recent-item"
                            disabled={busy || uploading}
                            onClick={() => navigate(t.id)}
                          >
                            <span className={'agent-history-dot ' + t.status} aria-hidden="true" />
                            <span className="agent-recent-title">{t.title}</span>
                            <small>{date(t.updatedAt)}</small>
                            <Icon name="arrow" size={13} />
                          </button>
                        ))}
                      </div>
                    ) : (
                      <ol className="agent-workflow-steps">
                        <li>
                          <span>01</span>
                          <div>
                            <strong>描述目标</strong>
                            <p>输入运营想法，或附带酒店实景参考图</p>
                          </div>
                        </li>
                        <li>
                          <span>02</span>
                          <div>
                            <strong>审核方案与依据</strong>
                            <p>自动结合联网热点与酒店档案整理方案</p>
                          </div>
                        </li>
                        <li>
                          <span>03</span>
                          <div>
                            <strong>交付与多轮精修</strong>
                            <p>文案在对话中继续修改，图片可预览并打开专业工作台</p>
                          </div>
                        </li>
                      </ol>
                    )}
                  </section>
                  <section className="agent-dock-card agent-brain-card" aria-label="酒店大脑摘要">
                    {isGuest ? (
                      <div className="agent-onboarding">
                        <div>
                          <h3>登录后开启专属酒店记忆</h3>
                          <p>录入酒店位置、客群定位、核心卖点与品牌 Logo，每次创作自动引用。</p>
                        </div>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() =>
                            requireAuth({
                              actionLabel: '配置专属酒店档案与创作偏好',
                              returnTo: '/dashboard/agent?profile=1',
                            })
                          }
                        >
                          登录完善资料
                        </button>
                      </div>
                    ) : memory && memory.readiness !== 'READY' ? (
                      <div className="agent-onboarding">
                        <div>
                          <h3>让助手更了解你的酒店</h3>
                          <p>补充位置、特色与客群，创作时会自动参考。</p>
                        </div>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setEditor(true)}
                        >
                          完善酒店资料
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="agent-dock-head">
                          <h3>酒店上下文记忆</h3>
                          <button
                            type="button"
                            className="agent-dock-link"
                            disabled={!memory}
                            onClick={() => setEditor(true)}
                          >
                            管理资料 →
                          </button>
                        </div>
                        <div className="agent-brain-body">
                          <strong>{hotelProfile?.name || '酒店资料与创作偏好已启用'}</strong>
                          {hotelMeta && <p>{hotelMeta}</p>}
                          <div className="agent-brain-chips">
                            {hotelProfile?.sellingPoints.slice(0, 3).map((point) => (
                              <span key={point}>{point}</span>
                            ))}
                            {memory?.creativePreferences.tones[0] && (
                              <span className="tone">{memory.creativePreferences.tones[0]}</span>
                            )}
                            {memory?.logoMaterialId && <span className="logo">真实 Logo</span>}
                          </div>
                        </div>
                      </>
                    )}
                  </section>
                </div>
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
          onSaved={(v, intent) => {
            readOnlyHistory.current = false;
            setMemory(v);
            const available = canUseAgentMemory(v);
            if (!available) setEditorVersion((n) => n + 1);
            setEditor(!available);
            setNotice(
              v.readiness === 'READY'
                ? '酒店资料与创作偏好已保存并启用'
                : intent === 'skip'
                  ? '已跳过基础设置，可以直接发送消息'
                  : intent === 'clear'
                    ? '酒店资料已清空'
                    : available
                      ? '酒店资料已保存为草稿'
                      : '资料已保存，请完成基础设置或点击「跳过」',
            );
          }}
        />
      )}
      {lightbox && (
        <AttachmentLightbox
          items={lightbox.items}
          index={lightbox.index}
          onIndexChange={(index) => setLightbox((cur) => (cur ? { ...cur, index } : null))}
          onClose={() => setLightbox(null)}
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
