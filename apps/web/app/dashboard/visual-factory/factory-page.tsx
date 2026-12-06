'use client';
import { useGenerationLimits, ContentTextarea } from '../content-limits';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';
import { BATCH_RETOUCH_DISABLED } from '../../../../../packages/contracts/src/billing';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api, messageOf } from '../../../../../packages/client/src';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import { asReference } from '../../../../../packages/client/src/materials';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import {
  visualScenes,
  visualVideoScene,
  retiredVisualTemplateKeys,
  type VisualCatalog,
  type VisualCreationView,
  type VisualForm,
  type VisualRevisionView,
  type VisualScene,
  type VisualTemplateView,
  type VisualSavedCard,
} from '../../../../../packages/contracts/src/visual-factory';
import { imageSizeLabel } from '../../../../../packages/contracts/src/images';
import { ErrorNotice, Skeleton } from '../../ui';
import { useDashboard } from '../shell';
import ReferencePicker from '../reference-picker';
import VisualResult from './result';
import VisualHistory from './history';
import { VisualBatchResults, RecentBatches } from './batch-results';
import {
  creditsString,
  parseCredits,
  parseCreditTotal,
} from '../../../../../packages/contracts/src/credits';
import type { VisualBatchView } from '../../../../../packages/contracts/src/visual-factory';
import {
  BoardHeader,
  FactoryHeader,
  SceneBento,
  StudioHeader,
  VersionStrip,
  WallCard,
} from './parts';
import CreativeDisclaimer from './disclaimer';
import VideoWorkspace from './video/video-page';
import { openVisualFactoryBoard, visualFactoryPath } from './paths';

const blank: VisualForm = {
  templateVersionId: '',
  selectedOptionIds: [],
  description: '',
  headline: '',
  copy: '',
  size: 'auto',
  materialIds: [],
  instruction: '',
};
function imageCredits(c?: VisualCatalog) {
  return c?.generation?.rates.kind === 'image-generation' ? c.generation.rates.creditsPerImage : '';
}

function CompareImg({ sources, alt }: { sources: string[]; alt: string }) {
  const [index, setIndex] = useState(0);
  return (
    <img
      src={sources[index]}
      alt={alt}
      onError={() => setIndex((i) => Math.min(i + 1, sources.length - 1))}
    />
  );
}

function GuestBeforeAfterPreview({
  template,
  credits,
  comparePos,
  onCompareChange,
}: {
  template: VisualTemplateView;
  credits: string;
  comparePos: number;
  onCompareChange: (value: number) => void;
}) {
  const afterSources = [
    template.coverAfterUrl,
    `/visual-factory/${template.key}.webp`,
    `/visual-factory/${template.scene}.webp`,
  ].filter((v): v is string => !!v);
  const beforeSources = [
    template.coverBeforeUrl,
    `/visual-factory/${template.key}-before.webp`,
    `/visual-factory/${template.scene}.webp`,
  ].filter((v): v is string => !!v);

  return (
    <section className="panel vf-guest-compare" aria-label="效果前后对比预览">
      <div className="vf-guest-compare-head">
        <div>
          <h3>{template.name} · 效果预览</h3>
          <p className="muted">拖动下方滑块对比「修前原图」与「修后成图」参考效果。</p>
        </div>
        {credits !== '' && <span className="badge">{credits} 积分 / 张</span>}
      </div>
      <div className="vf-guest-compare-stage">
        <CompareImg
          key={afterSources[0]}
          sources={afterSources}
          alt={`${template.name} 修后效果`}
        />
        <div
          className="vf-guest-compare-before"
          style={{ clipPath: `inset(0 ${100 - comparePos}% 0 0)` }}
        >
          <CompareImg
            key={beforeSources[0]}
            sources={beforeSources}
            alt={`${template.name} 修前原图`}
          />
        </div>
        <div
          className="vf-guest-compare-divider"
          style={{ left: `${comparePos}%` }}
          aria-hidden="true"
        />
        <div className="vf-guest-compare-labels" aria-hidden="true">
          <span>修前</span>
          <span>修后</span>
        </div>
      </div>
      <label className="vf-guest-compare-slider">
        <span>左右滑动对比（{comparePos}%）</span>
        <input
          type="range"
          min={5}
          max={95}
          value={comparePos}
          aria-label="拖动对比修前与修后效果"
          onChange={(e) => onCompareChange(Number(e.target.value))}
        />
      </label>
    </section>
  );
}

export default function FactoryPage() {
  const query = useSearchParams();
  const board = visualScenes.find((item) => item.id === query.get('board'))?.id ?? '';
  const videoBoard = query.get('board') === visualVideoScene.id;
  const tab = query.get('history') ? 'history' : 'start';
  const isVideo = videoBoard && tab === 'start';
  const job = tab === 'history' ? query.get('job') : null;
  const videoJobId = job && /^[\da-f-]{36}$/i.test(job) ? job : undefined;
  const limits = useGenerationLimits();
  const [batchId, setBatchId] = useState('');
  const [savedCards, setSavedCards] = useState<VisualSavedCard[]>([]);
  const [cardName, setCardName] = useState('');
  const [personalCard, setPersonalCard] = useState<VisualSavedCard>();
  const [cardTouched, setCardTouched] = useState({ name: false, description: false });
  const [savingCard, setSavingCard] = useState(false);
  const [cardNotice, setCardNotice] = useState('');
  const { refresh, summary, isGuest, requireAuth } = useDashboard();
  const [comparePos, setComparePos] = useState(50);
  const [catalog, setCatalog] = useState<VisualCatalog>(),
    [scene, setScene] = useState<VisualScene>(),
    [category, setCategory] = useState('');
  const [work, setWork] = useState<VisualCreationView>(),
    [selected, setSelected] = useState(''),
    [form, setForm] = useState<VisualForm>(blank),
    [references, setReferences] = useState<SelectedReference[]>([]);
  const [tablewareReference, setTablewareReference] = useState<SelectedReference>();
  const [tablewareUploading, setTablewareUploading] = useState(false);
  const [refining, setRefining] = useState(false),
    [busy, setBusy] = useState(false),
    [mainUploading, setUploading] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const [more, setMore] = useState(false),
    [mobileTab, setMobileTab] = useState('settings'),
    [title, setTitle] = useState(''),
    [editing, setEditing] = useState(false),
    [reload, setReload] = useState(0),
    [settled, setSettled] = useState(0);
  const serial = useRef(0),
    bootstrap = useRef(0),
    alive = useRef(true),
    submitKey = useRef(''),
    submitLock = useRef(false),
    catalogRef = useRef<VisualCatalog>(undefined);
  const revision = work?.revisions.find((r) => r.id === selected) ?? work?.revisions.at(-1);
  const template =
    catalog?.templates.find((t) => t.versionId === form.templateVersionId) ??
    (revision?.template.versionId === form.templateVersionId ? revision.template : undefined);
  const model = catalog?.generation;
  const sceneCopy = visualScenes.find((s) => s.id === scene);
  const categoriesByBoard = new Map<VisualScene, Set<string>>();
  for (const { scene, category } of catalog?.templates ?? []) {
    const categories = categoriesByBoard.get(scene) ?? new Set<string>();
    categories.add(category);
    categoriesByBoard.set(scene, categories);
  }
  const boardCards =
      board && board !== 'free' ? (catalog?.templates ?? []).filter((t) => t.scene === board) : [],
    boardTabs = board && board !== 'free' ? Array.from(categoriesByBoard.get(board) ?? []) : [],
    shownCategory = boardTabs.includes(category) ? category : '',
    shownCards = shownCategory
      ? boardCards.filter((t) => t.category === shownCategory)
      : boardCards,
    freeCredits =
      catalog?.templates.find((t) => t.scene === 'free')?.creditsPerImage ?? imageCredits(catalog),
    cardCredits =
      template?.creditsPerImage ??
      (scene === 'free' || board === 'free' ? freeCredits : imageCredits(catalog));
  const supportsBatch = !!template?.allowBatch && !work && scene !== 'free';
  const batchLimit = summary?.subscription?.features?.batchRetouchLimit ?? REFERENCE_MAX_FILES;
  const canBatch = supportsBatch && batchLimit > 1;
  const submitAsBatch = canBatch && references.length >= 2;
  const tablewareMode = template?.key === 'food-plate' && template.referenceMode === 'tableware';
  const uploading = mainUploading || tablewareUploading;
  const limit =
    canBatch && (model?.maxReferenceImages ?? 0) > 0
      ? batchLimit
      : Math.min(
          scene !== 'free' && template?.minReferenceImages !== 2 ? 1 : REFERENCE_MAX_FILES,
          model?.maxReferenceImages ?? 0,
        );
  const active = revision && ['PENDING', 'RUNNING'].includes(revision.generation.status);
  const readonly = !!work && !refining;
  const newCard = scene === 'free' && !work && !personalCard;
  const validateCard = newCard && (cardTouched.name || cardTouched.description);
  const cardChanged =
    !!personalCard &&
    (form.description.trim() !== personalCard.form.description.trim() ||
      form.size !== personalCard.form.size);
  function update(p: Partial<VisualForm>) {
    submitKey.current = '';
    setCardNotice('');
    setForm((f) => ({ ...f, ...p }));
  }
  function url(query: string) {
    window.history.pushState(null, '', visualFactoryPath + (query ? '?' + query : ''));
  }
  function selectBoard(next: Parameters<typeof openVisualFactoryBoard>[0]) {
    openVisualFactoryBoard(next);
    setCategory('');
  }
  // 切「开始创作 / 最近创作」时留住板块，回到这一页还在刚才那面墙前面。
  function wallUrl(boardId: VisualScene | '', history: boolean) {
    url([boardId && 'board=' + boardId, history && 'history=1'].filter(Boolean).join('&'));
  }
  function baseForm(t: VisualTemplateView, _c: VisualCatalog): VisualForm {
    return {
      ...blank,
      materialIds: [],
      templateVersionId: t.versionId,
      ...(t.scene === 'free' ? { freePriceVersionId: t.freePriceVersionId ?? null } : {}),
    };
  }
  function start(
    s: VisualScene,
    c = catalogRef.current,
    keep?: Partial<VisualForm>,
    pick?: VisualTemplateView,
  ) {
    setBatchId('');
    setCardName('');
    setPersonalCard(undefined);
    setCardTouched({ name: false, description: false });
    setCardNotice('');
    if (!c) return;
    serial.current++;
    setError('');
    setLoading(false);
    setWork(undefined);
    setSelected('');
    setRefining(false);
    setReferences([]);
    setTablewareReference(undefined);
    setEditing(false);
    setScene(s);
    setComparePos(50);
    setMobileTab('settings');
    submitKey.current = '';
    const t = pick ?? c.templates.find((t) => t.scene === s);
    setForm(t ? { ...baseForm(t, c), ...keep } : blank);
  }
  async function savePersonalCard() {
    if (isGuest) {
      requireAuth({
        actionLabel: '保存自由创作个人卡片',
        returnTo: window.location.pathname + window.location.search,
      });
      return;
    }
    if (savingCard || !newCard) return;
    setCardTouched({ name: true, description: true });
    if (!cardName.trim() || !form.description.trim()) return;
    setSavingCard(true);
    setCardNotice('');
    setError('');
    try {
      setSavedCards(
        await api<VisualSavedCard[]>('/visual-factory/cards', 'POST', {
          name: cardName.trim(),
          form,
        }),
      );
      setCardName('');
      setCardTouched({ name: false, description: false });
      setCardNotice('已保存到自由创作的“我的卡片”，仅你可见');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSavingCard(false);
    }
  }
  async function updatePersonalCard() {
    if (savingCard || busy || uploading || !personalCard || !cardChanged) return;
    if (!form.description.trim()) {
      setError('请填写创作描述');
      return;
    }
    const version = serial.current;
    setSavingCard(true);
    setError('');
    setCardNotice('');
    try {
      const cards = await api<VisualSavedCard[]>(
        '/visual-factory/cards/' + personalCard.id,
        'PATCH',
        {
          revision: personalCard.revision,
          form,
        },
      );
      if (!alive.current) return;
      setSavedCards(cards);
      // 列表属于整个工作台；离开编辑页也要同步成功保存的数据和 revision。
      if (version !== serial.current) return;
      setPersonalCard(cards.find((c) => c.id === personalCard.id));
      setCardNotice('卡片已更新');
    } catch (e) {
      if (alive.current && version === serial.current) setError(messageOf(e));
    } finally {
      if (alive.current) setSavingCard(false);
    }
  }
  async function deletePersonalCard(id: string) {
    if (savingCard) return;
    setSavingCard(true);
    setError('');
    try {
      setSavedCards(await api<VisualSavedCard[]>('/visual-factory/cards/' + id, 'DELETE'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSavingCard(false);
    }
  }
  function reusePersonalCard(card: VisualSavedCard, updateUrl = true) {
    const c = catalogRef.current;
    if (!c || !card.available) return;
    const t = c.templates.find((t) => t.versionId === card.form.templateVersionId);
    if (!t) {
      setError('模板已变化，请刷新后重试');
      return;
    }
    start(
      'free',
      c,
      {
        ...card.form,
        modelId: undefined,
        materialIds: [],
        instruction: '',
      },
      t,
    );
    setPersonalCard(card);
    if (updateUrl) url('card=' + encodeURIComponent(card.id));
  }
  async function hydrate(r: VisualRevisionView, version: number) {
    setForm(r.form);
    setRefining(false);
    submitKey.current = '';
    function restoreReferences(refs: SelectedReference[]) {
      setReferences(refs.filter((ref) => ref.id !== r.form.tablewareMaterialId));
      setTablewareReference(refs.find((ref) => ref.id === r.form.tablewareMaterialId));
    }
    restoreReferences(r.generation.references.map((ref) => ({ ...ref, previewUrl: '' })));
    const refs = await Promise.all(
      r.generation.references.map(async (ref) => {
        if (!ref.available) return { ...ref, previewUrl: '' };
        try {
          const m = await api<MaterialView>('/materials/' + ref.id);
          return { ...asReference(m), previewUrl: m.thumbnailUrl ?? '' };
        } catch {
          return { ...ref, previewUrl: '' };
        }
      }),
    );
    if (alive.current && version === serial.current) restoreReferences(refs);
  }
  async function open(id: string, choose?: string) {
    const version = ++serial.current;
    setPersonalCard(undefined);
    setCardNotice('');
    setLoading(true);
    setError('');
    setEditing(false);
    try {
      const w = await api<VisualCreationView>('/visual-factory/creations/' + id);
      if (!alive.current || version !== serial.current) return;
      setWork(w);
      setTitle(w.title);
      setScene(w.scene);
      setMobileTab('result');
      const r = w.revisions.find((r) => r.id === choose) ?? w.revisions.at(-1);
      setSelected(r?.id ?? '');
      if (r) await hydrate(r, version);
    } catch (e) {
      if (version === serial.current) setError(messageOf(e));
    } finally {
      if (alive.current && version === serial.current) setLoading(false);
    }
  }
  function openWork(id: string) {
    url('creation=' + encodeURIComponent(id));
    void open(id);
  }
  const clearImageSelection = useCallback(() => {
    serial.current++;
    setScene(undefined);
    setPersonalCard(undefined);
    setWork(undefined);
    setLoading(false);
  }, []);

  async function restore(c: VisualCatalog) {
    const q = new URLSearchParams(window.location.search);
    if (q.get('board') === visualVideoScene.id && !q.get('history')) return;
    if (!isGuest && q.get('batch')) {
      setBatchId(q.get('batch')!);
      return;
    }
    setBatchId('');
    const pick = q.get('template')
      ? c.templates.find((t) => t.key === q.get('template'))
      : undefined;
    if (!isGuest && q.get('card')) {
      const token = ++serial.current;
      try {
        const cards = await api<VisualSavedCard[]>('/visual-factory/cards');
        if (!alive.current || serial.current !== token) return;
        setSavedCards(cards);
        const card = cards.find((row) => row.id === q.get('card'));
        if (!card || !card.available) throw new Error('卡片不存在或原模板已停用');
        reusePersonalCard(card, false);
      } catch (e) {
        if (serial.current === token) setError(messageOf(e));
      }
      return;
    }
    if (!isGuest && q.get('creation'))
      return open(q.get('creation')!, q.get('revision') ?? undefined);
    const multiMaterials = q.get('materials');
    const singleMaterial = q.get('material');
    if (!isGuest && (multiMaterials || singleMaterial)) {
      start('free', c);
      const version = serial.current;
      try {
        const model = c.generation;
        if (!model) throw new Error('图片服务暂不支持参考图');
        const limit = model.maxReferenceImages || REFERENCE_MAX_FILES;
        const ids = Array.from(
          new Set(
            (multiMaterials ? multiMaterials.split(',') : [singleMaterial!])
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ).slice(0, limit);
        if (!ids.length) throw new Error('素材不可用');
        if (!multiMaterials) {
          const m = await api<MaterialView>('/materials/' + encodeURIComponent(ids[0]!));
          if (m.state !== 'READY') throw new Error('素材不可用');
          if (version === serial.current) {
            setReferences([{ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
            setForm((f) => ({ ...f, modelId: undefined, materialIds: [m.id] }));
          }
        } else {
          const results = await Promise.allSettled(
            ids.map((id) => api<MaterialView>('/materials/' + encodeURIComponent(id))),
          );
          const ready = results
            .filter(
              (r): r is PromiseFulfilledResult<MaterialView> =>
                r.status === 'fulfilled' && r.value.state === 'READY',
            )
            .map((r) => r.value);
          if (!ready.length) throw new Error('所选素材均不可用');
          if (version === serial.current) {
            setReferences(
              ready.map((m) => ({ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' })),
            );
            setForm((f) => ({ ...f, modelId: undefined, materialIds: ready.map((m) => m.id) }));
          }
        }
      } catch (e) {
        if (version === serial.current) setError(messageOf(e));
      }
      return;
    }
    const s = q.get('scene');
    if (pick)
      start(
        pick.scene,
        c,
        q.get('trial') === '1' && pick.key === 'promo-room-offer'
          ? { description: '为酒店制作一张周末住宿优惠海报，突出舒适的客房环境与周末出游氛围。' }
          : undefined,
        pick,
      );
    else if (visualScenes.some((v) => v.id === s)) start(s as VisualScene, c);
    else clearImageSelection();
  }
  useEffect(() => {
    if (isVideo) {
      clearImageSelection();
      setBatchId('');
      setCategory('');
    }
  }, [isVideo, clearImageSelection]);
  useEffect(() => {
    if (isGuest) return;
    let current = true;
    void api<VisualSavedCard[]>('/visual-factory/cards')
      .then((rows) => {
        if (current) setSavedCards(rows);
      })
      .catch((e) => {
        if (current) setError(messageOf(e));
      });
    return () => {
      current = false;
    };
  }, [isGuest]);
  useEffect(() => {
    alive.current = true;
    const token = ++bootstrap.current;
    void api<VisualCatalog>(
      isGuest ? '/public/visual-factory/templates' : '/visual-factory/templates',
    )
      .then((c) => {
        if (alive.current && token === bootstrap.current) {
          const active = {
            ...c,
            templates: c.templates.filter((t) => !retiredVisualTemplateKeys.includes(t.key)),
          };
          setCatalog(active);
          catalogRef.current = active;
          void restore(active);
        }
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
      window.removeEventListener('popstate', pop);
    };
  }, [reload, isGuest]);
  useEffect(() => {
    if (!work?.revisions.some((r) => ['PENDING', 'RUNNING'].includes(r.generation.status))) return;
    const id = work.id,
      version = serial.current;
    const timer = setInterval(() => {
      void api<VisualCreationView>('/visual-factory/creations/' + id)
        .then((w) => {
          if (alive.current && version === serial.current) {
            setWork(w);
            if (!w.revisions.some((r) => ['PENDING', 'RUNNING'].includes(r.generation.status))) {
              void refresh();
              setSettled((v) => v + 1);
            }
          }
        })
        .catch((e) => {
          if (alive.current && version === serial.current) setError(messageOf(e));
        });
    }, 2500);
    return () => clearInterval(timer);
  }, [work?.id, work?.revisions.map((r) => r.generation.status).join(','), refresh]);
  function choose(r: VisualRevisionView) {
    const version = ++serial.current;
    setSelected(r.id);
    setError('');
    void hydrate(r, version);
    setMobileTab('result');
  }
  async function refine() {
    const base = revision?.generation.assets.find((a) => a.available !== false);
    if (!base || !revision) return;
    const t = catalog?.templates.find((t) => t.id === revision.template.id);
    if (!t) {
      setError('此模板已停用，请使用可用场景新建创作');
      return;
    }
    const version = ++serial.current;
    setError('');
    try {
      const m = await api<MaterialView>('/materials/' + base.id);
      if (version !== serial.current || !alive.current) return;
      if (m.state !== 'READY') throw new Error('基准素材已删除或不可用');
      setReferences([{ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
      setTablewareReference(undefined);
      setForm({
        ...revision.form,
        templateVersionId: t.versionId,
        ...(t.scene === 'free' ? { freePriceVersionId: t.freePriceVersionId ?? null } : {}),
        selectedOptionIds:
          revision.form.selectedOptionIds?.filter((id) => t.options?.some((o) => o.id === id)) ??
          [],
        instruction: '',
        materialIds: [base.id],
        tablewareMaterialId: undefined,
      });
      setRefining(true);
      setMobileTab('settings');
      submitKey.current = '';
    } catch (e) {
      if (version === serial.current) setError(messageOf(e));
    }
  }
  function openCard(t: VisualTemplateView, c: VisualCatalog) {
    url('template=' + t.key);
    start(t.scene, c, undefined, t);
  }
  async function submit() {
    if (isGuest) {
      requireAuth({
        actionLabel: template ? `使用「${template.name}」生成图片` : '提交图片生成任务',
        returnTo: window.location.pathname + window.location.search,
        preserveNote: '登录后将自动返回当前模板工作台继续上传参考图与生成。',
      });
      return;
    }
    if (submitLock.current || busy || uploading || !valid) return;
    submitLock.current = true;
    setBusy(true);
    setError('');
    const version = serial.current;
    submitKey.current ||= crypto.randomUUID();
    try {
      if (submitAsBatch) {
        const batch = await api<VisualBatchView>('/visual-factory/batches', 'POST', {
          form: { ...form, materialIds: references.map((r) => r.id) },
          idempotencyKey: submitKey.current,
        });
        if (alive.current && version === serial.current) {
          setBatchId(batch.id);
          url('batch=' + batch.id);
          submitKey.current = '';
          void refresh();
        }
        return;
      }
      const r = await api<{ creationId: string; revisionId: string }>(
        work ? '/visual-factory/creations/' + work.id + '/revisions' : '/visual-factory/creations',
        'POST',
        {
          form: { ...form, materialIds: references.map((r) => r.id) },
          ...(work && revision ? { parentId: revision.id } : {}),
          idempotencyKey: submitKey.current,
        },
      );
      if (alive.current && version === serial.current) {
        url('creation=' + r.creationId);
        await open(r.creationId, r.revisionId);
        submitKey.current = '';
        void refresh();
      }
    } catch (e) {
      if (alive.current && version === serial.current)
        setError(messageOf(e) + ' 可在创作记录中查询原请求；重试沿用本次提交标识。');
    } finally {
      submitLock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function retryGeneration() {
    if (
      !work ||
      !revision ||
      revision.generation.status !== 'FAILED' ||
      submitLock.current ||
      busy ||
      uploading
    )
      return;
    submitLock.current = true;
    setBusy(true);
    setError('');
    submitKey.current ||= crypto.randomUUID();
    const version = serial.current;
    try {
      const r = await api<{ creationId: string; revisionId: string }>(
        '/visual-factory/creations/' + work.id + '/retry',
        'POST',
        {
          revisionId: revision.id,
          idempotencyKey: submitKey.current,
        },
      );
      if (alive.current && version === serial.current) {
        submitKey.current = '';
        await open(r.creationId, r.revisionId);
        void refresh();
      }
    } catch (e) {
      if (alive.current && version === serial.current) setError(messageOf(e));
    } finally {
      submitLock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function rename() {
    if (!work || submitLock.current) return;
    setBusy(true);
    setError('');
    try {
      await api('/visual-factory/creations/' + work.id, 'PATCH', { title });
      setWork({ ...work, title });
      setEditing(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!work || submitLock.current) return;
    submitLock.current = true;
    setBusy(true);
    setError('');
    try {
      await api('/visual-factory/creations/' + work.id, 'DELETE');
      if (alive.current) {
        wallUrl(board, true);
        await restore(catalog!);
      }
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    } finally {
      submitLock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const valid =
    !!model &&
    !!template &&
    references.length <= limit &&
    references.every((r) => r.available) &&
    (!tablewareReference ||
      (tablewareMode &&
        tablewareReference.available &&
        model.maxReferenceImages >= 2 &&
        !references.some((r) => r.id === tablewareReference.id))) &&
    references.length >=
      (refining ? 1 : (template.minReferenceImages ?? (template.requiresReference ? 1 : 0))) &&
    (refining
      ? !!form.instruction.trim()
      : scene === 'free' || scene === 'promo'
        ? !!form.description.trim()
        : true);
  if (isVideo) {
    if (!isGuest) return <VideoWorkspace query={query} />;
    return (
      <section className="vf-page">
        <FactoryHeader history={false} onStart={() => url('')} onHistory={() => url('history=1')} />
        <button
          type="button"
          className="button"
          onClick={() => requireAuth({ actionLabel: '使用视频生成' })}
        >
          登录后使用视频生成
        </button>
      </section>
    );
  }
  if (batchId)
    return (
      <VisualBatchResults
        id={batchId}
        onBack={() => {
          setBatchId('');
          setScene(undefined);
          url('history=1');
          setReload((v) => v + 1);
        }}
      />
    );
  return (
    <section className="vf-page">
      {!scene ? (
        <>
          <FactoryHeader
            history={tab === 'history'}
            onStart={() => (videoBoard ? url('board=video') : wallUrl(board, false))}
            onHistory={() => wallUrl(board, true)}
          />
          {tab === 'start' && !board && (
            <div className="vf-home-hero">
              <div className="vf-home-bar">
                <h2 className="vf-start-title">今天，想创作什么？</h2>
              </div>
              <SceneBento
                catalog={catalog}
                categoriesByBoard={categoriesByBoard}
                onSelect={selectBoard}
              />
            </div>
          )}
          {tab === 'start' && board && (
            <>
              <BoardHeader
                board={board}
                catalog={catalog}
                boardTabs={boardTabs}
                shownCategory={shownCategory}
                onBack={() => selectBoard('')}
                onSelectBoard={selectBoard}
                onSelectCategory={setCategory}
              />
              {!!catalog && board !== 'free' && !boardCards.length && (
                <p className="vf-field-note">管理员尚未发布这个板块的卡片，请稍后再来。</p>
              )}
              {board === 'free' && (
                <section className="vf-saved-cards" aria-label="我的卡片">
                  <p className="muted">
                    这里的卡片仅自己可见，保存常用描述和设置，下次直接复用。
                    {freeCredits !== '' && <> 自由创作统一 {freeCredits} 积分 / 张。</>}
                  </p>
                  <div className="vf-scene-grid vf-action-grid">
                    <button
                      type="button"
                      className="vf-scene-card vf-new-card"
                      disabled={!catalog?.templates.some((t) => t.scene === 'free')}
                      onClick={() => {
                        const t =
                          catalog!.templates.find((t) => t.key === 'free-general') ??
                          catalog!.templates.find((t) => t.scene === 'free');
                        if (t) openCard(t, catalog!);
                      }}
                    >
                      <img alt="" loading="lazy" src="/visual-factory/free.webp" />
                      <span className="vf-scene-body">
                        <strong>新建自定义卡片</strong>
                        <span className="muted">填写自己的创作描述和设置，保存后反复使用。</span>
                        <span className="vf-card-action">
                          新建卡片 <span aria-hidden>＋</span>
                        </span>
                      </span>
                    </button>
                    {savedCards.map((card) => (
                      <article className="vf-scene-card vf-personal-card" key={card.id}>
                        <span className="vf-personal-icon" aria-hidden>
                          ✦
                        </span>
                        <div className="vf-scene-body">
                          <h3>{card.name}</h3>
                          <p className="muted">{card.form.description}</p>
                          <div className="vf-saved-actions">
                            <button
                              type="button"
                              className="outline"
                              disabled={savingCard || !card.available}
                              onClick={() => reusePersonalCard(card)}
                            >
                              {card.available ? '使用卡片' : '暂不可用'}
                            </button>
                            <button
                              type="button"
                              className="text-link"
                              disabled={savingCard}
                              onClick={() => void deletePersonalCard(card.id)}
                            >
                              删除卡片
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}
              {board !== 'free' && (
                <div className="vf-scene-grid vf-action-grid">
                  {shownCards.map((t) => (
                    <WallCard
                      card={t}
                      batchAvailable={batchLimit > 1}
                      credits={t.creditsPerImage ?? imageCredits(catalog)}
                      key={t.id}
                      onOpen={() => openCard(t, catalog!)}
                    />
                  ))}
                </div>
              )}
            </>
          )}
          {catalog && !videoJobId && (
            <RecentBatches
              key={'batches-' + settled}
              compact={tab === 'start'}
              onOpen={(id) => {
                setBatchId(id);
                url('batch=' + id);
              }}
            />
          )}
          {(catalog || tab === 'history') && (
            // reload 会重跑整个 bootstrap 冲掉表单，所以列表用独立计数，两者只增
            <VisualHistory
              key={tab}
              compact={tab === 'start'}
              onOpen={openWork}
              initialScene={videoBoard ? visualVideoScene.id : ''}
              videoJobId={videoJobId}
              onOpenVideo={(id) => url('history=1&job=' + encodeURIComponent(id))}
              onBackFromVideo={() => url(videoBoard ? 'board=video&history=1' : 'history=1')}
              onViewAll={tab === 'start' ? () => wallUrl(board, true) : undefined}
              refresh={reload + settled}
            />
          )}
        </>
      ) : (
        <>
          <StudioHeader
            scene={scene}
            work={work}
            personalCard={personalCard}
            template={template}
            title={title}
            editing={editing}
            busy={busy}
            uploading={uploading}
            onBack={() => {
              url('board=' + scene);
              void restore(catalog!);
            }}
            onOpenHistory={() => {
              wallUrl(scene, true);
              void restore(catalog!);
            }}
            onStartEdit={() => setEditing(true)}
            onCancelEdit={() => setEditing(false)}
            onTitleChange={setTitle}
            onSaveTitle={() => void rename()}
            onRemove={() => void remove()}
          />
          <div className="vf-mobile-tabs tabs">
            <button
              type="button"
              className={mobileTab === 'settings' ? 'active' : ''}
              onClick={() => setMobileTab('settings')}
            >
              创作设置
            </button>
            <button
              type="button"
              className={mobileTab === 'result' ? 'active' : ''}
              onClick={() => setMobileTab('result')}
            >
              结果与版本
            </button>
          </div>
          {loading ? (
            <Skeleton label="正在恢复创作" />
          ) : (
            <div className={'vf-workspace vf-show-' + mobileTab}>
              <section className="panel vf-settings">
                <div className="vf-settings-head">
                  <h2>{refining ? '继续调整' : '创作设置'}</h2>
                  {readonly && <span className="vf-readonly-pill">版本快照</span>}
                </div>
                {!readonly && template?.disclaimer && (
                  <CreativeDisclaimer key={template.id} text={template.disclaimer} />
                )}
                {readonly && <p className="muted vf-readonly-note">以下为本版提交时的设置。</p>}
                {newCard && (
                  <div className="vf-save-card">
                    <label>
                      卡片名称
                      <input
                        maxLength={80}
                        disabled={savingCard}
                        value={cardName}
                        onChange={(e) => setCardName(e.target.value)}
                        onBlur={() => setCardTouched((v) => ({ ...v, name: true }))}
                        aria-invalid={validateCard && !cardName.trim()}
                        aria-describedby={
                          validateCard && !cardName.trim() ? 'card-name-error' : undefined
                        }
                        placeholder="例如：酒店周末宣传图"
                      />
                    </label>
                    <p id="card-name-error" className="vf-card-error">
                      {validateCard && !cardName.trim() ? '请填写卡片名称' : '\u00a0'}
                    </p>
                    <button
                      type="button"
                      className="outline"
                      disabled={
                        busy ||
                        uploading ||
                        savingCard ||
                        (!isGuest &&
                          (!cardName.trim() || !form.description.trim() || !form.templateVersionId))
                      }
                      onClick={() => void savePersonalCard()}
                    >
                      保存为我的卡片
                    </button>
                    <p className="vf-field-note">
                      仅自己可见，保存描述、风格和比例；参考照片每次重新选择。
                    </p>
                  </div>
                )}
                {personalCard && !work && cardChanged && (
                  <div className="vf-update-card-bar">
                    <span>卡片设置已变更</span>
                    <button
                      type="button"
                      className="outline"
                      disabled={savingCard || busy || uploading || !form.description.trim()}
                      onClick={() => void updatePersonalCard()}
                    >
                      {savingCard ? '正在更新…' : '更新卡片'}
                    </button>
                  </div>
                )}
                {cardNotice && (
                  <p className="vf-card-notice" role="status">
                    {cardNotice}
                  </p>
                )}
                <fieldset disabled={busy || uploading || savingCard || readonly}>
                  {refining && (
                    <p className="vf-base-note">
                      当前基准：
                      {revision?.sequence === 1 ? '初版' : '第 ' + revision?.sequence + ' 版'}
                    </p>
                  )}
                  {model && (limit > 0 || references.length > 0) && (
                    <div className="vf-reference-field">
                      <ReferencePicker
                        compact
                        label={tablewareMode ? '菜品原图' : undefined}
                        value={references}
                        maximum={limit}
                        disabled={busy || readonly}
                        onBusyChange={setUploading}
                        onChange={(refs) => {
                          if (refs.some((r) => r.id === tablewareReference?.id)) {
                            setError('菜品原图与餐具参考图不能使用同一张图片');
                            return;
                          }
                          setReferences(refs);
                          update({ materialIds: refs.map((r) => r.id) });
                        }}
                      />
                      {template?.requiresReference && (
                        <p className="vf-field-note">
                          {refining
                            ? '以当前成图为基准，按本轮要求继续调整。'
                            : canBatch
                              ? '选两张及以上原图可批量修图，每张独立生成，按成功张数结算。'
                              : template.minReferenceImages === 2
                                ? '至少上传两张图片，所有参考图共同参与合成。'
                                : scene === 'food'
                                  ? '按卡片任务处理餐品或环境，未要求更改的内容保持原样。'
                                  : '首张图作为场景依据，保留空间与设施。'}
                        </p>
                      )}
                      {supportsBatch && batchLimit < REFERENCE_MAX_FILES && (
                        <p className="vf-field-note">
                          {batchLimit === 0
                            ? `${BATCH_RETOUCH_DISABLED}，可逐张生成。`
                            : `当前套餐每批最多处理 ${batchLimit} 张原图。`}
                        </p>
                      )}
                    </div>
                  )}
                  {model && tablewareMode && (
                    <div className="vf-reference-field">
                      <ReferencePicker
                        compact
                        label="目标盘子／餐具参考图（选传）"
                        value={tablewareReference ? [tablewareReference] : []}
                        maximum={1}
                        disabled={busy || readonly || model.maxReferenceImages < 2}
                        onBusyChange={setTablewareUploading}
                        onChange={(refs) => {
                          if (refs.some((r) => references.some((dish) => dish.id === r.id))) {
                            setError('餐具参考图不能与菜品原图相同');
                            return;
                          }
                          setTablewareReference(refs[0]);
                          update({ tablewareMaterialId: refs[0]?.id });
                        }}
                      />
                      <p className="vf-field-note">
                        {model.maxReferenceImages < 2
                          ? '当前图片服务暂不支持餐具参考图。'
                          : submitAsBatch
                            ? '所有菜品共用这张餐具参考图；不上传则由 AI 搭配，参考图不另收费。'
                            : '只参考盘子或餐具，不使用图中的食物；不上传则由 AI 搭配。'}
                      </p>
                      {tablewareReference && !tablewareReference.available && (
                        <p className="field-error">餐具参考图已不可用，请移除后重新选择。</p>
                      )}
                    </div>
                  )}
                  {refining || (readonly && !!form.instruction) ? (
                    <label>
                      {refining ? '调整要求' : '本次调整要求'}
                      <ContentTextarea
                        rows={4}
                        maxLength={limits?.imageInstructionChars ?? undefined}
                        aria-label={refining ? '调整要求' : '本次调整要求'}
                        value={form.instruction}
                        placeholder={sceneCopy?.refineExample}
                        onChange={(e) => update({ instruction: e.target.value })}
                      />
                    </label>
                  ) : scene === 'free' || scene === 'promo' ? (
                    <label>
                      {scene === 'promo' ? '宣传主题' : '创作描述'}
                      <ContentTextarea
                        rows={4}
                        maxLength={limits?.imageDescriptionChars ?? undefined}
                        aria-label={scene === 'promo' ? '宣传主题' : '创作描述'}
                        value={form.description}
                        placeholder={sceneCopy?.example}
                        onChange={(e) => update({ description: e.target.value })}
                        onBlur={() => setCardTouched((v) => ({ ...v, description: true }))}
                        aria-invalid={validateCard && !form.description.trim()}
                        aria-describedby={
                          validateCard && !form.description.trim()
                            ? 'card-description-error'
                            : undefined
                        }
                      />
                    </label>
                  ) : null}
                  {newCard && (
                    <p id="card-description-error" className="vf-card-error">
                      {validateCard && !form.description.trim() ? '请填写创作描述' : '\u00a0'}
                    </p>
                  )}
                  {readonly && !!form.instruction && (scene === 'free' || scene === 'promo') && (
                    <label>
                      基础创作描述
                      <ContentTextarea
                        aria-label="基础创作描述"
                        rows={3}
                        value={form.description}
                        readOnly
                      />
                    </label>
                  )}
                  {scene === 'promo' && !refining && (
                    <div className="vf-copy-fields">
                      <label>
                        指定标题（可选）
                        <input
                          maxLength={limits?.imageDescriptionChars ?? undefined}
                          value={form.headline}
                          onChange={(e) => update({ headline: e.target.value })}
                        />
                      </label>
                      <label>
                        指定正文（可选）
                        <ContentTextarea
                          rows={2}
                          maxLength={limits?.imageDescriptionChars ?? undefined}
                          value={form.copy}
                          onChange={(e) => update({ copy: e.target.value })}
                        />
                      </label>
                    </div>
                  )}
                  {!!template?.options?.length && (
                    <div className="vf-option-grid" role="group" aria-label="可选要求">
                      {template.options.map((option) => {
                        const checked = form.selectedOptionIds?.includes(option.id) ?? false;
                        return (
                          <div className="vf-option" key={option.id}>
                            <span id={'option-' + option.id}>{option.label}</span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              aria-labelledby={'option-' + option.id}
                              onClick={() =>
                                update({
                                  selectedOptionIds: checked
                                    ? (form.selectedOptionIds ?? []).filter(
                                        (id) => id !== option.id,
                                      )
                                    : [...(form.selectedOptionIds ?? []), option.id],
                                })
                              }
                            >
                              <span className="vf-option-state" aria-hidden="true">
                                {checked ? '是' : '否'}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="vf-size-field">
                    <div className="vf-size-header">
                      <span>图片比例</span>
                      <small className="muted">
                        1K · {submitAsBatch ? '每张原图生成 1 张' : '每次生成 1 张'}
                      </small>
                    </div>
                    <div className="vf-size-options">
                      {['auto', ...(model?.imageSizes ?? []).filter((s) => s !== 'auto')]
                        .filter((_, i) => more || i < 4)
                        .map((size) => (
                          <button
                            type="button"
                            className="outline"
                            aria-pressed={form.size === size}
                            key={size}
                            onClick={() => update({ size })}
                          >
                            {imageSizeLabel(size)}
                          </button>
                        ))}
                      {(model?.imageSizes.length ?? 0) > 3 && (
                        <button
                          type="button"
                          className="text-link vf-size-more"
                          onClick={() => setMore((v) => !v)}
                        >
                          {more ? '收起' : '更多'}
                        </button>
                      )}
                    </div>
                  </div>
                </fieldset>
                <div className="vf-action-bar">
                  {!model && <p className="vf-warning">图片生成服务暂不可用，请稍后重试。</p>}
                  {references.length > limit && (
                    <p className="vf-warning">本次最多添加 {limit} 张参考图，请调整选图。</p>
                  )}
                  {references.some((r) => !r.available) && (
                    <p className="vf-warning">有参考素材已删除，请重新选择。</p>
                  )}
                  {!readonly && cardCredits !== '' && (
                    <p className="muted">
                      图片生成 {cardCredits} 积分 / 张，完成后结算。
                      {submitAsBatch && (
                        <>
                          {' '}
                          共 {references.length} 张，预计{' '}
                          {creditsString(parseCredits(cardCredits) * BigInt(references.length))}{' '}
                          积分；失败不收费。
                        </>
                      )}
                    </p>
                  )}
                  {readonly && revision && (
                    <p className="muted">本次已结算 {revision.generation.charged} 积分</p>
                  )}
                  {!readonly && (
                    <button
                      type="button"
                      className="vf-submit"
                      disabled={isGuest ? !template : busy || uploading || savingCard || !valid}
                      onClick={() => void submit()}
                    >
                      {isGuest
                        ? '生成图片'
                        : busy
                          ? '正在提交…'
                          : refining
                            ? '生成新版本'
                            : submitAsBatch
                              ? '批量修图（' + references.length + '张）'
                              : '生成图片'}{' '}
                      <span aria-hidden>→</span>
                    </button>
                  )}
                  {!isGuest && !summary?.subscription && (
                    <p className="muted vf-sub-hint">
                      {summary?.registrationTrial ? (
                        <>
                          新用户体验已结束。
                          <Link href="/dashboard/billing?plans=1">查看正式套餐</Link>
                        </>
                      ) : (
                        <>
                          请先在<Link href="/dashboard/billing">订阅与积分</Link>开通订阅套餐。
                        </>
                      )}
                    </p>
                  )}
                  {!isGuest &&
                    summary?.subscription?.source === 'REGISTRATION_TRIAL' &&
                    parseCreditTotal(summary.available) === 0n &&
                    cardCredits !== '' &&
                    parseCredits(cardCredits) > 0n && (
                      <p className="muted vf-sub-hint">
                        {parseCreditTotal(summary.held) > 0n ? (
                          <>
                            积分正在使用中。<Link href="/dashboard/billing">查看积分</Link>
                          </>
                        ) : (
                          <>
                            当前可用积分为零。
                            <Link href="/dashboard/billing">查看积分和正式套餐</Link>
                          </>
                        )}
                      </p>
                    )}
                </div>
              </section>
              <div className="vf-results-column">
                {isGuest && !work && template ? (
                  <GuestBeforeAfterPreview
                    template={template}
                    credits={cardCredits}
                    comparePos={comparePos}
                    onCompareChange={setComparePos}
                  />
                ) : (
                  <VisualResult
                    revision={revision}
                    onRefine={() => void refine()}
                    onRetry={() => void retryGeneration()}
                    disabled={busy || uploading || !!active}
                  />
                )}
                {work && (
                  <VersionStrip
                    work={work}
                    selectedId={revision?.id}
                    disabled={busy || uploading}
                    onSelect={choose}
                  />
                )}
              </div>
            </div>
          )}
        </>
      )}
      {error && <ErrorNotice message={error} retry={() => setReload((v) => v + 1)} />}
      {!catalog && !error && <Skeleton label="正在加载创作场景" />}
    </section>
  );
}
