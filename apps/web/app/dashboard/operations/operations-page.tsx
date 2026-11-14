'use client';
import { useGenerationLimits, ContentTextarea } from '../content-limits';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';

import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import { streamGeneration } from '../../../../../packages/client/src/generation';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import { asReference } from '../../../../../packages/client/src/materials';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import {
  operationScenes,
  operationText,
  type OperationScene,
  type OperationForm,
  type OperationsCatalog,
  type OperationCreation,
  type OperationPage,
  type OperationsProfile,
  type OperationOutput,
  type OperationRevision,
  type OperationNode,
  type OperationNodeDate,
} from '../../../../../packages/contracts/src/operations';
import {
  generationStatus,
  generationFailureMessage,
  generationPhaseLabel,
  type GenerationPhase,
} from '../../../../../packages/contracts/src/generation';
import { PageHeading, ErrorNotice, Skeleton, date, Icon } from '../../ui';
import Modal from '../../modal';
import ReferencePicker from '../reference-picker';
import { useDashboard } from '../shell';
import OperationContent from './content';
import BriefForm from './brief-form';
import OperationOutline from './outline';
const empty: OperationForm = {
  templateVersionId: '',
  facts: '',
  style: '',
  length: '标准',
  platform: '通用',
  duration: '30秒',
  values: {},
  materialIds: [],
};
const nodeCount = 4;
interface MarketingNode {
  key: string;
  name: string;
  when: string;
  text: string;
  brief: string;
}
/** 具体日期由后端按当前年份换算，这里只显示并取最近的几个。 */
function nodeWhen(date: OperationNodeDate) {
  if (date.active) return '进行中';
  const days = date.daysFromToday;
  return `${days === 0 ? '今天' : days + '天后'} · ${date.month}月${date.day}日`;
}
/** 旧版接口没有 date 字段，缺字段等于没有日期，直接不上首页而不是让它炸掉整页。 */
function buildMarketingNodes(nodes: OperationNode[]): MarketingNode[] {
  return nodes
    .filter((n): n is OperationNode & { date: OperationNodeDate } => n.date != null)
    .sort((a, b) => a.date.daysFromToday - b.date.daysFromToday)
    .slice(0, nodeCount)
    .map((n) => ({
      key: n.id,
      name: n.name,
      when: nodeWhen(n.date),
      text: n.description,
      brief: n.brief ?? '',
    }));
}
function formatElapsed(seconds: number) {
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}
function decodePartialString(raw: string) {
  let value = raw;
  if (value.endsWith('\\')) value = value.slice(0, -1);
  else value = value.replace(/\\u[0-9a-fA-F]{0,3}$/, '');
  try {
    return JSON.parse('"' + value + '"') as string;
  } catch {
    return value
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
}
function previewText(raw: string) {
  const trimmed = raw.trimStart();
  if (!trimmed) return '';
  if (!trimmed.startsWith('{') && !trimmed.startsWith('```')) return raw;
  const parts: string[] = [];
  for (const match of raw.matchAll(
    /"(title|heading|body|timing|action|duration|visual|narration|advice)"\s*:\s*"((?:\\.|[^"\\])*)/g,
  )) {
    const key = match[1]!;
    const text = decodePartialString(match[2] ?? '');
    if (!text) continue;
    if (key === 'title') parts.push(text);
    else if (key === 'heading') parts.push(`【${text}】`);
    else if (key === 'timing') parts.push(`• ${text}`);
    else if (key === 'duration') parts.push(`镜头 · ${text}`);
    else if (key === 'visual') parts.push(`画面：${text}`);
    else if (key === 'narration') parts.push(`口播：${text}`);
    else if (key === 'advice') parts.push(`拍摄建议：${text}`);
    else parts.push(text);
  }
  const suggestionsMatch = raw.match(/"imageSuggestions"\s*:\s*\[([\s\S]*)$/);
  if (suggestionsMatch?.[1]) {
    const items = [...suggestionsMatch[1].matchAll(/"((?:\\.|[^"\\])*)/g)]
      .map((m) => decodePartialString(m[1] ?? '').trim())
      .filter(Boolean);
    if (items.length)
      parts.push(`【配图建议】\n${items.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);
  }
  return parts.join('\n\n');
}
function streamedSectionsState(
  raw: string,
  templateSections: string[],
  action: OperationRevision['action'],
) {
  if (action === 'storyboard') {
    const hasShots = /"shots"\s*:/.test(raw);
    const pastShots = /"imageSuggestions"\s*:/.test(raw);
    return templateSections.map(() =>
      pastShots ? ('done' as const) : hasShots ? ('active' as const) : ('pending' as const),
    );
  }
  const trimmed = raw.trimStart();
  if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('```')) {
    return templateSections.map((_, idx) =>
      idx === 0 ? ('active' as const) : ('pending' as const),
    );
  }
  const headings = [...raw.matchAll(/"heading"\s*:\s*"((?:\\.|[^"\\])*)/g)]
    .map((m) => decodePartialString(m[1] ?? '').trim())
    .filter(Boolean);
  const pastSections = /"(?:timeline|shots|imageSuggestions)"\s*:/.test(raw);
  const matchedIndices = headings.map((h) =>
    templateSections.findIndex((s) => h === s || h.includes(s) || s.includes(h)),
  );
  const highestIndex = matchedIndices.reduce(
    (max, matched, idx) => Math.max(max, matched >= 0 ? matched : idx),
    -1,
  );
  return templateSections.map((_, idx) => {
    const matchedPos = matchedIndices.indexOf(idx);
    const activePos = matchedPos >= 0 ? matchedPos : idx <= highestIndex ? idx : -1;
    if (activePos === -1) return 'pending' as const;
    if (pastSections || activePos < headings.length - 1 || idx < highestIndex)
      return 'done' as const;
    return 'active' as const;
  });
}
export default function OperationsPage() {
  const limits = useGenerationLimits();
  const { refresh, summary } = useDashboard();
  const [catalog, setCatalog] = useState<OperationsCatalog>(),
    [rail, setRail] = useState<MarketingNode[]>(),
    [profile, setProfile] = useState<OperationsProfile>({ facts: '', revision: 0 }),
    [profileOpen, setProfileOpen] = useState(false),
    [profileFacts, setProfileFacts] = useState('');
  const [scene, setScene] = useState<OperationScene>(),
    [form, setForm] = useState<OperationForm>(empty),
    [work, setWork] = useState<OperationCreation>(),
    [selected, setSelected] = useState('');
  const [references, setReferences] = useState<SelectedReference[]>([]),
    [uploading, setUploading] = useState(false),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [tab, setTab] = useState('start'),
    [mobileTab, setMobileTab] = useState('settings'),
    [more, setMore] = useState(false),
    [partial, setPartial] = useState(''),
    [thinking, setThinking] = useState(''),
    [thinkingOpen, setThinkingOpen] = useState(true),
    [elapsed, setElapsed] = useState(0),
    [progress, setProgress] = useState<{ id: string; phase: GenerationPhase }>(),
    [instruction, setInstruction] = useState('');
  const [page, setPage] = useState(1),
    [history, setHistory] = useState<OperationPage>(),
    [sceneFilter, setSceneFilter] = useState(''),
    [statusFilter, setStatusFilter] = useState(''),
    [rename, setRename] = useState(false),
    [title, setTitle] = useState('');
  const [edited, setEdited] = useState<OperationOutput>(),
    [editing, setEditing] = useState(false);
  const alive = useRef(true),
    bootstrap = useRef(0),
    serial = useRef(0),
    historySerial = useRef(0),
    lock = useRef(false),
    key = useRef(''),
    catalogRef = useRef<OperationsCatalog>(undefined),
    thinkingBodyRef = useRef<HTMLDivElement>(null),
    stickThinking = useRef(true);
  const revision = work?.revisions.find((r) => r.id === selected) ?? work?.revisions.at(-1);
  const template = catalog?.templates.find((t) => t.scene === scene),
    model = catalog?.generation,
    limit = Math.min(REFERENCE_MAX_FILES, model?.maxReferenceImages ?? 0);
  const running =
      revision?.generation && ['PENDING', 'RUNNING'].includes(revision.generation.status),
    usable = revision && (!revision.generation || revision.generation.status === 'SUCCEEDED');
  const activePhase =
    progress && progress.id === revision?.generation?.id ? progress.phase : undefined;
  const displayStatus =
    revision?.source === 'EDIT'
      ? ('SUCCEEDED' as const)
      : activePhase && revision?.generation?.status === 'PENDING'
        ? ('RUNNING' as const)
        : revision?.generation?.status;
  const streamSections =
    revision?.action === 'storyboard'
      ? ['拍摄分镜']
      : revision?.template.sections.length
        ? revision.template.sections
        : ['正文'];
  const streamStates = revision
    ? streamedSectionsState(partial, streamSections, revision.action)
    : [];
  const missingFields = template?.fields.filter((f) => f.required && !form.values[f.key]?.trim());
  const generationIssue = !template
    ? '此场景暂未开放。'
    : !model
      ? '文本服务暂不可用，请稍后重试。'
      : !summary
        ? '正在读取订阅状态…'
        : !summary.subscription
          ? '请先在订阅与积分开通订阅套餐。'
          : uploading
            ? '参考图上传中，请稍候。'
            : references.length > limit
              ? '参考图超过本次数量上限，请移除部分图片。'
              : references.some((r) => r.available === false)
                ? '请移除不可用的参考图。'
                : missingFields?.length
                  ? `请填写${missingFields.map((f) => f.label).join('、')}。`
                  : '';
  function invalidate() {
    key.current = '';
  }
  function change(p: Partial<OperationForm>) {
    invalidate();
    setForm((f) => ({ ...f, ...p }));
  }
  function url(q: string, replace = false) {
    window.history[replace ? 'replaceState' : 'pushState'](
      null,
      '',
      '/dashboard/operations' + (q ? '?' + q : ''),
    );
  }
  function start(s: OperationScene, c = catalogRef.current, topic = '') {
    if (!c) return;
    serial.current++;
    setScene(s);
    setWork(undefined);
    setSelected('');
    setError('');
    setNotice('');
    setReferences([]);
    setEditing(false);
    setLoading(false);
    setInstruction('');
    setPartial('');
    setThinking('');
    setThinkingOpen(true);
    setProgress(undefined);
    stickThinking.current = true;
    setMobileTab('settings');
    setMore(false);
    invalidate();
    const t = c.templates.find((t) => t.scene === s);
    setForm({
      ...empty,
      templateVersionId: t?.versionId ?? '',
      style: t?.defaultStyle ?? '',
      values: topic ? { topic } : {},
      materialIds: [],
      platform:
        s === 'video'
          ? '抖音'
          : s === 'private'
            ? '朋友圈'
            : s === 'xiaohongshu'
              ? '小红书'
              : '通用',
    });
  }
  async function loadHistory(p = tab === 'start' ? 1 : page) {
    const token = ++historySerial.current;
    const q = new URLSearchParams({
      page: String(p),
      ...(tab === 'history' && sceneFilter ? { scene: sceneFilter } : {}),
      ...(tab === 'history' && statusFilter ? { status: statusFilter } : {}),
    });
    const result = await api<OperationPage>('/operations/creations?' + q);
    if (alive.current && token === historySerial.current) {
      if (!result.items.length && p > 1) {
        setPage(p - 1);
        return;
      }
      setHistory(result);
    }
  }
  async function hydrate(r: OperationRevision, token: number) {
    const t = catalogRef.current?.templates.find((t) => t.id === r.template.id);
    setForm({
      ...r.form,
      templateVersionId: t?.versionId ?? r.form.templateVersionId,
      style: t?.styles.includes(r.form.style) ? r.form.style : (t?.defaultStyle ?? r.form.style),
    });
    setInstruction('');
    setPartial('');
    setThinking('');
    setThinkingOpen(true);
    setProgress(undefined);
    stickThinking.current = true;
    setEdited(undefined);
    setEditing(false);
    invalidate();
    const refs = await Promise.all(
      r.form.materialIds.map(async (id) => {
        try {
          const m = await api<MaterialView>('/materials/' + id);
          return { ...asReference(m), previewUrl: m.thumbnailUrl ?? '' };
        } catch {
          return {
            id,
            width: 0,
            height: 0,
            sizeBytes: '0',
            contentType: 'image/jpeg',
            available: false,
            expiresAt: null,
            cleanupError: null,
            previewUrl: '',
          };
        }
      }),
    );
    if (alive.current && serial.current === token) setReferences(refs);
  }
  async function open(id: string, choose?: string) {
    const token = ++serial.current;
    setLoading(true);
    setError('');
    try {
      const w = await api<OperationCreation>('/operations/creations/' + id);
      if (!alive.current || token !== serial.current) return;
      setWork(w);
      setScene(w.scene);
      setTitle(w.title);
      setMobileTab('result');
      const r = w.revisions.find((r) => r.id === choose) ?? w.revisions.at(-1);
      setSelected(r?.id ?? '');
      if (r) await hydrate(r, token);
    } catch (e) {
      if (alive.current && token === serial.current) setError(messageOf(e));
    } finally {
      if (alive.current && token === serial.current) setLoading(false);
    }
  }
  function openWork(id: string) {
    url('creation=' + encodeURIComponent(id));
    void open(id);
  }
  async function restore(c: OperationsCatalog) {
    const q = new URLSearchParams(window.location.search);
    if (q.get('creation')) return open(q.get('creation')!, q.get('revision') ?? undefined);
    if (q.get('material')) {
      start('free', c);
      const token = serial.current;
      try {
        const m = await api<MaterialView>('/materials/' + encodeURIComponent(q.get('material')!)),
          model = c.generation;
        if (!model || m.state !== 'READY') throw new Error('暂不支持图片分析，或素材不可用');
        if (token === serial.current && alive.current) {
          setReferences([{ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
          setForm((f) => ({ ...f, modelId: undefined, materialIds: [m.id] }));
        }
      } catch (e) {
        if (token === serial.current && alive.current) setError(messageOf(e));
      }
      return;
    }
    if (operationScenes.some((s) => s.id === q.get('scene')))
      start(q.get('scene') as OperationScene, c);
    else {
      serial.current++;
      setScene(undefined);
      setWork(undefined);
      setLoading(false);
      setTab(q.get('history') ? 'history' : 'start');
    }
  }
  useEffect(() => {
    alive.current = true;
    const token = ++bootstrap.current;
    void Promise.all([
      api<OperationsCatalog>('/operations/templates'),
      api<OperationsProfile>('/operations/profile'),
    ])
      .then(([c, p]) => {
        if (!alive.current || token !== bootstrap.current) return;
        catalogRef.current = c;
        setCatalog(c);
        setProfile(p);
        void restore(c);
      })
      .catch((e) => {
        if (alive.current && token === bootstrap.current) setError(messageOf(e));
      });
    const pop = () => {
      if (catalogRef.current) void restore(catalogRef.current);
    };
    window.addEventListener('popstate', pop);
    return () => {
      alive.current = false;
      bootstrap.current++;
      serial.current++;
      historySerial.current++;
      window.removeEventListener('popstate', pop);
    };
  }, []);
  useEffect(() => {
    if (catalog) setRail(buildMarketingNodes(catalog.nodes));
  }, [catalog]);
  useEffect(() => {
    void loadHistory().catch((e) => {
      if (alive.current) setError(messageOf(e));
    });
  }, [page, sceneFilter, statusFilter, tab]);
  useEffect(() => {
    if (!running || !work) return;
    const token = serial.current;
    const timer = setInterval(() => {
      void api<OperationCreation>('/operations/creations/' + work.id)
        .then((w) => {
          if (alive.current && token === serial.current) {
            setWork(w);
            if (
              w.revisions.every(
                (r) => !r.generation || !['PENDING', 'RUNNING'].includes(r.generation.status),
              )
            )
              void refresh();
          }
        })
        .catch((e) => {
          if (alive.current && token === serial.current) setError(messageOf(e));
        });
    }, 2500);
    return () => clearInterval(timer);
  }, [work?.id, running, revision?.id]);
  const generationCreatedAt = revision?.generation?.createdAt;
  useEffect(() => {
    if (!generationCreatedAt || !running) {
      setElapsed(0);
      return;
    }
    const from = Date.parse(generationCreatedAt);
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - from) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [generationCreatedAt, running]);
  useEffect(() => {
    const element = thinkingBodyRef.current;
    if (element && thinkingOpen && stickThinking.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [thinking, thinkingOpen]);
  async function action(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function follow(id: string) {
    setPartial('');
    setThinking('');
    setThinkingOpen(true);
    stickThinking.current = true;
    setProgress({ id, phase: 'waiting' });
    const token = serial.current;
    let collapsed = false;
    const collapseThinking = () => {
      if (!collapsed) {
        collapsed = true;
        setThinkingOpen(false);
      }
    };
    await streamGeneration(
      id,
      (text) => {
        if (alive.current && token === serial.current) {
          collapseThinking();
          setPartial((p) => p + text);
        }
      },
      (phase) => {
        if (alive.current && token === serial.current) {
          setProgress({ id, phase });
          if (phase === 'generating') collapseThinking();
        }
      },
      (text) => {
        if (alive.current && token === serial.current) setThinking((t) => t + text);
      },
    );
  }
  function submit(actionType: 'generate' | 'refine' | 'storyboard') {
    if (uploading || !template) return;
    void action(async () => {
      if (references.length > limit || references.some((r) => r.available === false))
        throw new Error('请移除不可用或超出本次参考图数量上限的参考图');
      key.current ||= crypto.randomUUID();
      const result = await api<{
        creationId: string;
        revisionId: string;
        generation: { id: string; status: string };
      }>(
        work ? '/operations/creations/' + work.id + '/revisions' : '/operations/creations',
        'POST',
        {
          form: {
            ...form,
            modelId: undefined,
            facts: profile.facts,
            templateVersionId: template.versionId,
            values: Object.fromEntries(
              template.fields
                .filter((f) => form.values[f.key] !== undefined)
                .map((f) => [f.key, form.values[f.key]]),
            ),
            materialIds: references.map((r) => r.id),
          },
          idempotencyKey: key.current,
          action: actionType,
          instruction,
          ...(work && revision ? { parentId: revision.id } : {}),
        },
      );
      url('creation=' + result.creationId, true);
      await open(result.creationId, result.revisionId);
      if (result.generation.status === 'PENDING') await follow(result.generation.id);
      if (!alive.current) return;
      await open(result.creationId, result.revisionId);
      await refresh();
      await loadHistory();
    });
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('已复制');
    } catch {
      setError('复制失败，请选中文字复制');
    }
  }
  function retryGeneration() {
    if (!work || !revision || revision.generation?.status !== 'FAILED') return;
    const source = revision;
    const creationId = work.id;
    void action(async () => {
      key.current ||= crypto.randomUUID();
      const r = await api<{
        creationId: string;
        revisionId: string;
        generation: { id: string; status: string };
      }>('/operations/creations/' + creationId + '/retry', 'POST', {
        revisionId: source.id,
        idempotencyKey: key.current,
      });
      await open(r.creationId, r.revisionId);
      if (r.generation.status === 'PENDING') await follow(r.generation.id);
      if (!alive.current) return;
      await open(r.creationId, r.revisionId);
      await refresh();
    });
  }
  function download(markdown: boolean) {
    if (!revision) return;
    const output = editing && edited ? edited : revision.output;
    const text = output ? operationText(output, markdown) : revision.rawText;
    const href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })),
      a = document.createElement('a');
    a.href = href;
    a.download =
      Array.from(work?.title ?? '运营文稿')
        .filter((c) => c.charCodeAt(0) >= 32)
        .join('')
        .replace(/[<>:"/\\|?*]/g, '_') + (markdown ? '.md' : '.txt');
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  function remove(id: string) {
    void action(async () => {
      await api('/operations/creations/' + id, 'DELETE');
      if (!alive.current) return;
      if (work?.id === id) {
        serial.current++;
        setWork(undefined);
        setScene(undefined);
        setTab('history');
        url('history=1');
      }
      await loadHistory();
      setNotice('创作记录已删除');
    });
  }
  const sceneInfo = scene ? operationScenes.find((s) => s.id === scene) : undefined;
  return (
    <section className="operations-page" data-stage={scene ? (work ? 'result' : 'create') : 'home'}>
      {!scene ? (
        <PageHeading title="运营策划" description="把酒店卖点，写成可执行的内容与方案。">
          <div className="operation-heading-controls">
            <button
              type="button"
              className="button outline operation-header-btn"
              disabled={busy}
              onClick={() => {
                setProfileFacts(profile.facts);
                setProfileOpen(true);
              }}
            >
              <Icon name="document" size={16} />
              常用资料
            </button>
            <div className="operation-segmented-switch" role="tablist" aria-label="运营策划">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'start'}
                className={tab === 'start' ? 'active' : ''}
                onClick={() => {
                  setTab('start');
                  url('');
                }}
              >
                开始创作
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'history'}
                className={tab === 'history' ? 'active' : ''}
                onClick={() => {
                  setTab('history');
                  url('history=1');
                }}
              >
                创作记录
              </button>
            </div>
          </div>
        </PageHeading>
      ) : (
        <header className="operation-studio-header">
          <div className="operation-studio-topbar">
            <div className="operation-studio-breadcrumbs">
              <button
                type="button"
                disabled={busy || uploading}
                className="text-link operation-back"
                onClick={() => {
                  serial.current++;
                  setScene(undefined);
                  setWork(undefined);
                  setLoading(false);
                  url('');
                }}
              >
                ← 返回运营策划
              </button>
              <span className="operation-crumb-sep" aria-hidden="true">
                /
              </span>
              <span className="operation-crumb-badge">{sceneInfo?.name}</span>
            </div>
            <div className="operation-studio-actions">
              {work && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    className="text-link"
                    onClick={() => setRename(true)}
                  >
                    重命名创作
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="text-link"
                    onClick={() => {
                      start(scene);
                      url('scene=' + scene);
                    }}
                  >
                    开始新创作
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="text-link operation-delete"
                    onClick={() => remove(work.id)}
                  >
                    删除记录
                  </button>
                </>
              )}
              <button
                type="button"
                className="button outline operation-header-btn"
                disabled={busy}
                onClick={() => {
                  setProfileFacts(profile.facts);
                  setProfileOpen(true);
                }}
              >
                <Icon name="document" size={15} />
                常用资料
              </button>
              <button
                type="button"
                className="button outline operation-header-btn"
                disabled={busy || uploading}
                onClick={() => {
                  serial.current++;
                  setScene(undefined);
                  setWork(undefined);
                  setLoading(false);
                  setTab('history');
                  url('history=1');
                }}
              >
                <Icon name="history" size={15} />
                创作记录
              </button>
            </div>
          </div>
          <div className="operation-studio-heading">
            <div>
              <h1>{work?.title ?? sceneInfo!.name}</h1>
              <p>
                {work
                  ? '查看内容，或基于所选版本继续调整。'
                  : '告诉我们你的需求，把真实卖点变成可以使用的内容。'}
              </p>
            </div>
          </div>
        </header>
      )}
      {error && <ErrorNotice message={error} />}
      {notice && (
        <p role="status" className="operation-notice">
          {notice}
        </p>
      )}
      {!catalog ? (
        <Skeleton label="正在加载运营场景" />
      ) : loading ? (
        <Skeleton label="正在加载创作" />
      ) : !scene ? (
        <>
          {tab === 'start' && (
            <>
              {!catalog.generation && (
                <p className="panel operation-unavailable">文本服务暂不可用，请稍后重试。</p>
              )}
              <div className="operation-home-grid">
                <section className="operation-scene-section" aria-label="创作场景">
                  <div className="operation-section-title">
                    <h2>今天想创作什么？</h2>
                    <span>选择场景，直接开始</span>
                  </div>
                  <div className="operation-scenes">
                    {operationScenes.map((s) => {
                      const t = catalog.templates.find((t) => t.scene === s.id);
                      return (
                        <article className="panel operation-scene" key={s.id}>
                          <div className="operation-scene-head">
                            <div className="operation-scene-symbol">
                              <Icon
                                size={20}
                                name={
                                  s.id === 'marketing'
                                    ? 'speaker'
                                    : s.id === 'video'
                                      ? 'grid'
                                      : s.id === 'live'
                                        ? 'chart'
                                        : s.id === 'private'
                                          ? 'users'
                                          : s.id === 'xiaohongshu'
                                            ? 'edit'
                                            : 'document'
                                }
                              />
                            </div>
                          </div>
                          <div className="operation-scene-body">
                            <h2>{t?.name ?? s.name}</h2>
                            <p>{t?.description ?? s.description}</p>
                            <div className="operation-scene-deliverables">
                              <small className="operation-scene-detail">{s.detail}</small>
                            </div>
                            <div className="operation-scene-footer">
                              <button
                                type="button"
                                className="operation-scene-cta"
                                disabled={!t || !catalog.generation}
                                onClick={() => {
                                  start(s.id);
                                  url('scene=' + s.id);
                                }}
                              >
                                开始创作 →
                              </button>
                              {!t && <small>此场景暂未开放</small>}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
                <section className="operation-nodes">
                  <div className="operation-section-title">
                    <h2>营销节点</h2>
                    <span className="operation-node-caption">近期日程</span>
                  </div>
                  <div className="operation-node-list">
                    {rail?.map((n) => (
                      <button
                        type="button"
                        disabled={!catalog.templates.some((t) => t.scene === 'marketing')}
                        className="operation-node"
                        data-kind={
                          n.when === '进行中' || n.when.startsWith('今天') ? 'live' : 'upcoming'
                        }
                        key={n.key}
                        onClick={() => {
                          start('marketing', catalog, n.name);
                          if (n.brief) {
                            change({ values: { topic: n.name, requirements: n.brief } });
                            setMore(true);
                          }
                          url('scene=marketing');
                        }}
                      >
                        <strong>{n.name}</strong>
                        <small>{n.when}</small>
                        {n.text && <span>{n.text}</span>}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="operation-node"
                      data-kind="custom"
                      disabled={!catalog.templates.some((t) => t.scene === 'marketing')}
                      onClick={() => {
                        start('marketing');
                        url('scene=marketing');
                      }}
                    >
                      <strong>自定义活动</strong>
                      <small>填写你的主题与活动时间</small>
                    </button>
                  </div>
                </section>
              </div>
            </>
          )}
          <section className="operation-history">
            <div className="operation-history-header">
              <h2>{tab === 'history' ? '创作记录' : '最近创作'}</h2>
              {tab === 'start' && history && history.total > 4 && (
                <button
                  type="button"
                  className="text-link operation-view-all"
                  onClick={() => {
                    setTab('history');
                    url('history=1');
                  }}
                >
                  查看全部 →
                </button>
              )}
            </div>
            {tab === 'history' && (
              <div className="panel operation-filters">
                <label>
                  创作场景
                  <select
                    value={sceneFilter}
                    onChange={(e) => {
                      setSceneFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">全部场景</option>
                    {operationScenes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  任务状态
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">全部状态</option>
                    {Object.entries(generationStatus).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="button outline"
                  disabled={busy}
                  onClick={() => void loadHistory().catch((e) => setError(messageOf(e)))}
                >
                  刷新记录
                </button>
              </div>
            )}
            {!history ? (
              <Skeleton label="正在加载记录" />
            ) : !history.items.length ? (
              <p className="panel muted">暂无创作记录，选择一个场景开始创作。</p>
            ) : (
              <div className="panel operation-history-list">
                {(tab === 'start' ? history.items.slice(0, 4) : history.items).map((w) => (
                  <article key={w.id}>
                    <button
                      type="button"
                      className="operation-history-open"
                      disabled={busy}
                      onClick={() => openWork(w.id)}
                    >
                      <div className="operation-history-main">
                        <strong>{w.title}</strong>
                        <span className="operation-history-meta">
                          <span className="operation-history-scene">
                            {operationScenes.find((s) => s.id === w.scene)?.name}
                          </span>
                          <span>{w.versionCount} 个版本</span>
                          <span>{date(w.updatedAt)}</span>
                          <span className={`operation-status-pill operation-status-${w.status}`}>
                            {generationStatus[w.status]}
                          </span>
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="operation-history-delete"
                      disabled={busy}
                      onClick={() => remove(w.id)}
                    >
                      删除记录
                    </button>
                  </article>
                ))}
              </div>
            )}
            {tab === 'history' && history && history.total > 0 && (
              <div className="operation-pagination">
                <button
                  type="button"
                  className="button outline"
                  disabled={page === 1 || busy}
                  onClick={() => setPage((p) => p - 1)}
                >
                  上一页
                </button>
                <span>第 {page} 页</span>
                <button
                  type="button"
                  className="button outline"
                  disabled={page * 12 >= history.total || busy}
                  onClick={() => setPage((p) => p + 1)}
                >
                  下一页
                </button>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <div
            className="operation-segmented-switch operation-mobile-tabs"
            data-has-work={!!work}
            role="tablist"
            aria-label="工作区视图"
          >
            {[
              ['settings', '创作设置'],
              ['result', work ? '内容结果' : '结构预览'],
            ].map(([key, label]) => (
              <button
                type="button"
                key={key}
                role="tab"
                aria-selected={mobileTab === key}
                className={mobileTab === key ? 'active' : ''}
                onClick={() => setMobileTab(key!)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault();
                    setMobileTab(key === 'settings' ? 'result' : 'settings');
                    const other =
                      event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                        `button[aria-selected="false"]`,
                      );
                    other?.focus();
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            className="operation-workspace"
            data-stage={work ? 'result' : 'create'}
            data-view={mobileTab}
          >
            <form
              className="panel operation-settings"
              aria-label="创作设置"
              onSubmit={(event) => {
                event.preventDefault();
                if (!work && !busy && !generationIssue) submit('generate');
              }}
            >
              <div className="operation-panel-heading">
                <div>
                  <span className="operation-eyebrow">{work ? '创作参数' : '填写需求'}</span>
                  <h2>{work ? '下一版创作设置' : '这次，想创作什么？'}</h2>
                </div>
              </div>
              <div className="operation-profile-box">
                <button
                  type="button"
                  className="operation-profile-summary"
                  disabled={busy || !!running}
                  onClick={() => {
                    setProfileFacts(profile.facts);
                    setProfileOpen(true);
                  }}
                >
                  <Icon name="document" size={20} />
                  <span>
                    <strong>{profile.facts ? '已使用常用资料' : '补充常用资料'}</strong>
                    <small>
                      {profile.facts ? profile.facts : '选填酒店介绍与卖点，以后创作可以直接复用。'}
                    </small>
                  </span>
                  <span className="operation-profile-action">
                    {profile.facts ? '查看' : '添加'}
                    <Icon name="external" size={14} />
                  </span>
                </button>
                <p className="operation-settings-note">
                  {profile.facts
                    ? '内容基于常用资料生成，资料没写的不编。'
                    : '常用资料选填，也可以直接填写本次需求。'}
                </p>
              </div>
              {!template ? (
                <p>此场景已停用，仍可查看和编辑历史内容。</p>
              ) : (
                <BriefForm
                  template={template}
                  form={form}
                  scene={scene}
                  disabled={busy || uploading || !!running}
                  more={more}
                  maxLength={limits?.textInputChars ?? undefined}
                  onChange={change}
                  onMore={setMore}
                />
              )}
              {(limit > 0 || references.length > 0) && (
                <ReferencePicker
                  compact
                  value={references}
                  maximum={limit}
                  disabled={busy || !!running}
                  onBusyChange={setUploading}
                  onChange={(r) => {
                    invalidate();
                    setReferences(r);
                  }}
                />
              )}
              {!work ? (
                <div className="operation-generate-bar">
                  <div>
                    <span>
                      <Icon name="bulb" size={15} />
                      按实际用量结算
                    </span>
                    {generationIssue && (
                      <small id="operation-generation-issue" role="status">
                        {generationIssue}
                      </small>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="button operation-generate"
                    disabled={busy || !!generationIssue}
                    aria-describedby={generationIssue ? 'operation-generation-issue' : undefined}
                  >
                    {busy ? '正在生成…' : '开始生成 →'}
                  </button>
                </div>
              ) : (
                <div className="operation-settings-footer">
                  <p>本次更改用于下一次 AI 调整，已有版本的资料保持原样。</p>
                  <button
                    type="button"
                    className="button outline"
                    onClick={() => setMobileTab('result')}
                  >
                    返回内容结果
                    <Icon name="arrow" size={16} />
                  </button>
                </div>
              )}
            </form>

            <section className="operation-result" aria-label="内容结果">
              {!revision ? (
                <OperationOutline template={template} topic={form.values.topic ?? ''} />
              ) : (
                <>
                  <div className="panel operation-result-header">
                    <div className="operation-result-heading">
                      <h2>内容结果</h2>
                      <span className={`operation-result-status operation-status-${displayStatus}`}>
                        {revision.source === 'EDIT' ? '手动编辑' : generationStatus[displayStatus!]}{' '}
                        · V{revision.sequence}
                      </span>
                    </div>
                    <div className="operation-result-toolbar">
                      <div className="operation-version-bar" role="group" aria-label="版本记录">
                        {work?.revisions.map((r) => (
                          <button
                            type="button"
                            key={r.id}
                            className={r.id === revision.id ? 'active' : ''}
                            aria-pressed={r.id === revision.id}
                            disabled={busy || editing}
                            onClick={() => {
                              setSelected(r.id);
                              void hydrate(r, serial.current);
                            }}
                          >
                            V{r.sequence} ·{' '}
                            {r.source === 'EDIT'
                              ? '手动编辑'
                              : r.action === 'storyboard'
                                ? '分镜'
                                : 'AI生成'}
                          </button>
                        ))}
                      </div>
                      {usable && (
                        <div className="operation-result-actions">
                          <button
                            type="button"
                            className="button outline"
                            disabled={busy}
                            onClick={() => {
                              if (editing) {
                                setEditing(false);
                                return;
                              }
                              if (revision.output) {
                                setEdited(structuredClone(revision.output));
                                setEditing(true);
                                invalidate();
                              } else {
                                setEdited({
                                  title: work!.title,
                                  sections: [{ heading: '正文', body: revision.rawText }],
                                  timeline: [],
                                  shots: [],
                                  imageSuggestions: [],
                                });
                                setEditing(true);
                                invalidate();
                              }
                            }}
                          >
                            {editing ? '取消编辑' : '手动编辑'}
                          </button>
                          <button
                            type="button"
                            className="button outline"
                            onClick={() =>
                              void copy(
                                editing && edited
                                  ? operationText(edited)
                                  : baseTextForView(revision),
                              )
                            }
                          >
                            复制全文
                          </button>
                          <details className="operation-export">
                            <summary className="button outline">
                              导出
                              <Icon name="down" size={14} />
                            </summary>
                            <div>
                              <button
                                type="button"
                                onClick={(event) => {
                                  download(false);
                                  event.currentTarget.closest('details')?.removeAttribute('open');
                                }}
                              >
                                下载 TXT
                              </button>
                              <button
                                type="button"
                                onClick={(event) => {
                                  download(true);
                                  event.currentTarget.closest('details')?.removeAttribute('open');
                                }}
                              >
                                下载 Markdown
                              </button>
                            </div>
                          </details>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="operation-result-layout" data-refine={!!usable && !editing}>
                    <div className="operation-document panel">
                      {editing && edited ? (
                        <>
                          <fieldset disabled={busy} className="operation-edit-fields">
                            <OperationContent
                              output={edited}
                              revisionId={revision.id}
                              editing
                              onChange={(o) => {
                                invalidate();
                                setEdited(o);
                              }}
                              onCopy={(text) => void copy(text)}
                            />
                          </fieldset>
                          <button
                            type="button"
                            className="button operation-save-edit"
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                key.current ||= crypto.randomUUID();
                                const w = await api<OperationCreation>(
                                  '/operations/creations/' + work!.id + '/edits',
                                  'POST',
                                  {
                                    parentId: revision.id,
                                    idempotencyKey: key.current,
                                    output: edited,
                                  },
                                );
                                await open(w.id, w.revisions.at(-1)?.id);
                                await loadHistory();
                                setNotice('编辑版本已保存');
                              })
                            }
                          >
                            保存编辑版本
                          </button>
                        </>
                      ) : revision.output ? (
                        <OperationContent
                          output={revision.output}
                          revisionId={revision.id}
                          editing={false}
                          onChange={() => {}}
                          onCopy={(text) => void copy(text)}
                        />
                      ) : running ? (
                        <div role="status" className="operation-stream">
                          <div className="operation-stream-banner">
                            <div className="operation-stream-status">
                              <span className="operation-spinner" aria-hidden="true" />
                              <div>
                                <p className="operation-stream-label">
                                  {activePhase
                                    ? generationPhaseLabel[activePhase]
                                    : '模型正在处理，思考可能需要较长时间…'}
                                </p>
                                <small className="operation-stream-hint">
                                  已用时 {formatElapsed(elapsed)} ·
                                  无需刷新页面，完成后将自动排版并按实际用量结算
                                </small>
                              </div>
                            </div>
                            {thinking && (
                              <span className="operation-stream-counter">
                                {activePhase === 'thinking' && !partial
                                  ? `已思考 ${thinking.length} 字`
                                  : `共思考 ${thinking.length} 字`}
                              </span>
                            )}
                          </div>

                          <ol className="operation-stream-steps" aria-label="生成进度">
                            <li data-state="done">
                              <span className="operation-step-badge" aria-hidden="true">
                                ✓
                              </span>
                              <span>读取需求与酒店资料</span>
                            </li>
                            <li
                              data-state={
                                activePhase === 'generating' || partial ? 'done' : 'active'
                              }
                            >
                              <span className="operation-step-badge" aria-hidden="true">
                                {activePhase === 'generating' || partial ? '✓' : '2'}
                              </span>
                              <span>核对事实边界与深度思考</span>
                            </li>
                            <li
                              data-state={
                                activePhase === 'generating' || partial ? 'active' : 'pending'
                              }
                            >
                              <span className="operation-step-badge" aria-hidden="true">
                                3
                              </span>
                              <span>撰写各章节成稿</span>
                            </li>
                          </ol>

                          {(activePhase === 'thinking' || thinking.length > 0) && (
                            <details
                              className="operation-thinking"
                              open={thinkingOpen}
                              onToggle={(event) => setThinkingOpen(event.currentTarget.open)}
                            >
                              <summary>
                                <span className="operation-thinking-title">
                                  <span
                                    className="operation-thinking-dot"
                                    data-active={activePhase === 'thinking' && !partial}
                                    aria-hidden="true"
                                  />
                                  深度思考过程
                                </span>
                                <span className="operation-thinking-meta">
                                  {activePhase === 'thinking' && !partial
                                    ? '实时推演中'
                                    : '已完成思考'}
                                  {thinking.length > 0 ? ` · ${thinking.length} 字` : ''}
                                  <Icon
                                    name="down"
                                    size={14}
                                    className="operation-thinking-chevron"
                                  />
                                </span>
                              </summary>
                              <div
                                className="operation-thinking-body"
                                ref={thinkingBodyRef}
                                onScroll={(event) => {
                                  const el = event.currentTarget;
                                  stickThinking.current =
                                    el.scrollHeight - el.scrollTop - el.clientHeight < 24;
                                }}
                              >
                                {thinking || '正在整理创作思路与事实边界…'}
                              </div>
                            </details>
                          )}

                          <div className="operation-stream-chapters" aria-label="章节进度">
                            {streamSections.map((section, idx) => {
                              const status = streamStates[idx] ?? 'pending';
                              return (
                                <div
                                  key={section + '-' + idx}
                                  className="operation-stream-chapter"
                                  data-state={status}
                                >
                                  <div className="operation-stream-chapter-head">
                                    <span className="operation-outline-index">
                                      {String(idx + 1).padStart(2, '0')}
                                    </span>
                                    <strong>{section}</strong>
                                    <small>
                                      {status === 'done'
                                        ? '✓ 已生成'
                                        : status === 'active'
                                          ? '正在生成…'
                                          : activePhase === 'thinking' && idx === 0
                                            ? '构思中…'
                                            : '等待生成'}
                                    </small>
                                  </div>
                                  {status !== 'done' && (
                                    <div className="operation-shimmer" aria-hidden="true">
                                      <span />
                                      <span />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          <pre>{previewText(partial)}</pre>
                        </div>
                      ) : revision.generation?.status === 'FAILED' ? (
                        <div role="status" className="operation-failed-state">
                          <p>{generationFailureMessage(revision.generation.errorCode)}</p>
                          <button
                            type="button"
                            disabled={busy || uploading}
                            onClick={retryGeneration}
                          >
                            重试生成
                          </button>
                        </div>
                      ) : revision.formatError ? (
                        <div>
                          <p role="status">内容已生成，排版未完成。可复制原文或手动编辑。</p>
                          <pre className="operation-raw">{revision.rawText}</pre>
                        </div>
                      ) : (
                        <p>
                          {revision.generation?.status === 'UNKNOWN'
                            ? '结果或用量需要核对，请联系管理员并提供请求编号。'
                            : '本次未生成可用内容，可修改需求后开始新创作。'}
                        </p>
                      )}
                      {revision.generation && (
                        <details className="operation-details">
                          <summary>请求与提交资料</summary>
                          <p>请求编号：{revision.generation.id}</p>
                          <p>
                            {running
                              ? '计费状态：生成完成后按实际用量结算'
                              : `已结算 ${revision.generation.charged} 积分`}
                          </p>
                          <p>酒店资料：{revision.form.facts || '未提供'}</p>
                          <p>需求：{revision.form.values.topic}</p>
                          {revision.generation.references.map((ref, i) => (
                            <p key={ref.id}>
                              参考图 {i + 1} · {ref.available ? '可用' : '素材已删除或不可用'}
                            </p>
                          ))}
                        </details>
                      )}
                      {revision.generation?.status === 'PENDING' && !busy && (
                        <button
                          className="button outline"
                          onClick={() =>
                            void action(async () => {
                              await follow(revision.generation!.id);
                              await open(work!.id, revision.id);
                              await refresh();
                            })
                          }
                        >
                          继续读取结果
                        </button>
                      )}
                    </div>
                    {usable && !editing && (
                      <section className="operation-refine panel" aria-label="继续调整">
                        <span className="operation-eyebrow">保留原版，继续打磨</span>
                        <h3>继续调整</h3>
                        <div className="operation-actions">
                          {['更简洁', '表达更自然'].map((s) => (
                            <button
                              type="button"
                              disabled={busy}
                              className="button outline"
                              key={s}
                              onClick={() => {
                                invalidate();
                                setInstruction(s);
                              }}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                        <label>
                          调整要求
                          <ContentTextarea
                            aria-label="调整要求"
                            rows={3}
                            maxLength={limits?.textInputChars ?? undefined}
                            disabled={busy}
                            value={instruction}
                            onChange={(e) => {
                              invalidate();
                              setInstruction(e.target.value);
                            }}
                            placeholder="例如：突出亲子客群，保留原价格与权益。"
                          />
                        </label>
                        <div className="operation-actions">
                          <button
                            type="button"
                            className="button"
                            disabled={busy || !instruction.trim() || !!generationIssue}
                            onClick={() => submit('refine')}
                          >
                            生成新版本 →
                          </button>
                          {scene === 'video' && !revision.output?.shots.length && (
                            <button
                              type="button"
                              className="button outline"
                              disabled={busy || !!generationIssue}
                              onClick={() => submit('storyboard')}
                            >
                              生成分镜
                            </button>
                          )}
                        </div>
                        {generationIssue && (
                          <p className="muted operation-refine-issue" role="status">
                            {generationIssue}
                          </p>
                        )}
                        <small className="muted">
                          基于 V{revision.sequence} 继续调整 · 按实际用量结算
                        </small>
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          onClick={() => setMobileTab('settings')}
                        >
                          调整创作设置
                          <Icon name="arrow" size={14} />
                        </button>
                      </section>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        </>
      )}
      {profileOpen && (
        <Modal title="常用资料" busy={busy} onClose={() => setProfileOpen(false)}>
          <h2>常用资料</h2>
          <p className="muted">保存一次，之后每次创作都直接使用。</p>
          <label>
            酒店资料
            <ContentTextarea
              aria-label="酒店资料"
              rows={8}
              maxLength={limits?.textInputChars ?? undefined}
              value={profileFacts}
              disabled={busy}
              onChange={(e) => setProfileFacts(e.target.value)}
            />
          </label>
          <button
            className="button full-width"
            disabled={busy}
            onClick={() =>
              void action(async () => {
                const p = await api<OperationsProfile>('/operations/profile', 'PATCH', {
                  facts: profileFacts,
                  revision: profile.revision,
                });
                invalidate();
                setProfile(p);
                setProfileOpen(false);
                setNotice('常用资料已保存');
              })
            }
          >
            保存资料
          </button>
        </Modal>
      )}
      {rename && work && (
        <Modal title="重命名创作" busy={busy} onClose={() => setRename(false)}>
          <h2>重命名创作</h2>
          <label>
            创作名称
            <input
              maxLength={120}
              value={title}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <button
            className="button full-width"
            disabled={busy || !title.trim()}
            onClick={() =>
              void action(async () => {
                await api('/operations/creations/' + work.id, 'PATCH', { title });
                setWork({ ...work, title });
                setRename(false);
                await loadHistory();
              })
            }
          >
            保存名称
          </button>
        </Modal>
      )}
    </section>
  );
}
function baseTextForView(r: OperationRevision) {
  return r.output ? operationText(r.output) : r.rawText;
}
