'use client';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, messageOf } from '../../../../../packages/client/src';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import { asReference } from '../../../../../packages/client/src/materials';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import {
  visualScenes,
  visualFreeTemplate,
  retiredVisualTemplateKeys,
  type VisualCatalog,
  type VisualCreationView,
  type VisualForm,
  type VisualRevisionView,
  type VisualScene,
  type VisualTemplateView,
  type VisualSavedCard,
} from '../../../../../packages/contracts/src/visual-factory';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import { generationStatus } from '../../../../../packages/contracts/src/generation';
import { imageSizeLabel } from '../../../../../packages/contracts/src/images';
import { BrandMark, ErrorNotice, PageHeading, Skeleton, date } from '../../ui';
import { useDashboard } from '../shell';
import ReferencePicker from '../reference-picker';
import VisualResult from './result';
import VisualHistory from './history';
import type { OperationBrief } from '../../../../../packages/contracts/src/operations';

const blank: VisualForm = {
  templateVersionId: '',
  modelId: '',
  style: '',
  description: '',
  headline: '',
  copy: '',
  size: 'auto',
  materialIds: [],
  instruction: '',
};
/** 卡片价格取可用图片模型里最低的那一档，所以写「起」；显示原字符串，不做小数换算。 */
function cheapestImageCredits(c?: VisualCatalog) {
  const priced = (c?.models ?? [])
    .flatMap((m) => (m.rates.kind === 'image-generation' ? [m.rates.creditsPerImage] : []))
    .sort((a, b) =>
      parseCredits(a) < parseCredits(b) ? -1 : parseCredits(a) > parseCredits(b) ? 1 : 0,
    );
  return priced[0] ?? '';
}
/** 每一侧独立回退：后台图 → 内置动作图 → 场景图。 */
function CoverFrame({ sources, before = false }: { sources: string[]; before?: boolean }) {
  const [index, setIndex] = useState(0);
  return (
    <img
      alt=""
      className={'vf-card-frame' + (before ? ' vf-card-before' : '')}
      loading="lazy"
      src={sources[index]}
      onError={() => setIndex((i) => Math.min(i + 1, sources.length - 1))}
    />
  );
}
function CardMedia({ card }: { card: VisualTemplateView }) {
  const sources = (slot: 'before' | 'after') =>
    [
      slot === 'before' ? card.coverBeforeUrl : card.coverAfterUrl,
      '/visual-factory/' + card.key + (slot === 'before' ? '-before' : '') + '.webp',
      '/visual-factory/' + card.scene + '.webp',
    ].filter((v): v is string => !!v);
  return (
    <span className="vf-card-media">
      <CoverFrame key={card.key + (card.coverAfterUrl ?? '')} sources={sources('after')} />
      <CoverFrame
        key={card.key + (card.coverBeforeUrl ?? '') + '-before'}
        sources={sources('before')}
        before
      />
      <span aria-hidden="true" className="vf-card-label vf-card-label-after">
        修后
      </span>
      <span aria-hidden="true" className="vf-card-label vf-card-label-before">
        修前
      </span>
    </span>
  );
}
function WallCard({
  card,
  credits,
  onOpen,
}: {
  card: VisualTemplateView;
  credits: string;
  onOpen(): void;
}) {
  return (
    <button className="vf-scene-card" onClick={onOpen}>
      <CardMedia card={card} />
      <span className="vf-scene-body">
        <strong>{card.name}</strong>
        <span className="muted">{card.description}</span>
        {!!credits && <span className="vf-card-price">{credits} 积分 起</span>}
      </span>
    </button>
  );
}
export default function FactoryPage() {
  const [operationSource, setOperationSource] = useState('');
  const [savedCards, setSavedCards] = useState<VisualSavedCard[]>([]);
  const [cardName, setCardName] = useState('');
  const [personalCard, setPersonalCard] = useState<VisualSavedCard>();
  const [cardTouched, setCardTouched] = useState({ name: false, description: false });
  const [savingCard, setSavingCard] = useState(false);
  const [cardNotice, setCardNotice] = useState('');
  const { refresh, summary } = useDashboard();
  const [catalog, setCatalog] = useState<VisualCatalog>(),
    [scene, setScene] = useState<VisualScene>(),
    // 第 1 层是四个板块卡，第 2 层是 board 选中的那个板块的卡片墙，scene 一旦有值就是第 3 层表单。
    [board, setBoard] = useState<VisualScene | ''>(''),
    [tab, setTab] = useState('start'),
    [category, setCategory] = useState('');
  const [work, setWork] = useState<VisualCreationView>(),
    [selected, setSelected] = useState(''),
    [form, setForm] = useState<VisualForm>(blank),
    [references, setReferences] = useState<SelectedReference[]>([]);
  const [refining, setRefining] = useState(false),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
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
  const model = catalog?.models.find((m) => m.id === form.modelId);
  const sceneCopy = visualScenes.find((s) => s.id === scene);
  const boardCards =
      board && board !== 'free' ? (catalog?.templates ?? []).filter((t) => t.scene === board) : [],
    // 标签行由卡片自带的板块生成，顺序跟着卡片的显示顺序；只有一个板块时不画标签行。
    boardTabs = Array.from(new Set(boardCards.map((t) => t.category))),
    shownCategory = boardTabs.includes(category) ? category : '',
    shownCards = shownCategory
      ? boardCards.filter((t) => t.category === shownCategory)
      : boardCards,
    cardCredits = cheapestImageCredits(catalog);
  const limit = Math.min(REFERENCE_MAX_FILES, model?.maxReferenceImages ?? 0),
    active = revision && ['PENDING', 'RUNNING'].includes(revision.generation.status);
  const readonly = !!work && !refining;
  const newCard = scene === 'free' && !work && !personalCard;
  const validateCard = newCard && (cardTouched.name || cardTouched.description);
  const cardChanged =
    !!personalCard &&
    (form.description.trim() !== personalCard.form.description.trim() ||
      form.style !== personalCard.form.style ||
      form.size !== personalCard.form.size ||
      form.modelId !== personalCard.form.modelId);
  function update(p: Partial<VisualForm>) {
    submitKey.current = '';
    setCardNotice('');
    setForm((f) => ({ ...f, ...p }));
  }
  function url(query: string) {
    window.history.pushState(null, '', '/dashboard/visual-factory' + (query ? '?' + query : ''));
  }
  // 切「开始创作 / 最近创作」时留住板块，回到这一页还在刚才那面墙前面。
  function wallUrl(boardId: VisualScene | '', history: boolean) {
    url([boardId && 'board=' + boardId, history && 'history=1'].filter(Boolean).join('&'));
  }
  function baseForm(t: VisualTemplateView, c: VisualCatalog): VisualForm {
    const minimum = t.minReferenceImages ?? (t.requiresReference ? 1 : 0);
    const compatible = c.models.filter((m) => m.maxReferenceImages >= minimum);
    const modelId = t.defaultModelId
      ? (compatible.find((m) => m.id === t.defaultModelId)?.id ?? '')
      : (compatible[0]?.id ?? '');
    return {
      ...blank,
      materialIds: [],
      templateVersionId: t.versionId,
      style: t.defaultStyle,
      modelId,
    };
  }
  function start(
    s: VisualScene,
    c = catalogRef.current,
    keep?: Partial<VisualForm>,
    pick?: VisualTemplateView,
  ) {
    setOperationSource('');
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
    setEditing(false);
    setScene(s);
    setMobileTab('settings');
    submitKey.current = '';
    const t = pick ?? c.templates.find((t) => t.scene === s);
    setForm(
      t ? { ...baseForm(t, c), description: s === 'free' ? '' : t.description, ...keep } : blank,
    );
  }
  async function savePersonalCard() {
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
        modelId: c.models.some((m) => m.id === card.form.modelId) ? card.form.modelId : '',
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
    setReferences(r.generation.references.map((ref) => ({ ...ref, previewUrl: '' })));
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
    if (alive.current && version === serial.current) setReferences(refs);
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
  async function restore(c: VisualCatalog) {
    const q = new URLSearchParams(window.location.search);
    const pick = q.get('template')
      ? c.templates.find((t) => t.key === q.get('template'))
      : undefined;
    if (q.get('card')) {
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
    if (q.get('creation')) return open(q.get('creation')!, q.get('revision') ?? undefined);
    if (q.get('operation')) {
      const target = pick?.scene === 'promo' ? pick : visualFreeTemplate(c.templates);
      start(target?.scene ?? 'free', c, undefined, target);
      const version = serial.current;
      if (!target) {
        setForm(blank);
        setError('配图模板不可用，请刷新后重试');
        return;
      }
      try {
        const source = await api<OperationBrief>(
          '/operations/revisions/' +
            encodeURIComponent(q.get('operation')!) +
            '/brief?idea=' +
            encodeURIComponent(q.get('idea') ?? '0'),
        );
        const minimum = target.minReferenceImages ?? (target.requiresReference ? 1 : 0);
        const model = c.models.find(
          (m) =>
            (!target.defaultModelId || m.id === target.defaultModelId) &&
            m.maxReferenceImages >= Math.max(minimum, source.materialIds.length),
        );
        if (!model) throw new Error('当前没有兼容这些参考图的图片模型，请先配置模型');
        const refs = await Promise.all(
          source.materialIds.map((id) => api<MaterialView>('/materials/' + id)),
        );
        if (version === serial.current && alive.current) {
          setOperationSource(source.revisionId);
          setReferences(refs.map((m) => ({ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' })));
          setForm((f) => ({
            ...f,
            modelId: model.id,
            description: source.description,
            headline: source.title.slice(0, 100),
            materialIds: source.materialIds,
          }));
        }
      } catch (e) {
        if (version === serial.current && alive.current) setError(messageOf(e));
      }
      return;
    }
    if (q.get('material')) {
      start('free', c);
      const version = serial.current;
      try {
        const m = await api<MaterialView>('/materials/' + encodeURIComponent(q.get('material')!));
        if (m.state !== 'READY') throw new Error('素材不可用');
        const model = c.models.find((m) => m.maxReferenceImages > 0);
        if (!model) throw new Error('当前没有支持图片输入的模型');
        if (version === serial.current) {
          setReferences([{ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
          setForm((f) => ({ ...f, modelId: model.id, materialIds: [m.id] }));
        }
      } catch (e) {
        if (version === serial.current) setError(messageOf(e));
      }
      return;
    }
    const s = q.get('scene'),
      b = q.get('board');
    if (pick) start(pick.scene, c, undefined, pick);
    else if (visualScenes.some((v) => v.id === s)) start(s as VisualScene, c);
    else {
      serial.current++;
      setScene(undefined);
      setPersonalCard(undefined);
      setWork(undefined);
      setLoading(false);
      setTab(q.get('history') ? 'history' : 'start');
      setBoard(visualScenes.some((v) => v.id === b) ? (b as VisualScene) : '');
    }
  }
  useEffect(() => {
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
  }, []);
  useEffect(() => {
    alive.current = true;
    const token = ++bootstrap.current;
    void api<VisualCatalog>('/visual-factory/templates')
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
  }, [reload]);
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
      setForm({
        ...revision.form,
        templateVersionId: t.versionId,
        style: t.styles.includes(revision.form.style) ? revision.form.style : t.defaultStyle,
        instruction: '',
        materialIds: [base.id],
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
    if (submitLock.current || busy || uploading || !template) return;
    submitLock.current = true;
    setBusy(true);
    setError('');
    const version = serial.current;
    submitKey.current ||= crypto.randomUUID();
    try {
      const r = await api<{ creationId: string; revisionId: string }>(
        work ? '/visual-factory/creations/' + work.id + '/revisions' : '/visual-factory/creations',
        'POST',
        {
          form: { ...form, materialIds: references.map((r) => r.id) },
          ...(work && revision ? { parentId: revision.id } : {}),
          idempotencyKey: submitKey.current,
          ...(!work && operationSource ? { sourceOperationRevisionId: operationSource } : {}),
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
    references.length >=
      (refining ? 1 : (template.minReferenceImages ?? (template.requiresReference ? 1 : 0))) &&
    (refining
      ? !!form.instruction.trim()
      : !!form.description.trim() || !!template.requiresReference);
  return (
    <section className="vf-page">
      {!scene ? (
        <>
          <PageHeading
            title="视图工厂"
            description="从酒店实景到营销物料，开始一次创作。"
            children={
              <button
                className="outline"
                onClick={() => {
                  wallUrl(board, true);
                  setTab('history');
                }}
              >
                创作记录
              </button>
            }
          />
          <div className="tabs">
            <button
              className={tab === 'start' ? 'active' : ''}
              onClick={() => {
                wallUrl(board, false);
                setTab('start');
              }}
            >
              开始创作
            </button>
            <button
              className={tab === 'history' ? 'active' : ''}
              onClick={() => {
                wallUrl(board, true);
                setTab('history');
              }}
            >
              最近创作
            </button>
          </div>
          {tab === 'start' && !board && (
            <>
              <h2 className="vf-start-title">今天，想创作什么？</h2>
              <div className="vf-scene-grid">
                {visualScenes.map((s) => (
                  <button
                    className="vf-scene-card"
                    key={s.id}
                    disabled={!catalog || !catalog.templates.some((t) => t.scene === s.id)}
                    onClick={() => {
                      url('board=' + s.id);
                      setCategory('');
                      setBoard(s.id);
                    }}
                  >
                    <img src={'/visual-factory/' + s.id + '.webp'} alt="" loading="lazy" />
                    <span className="vf-scene-body">
                      <strong>{s.name}</strong>
                      <span className="muted">{s.description}</span>
                      <span className="vf-scene-tags">
                        {s.tags.map((t) => (
                          <span key={t}>{t}</span>
                        ))}
                      </span>
                      <span className="vf-card-action">
                        {catalog && !catalog.templates.some((t) => t.scene === s.id)
                          ? '暂无可用模板'
                          : '开始创作'}{' '}
                        <span aria-hidden>→</span>
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
          {tab === 'start' && board && (
            <>
              <button
                className="outline vf-board-back"
                onClick={() => {
                  url('');
                  setBoard('');
                }}
              >
                ← 返回全部板块
              </button>
              <h2 className="vf-start-title">{visualScenes.find((s) => s.id === board)!.name}</h2>
              {boardTabs.length > 1 && (
                <div className="tabs vf-category-tabs">
                  {['', ...boardTabs].map((c) => (
                    <button
                      className={c === shownCategory ? 'active' : ''}
                      key={c || 'all'}
                      onClick={() => setCategory(c)}
                    >
                      {c || '全部'}
                    </button>
                  ))}
                </div>
              )}
              {!!catalog && board !== 'free' && !boardCards.length && (
                <p className="vf-field-note">管理员尚未发布这个板块的卡片，请稍后再来。</p>
              )}
              {board === 'free' && (
                <section className="vf-saved-cards" aria-label="我的卡片">
                  <p className="muted">这里的卡片仅自己可见，保存常用描述和设置，下次直接复用。</p>
                  <div className="vf-scene-grid vf-action-grid">
                    <button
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
                              className="outline"
                              disabled={savingCard || !card.available}
                              onClick={() => reusePersonalCard(card)}
                            >
                              {card.available ? '使用卡片' : '暂不可用'}
                            </button>
                            <button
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
                      credits={cardCredits}
                      key={t.id}
                      onOpen={() => openCard(t, catalog!)}
                    />
                  ))}
                </div>
              )}
            </>
          )}
          {catalog && (
            // reload 会重跑整个 bootstrap 冲掉表单，所以列表用独立计数，两者只增
            <VisualHistory
              key={tab}
              compact={tab === 'start'}
              onOpen={openWork}
              refresh={reload + settled}
            />
          )}
        </>
      ) : (
        <>
          <button
            className="text-link vf-back"
            disabled={busy || uploading}
            onClick={() => {
              url('board=' + scene);
              void restore(catalog!);
            }}
          >
            ← 返回视图工厂
          </button>
          <PageHeading
            title={
              work?.title ?? personalCard?.name ?? visualScenes.find((s) => s.id === scene)!.name
            }
            description={
              work ? visualScenes.find((s) => s.id === scene)!.name : '提供素材与要求，开始创作。'
            }
            children={
              <button
                className="outline"
                disabled={busy || uploading}
                onClick={() => {
                  wallUrl(scene, true);
                  void restore(catalog!);
                }}
              >
                创作记录
              </button>
            }
          />
          {work && (
            <div className="vf-title-actions">
              {editing ? (
                <>
                  <label>
                    创作名称
                    <input
                      value={title}
                      maxLength={120}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <button
                    className="outline"
                    disabled={busy || !title.trim()}
                    onClick={() => void rename()}
                  >
                    保存名称
                  </button>
                  <button className="text-link" onClick={() => setEditing(false)}>
                    取消
                  </button>
                </>
              ) : (
                <button className="text-link" disabled={busy} onClick={() => setEditing(true)}>
                  重命名创作
                </button>
              )}
              <button
                className="text-link vf-delete"
                disabled={busy || uploading}
                onClick={() => void remove()}
              >
                删除记录
              </button>
            </div>
          )}
          <div className="vf-mobile-tabs tabs">
            <button
              className={mobileTab === 'settings' ? 'active' : ''}
              onClick={() => setMobileTab('settings')}
            >
              创作设置
            </button>
            <button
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
                <h2>{refining ? '继续调整' : '创作设置'}</h2>
                {readonly && <p className="muted">以下为本版提交时的设置。</p>}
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
                      className="outline"
                      disabled={
                        busy ||
                        uploading ||
                        savingCard ||
                        !cardName.trim() ||
                        !form.description.trim() ||
                        !form.templateVersionId
                      }
                      onClick={() => void savePersonalCard()}
                    >
                      保存为我的卡片
                    </button>
                    <p className="vf-field-note">
                      仅自己可见，保存描述、风格、比例和模型；参考照片每次重新选择。
                    </p>
                  </div>
                )}
                {personalCard && !work && cardChanged && (
                  <button
                    className="outline"
                    disabled={savingCard || busy || uploading || !form.description.trim()}
                    onClick={() => void updatePersonalCard()}
                  >
                    {savingCard ? '正在更新…' : '更新卡片'}
                  </button>
                )}
                {cardNotice && <p role="status">{cardNotice}</p>}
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
                        value={references}
                        maximum={limit}
                        disabled={busy || readonly}
                        onBusyChange={setUploading}
                        onChange={(refs) => {
                          setReferences(refs);
                          update({ materialIds: refs.map((r) => r.id) });
                        }}
                      />
                      {template?.requiresReference && (
                        <p className="vf-field-note">
                          {refining
                            ? '以当前成图为基准，按本轮要求继续调整。'
                            : template.minReferenceImages === 2
                              ? '至少上传两张图片，所有参考图共同参与合成。'
                              : scene === 'food'
                                ? '按卡片任务处理餐品或环境，未要求更改的内容保持原样。'
                                : '首张图作为场景依据，保留空间与设施。'}
                        </p>
                      )}
                    </div>
                  )}
                  {refining || (readonly && !!form.instruction) ? (
                    <label>
                      {refining ? '调整要求' : '本次调整要求'}
                      <textarea
                        rows={4}
                        maxLength={1200}
                        aria-label={refining ? '调整要求' : '本次调整要求'}
                        value={form.instruction}
                        placeholder={sceneCopy?.refineExample}
                        onChange={(e) => update({ instruction: e.target.value })}
                      />
                    </label>
                  ) : (
                    <label>
                      {scene === 'promo' ? '宣传主题' : scene === 'free' ? '创作描述' : '补充要求'}
                      {(scene === 'room' || scene === 'food') && <small>（可选）</small>}
                      <textarea
                        rows={4}
                        maxLength={2500}
                        aria-label={
                          scene === 'promo'
                            ? '宣传主题'
                            : scene === 'free'
                              ? '创作描述'
                              : '补充要求'
                        }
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
                  )}
                  {newCard && (
                    <p id="card-description-error" className="vf-card-error">
                      {validateCard && !form.description.trim() ? '请填写创作描述' : '\u00a0'}
                    </p>
                  )}
                  {readonly && !!form.instruction && (
                    <label>
                      基础创作描述
                      <textarea
                        aria-label="基础创作描述"
                        rows={3}
                        value={form.description}
                        readOnly
                      />
                    </label>
                  )}
                  {(scene === 'promo' || !!operationSource || !!work?.sourceOperationRevisionId) &&
                    !refining && (
                      <>
                        <label>
                          指定标题（可选）
                          <input
                            maxLength={100}
                            value={form.headline}
                            onChange={(e) => update({ headline: e.target.value })}
                          />
                        </label>
                        <label>
                          指定正文（可选）
                          <textarea
                            rows={2}
                            maxLength={800}
                            value={form.copy}
                            onChange={(e) => update({ copy: e.target.value })}
                          />
                        </label>
                      </>
                    )}
                  <label>
                    画面风格
                    <select value={form.style} onChange={(e) => update({ style: e.target.value })}>
                      {template?.styles.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <div className="vf-size-field">
                    <span>图片比例</span>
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
                          className="text-link"
                          onClick={() => setMore((v) => !v)}
                        >
                          {more ? '收起' : '更多'}
                        </button>
                      )}
                    </div>
                    <small className="muted">1K · 每次生成 1 张</small>
                  </div>
                  <label>
                    生成模型
                    <select
                      value={form.modelId}
                      onChange={(e) => update({ modelId: e.target.value })}
                    >
                      <option value="">请选择可用模型</option>
                      {catalog?.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </fieldset>
                {!model && <p className="vf-warning">暂无所选可用模型，请选择或联系管理员配置。</p>}
                {references.length > limit && (
                  <p className="vf-warning">
                    此模型最多支持 {limit} 张参考图，请调整选图或更换模型。
                  </p>
                )}
                {references.some((r) => !r.available) && (
                  <p className="vf-warning">有参考素材已删除，请重新选择。</p>
                )}
                {!readonly && (
                  <button
                    className="vf-submit"
                    disabled={busy || uploading || savingCard || !valid}
                    onClick={() => void submit()}
                  >
                    {busy ? '正在提交…' : refining ? '生成新版本' : '生成图片'}{' '}
                    <span aria-hidden>→</span>
                  </button>
                )}
                {!summary?.subscription && (
                  <p className="muted">
                    请先在<Link href="/dashboard/billing">订阅与积分</Link>开通订阅套餐。
                  </p>
                )}
              </section>
              <div className="vf-results-column">
                <VisualResult
                  revision={revision}
                  onRefine={() => void refine()}
                  onRetry={() => void retryGeneration()}
                  disabled={busy || uploading || !!active}
                />
                {work && (
                  <section className="panel vf-versions">
                    <h2>版本记录</h2>
                    <div className="vf-version-list">
                      {work.revisions.map((r) => (
                        <button
                          key={r.id}
                          className={'vf-version ' + (revision?.id === r.id ? 'selected' : '')}
                          disabled={busy || uploading}
                          onClick={() => choose(r)}
                        >
                          {r.thumbnailUrl ? (
                            <img
                              src={r.thumbnailUrl}
                              alt=""
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="vf-version-placeholder" aria-hidden="true">
                              <BrandMark size={30} />
                            </span>
                          )}
                          <span>
                            <strong>
                              {r.sequence === 1 ? '初版' : '第 ' + r.sequence + ' 版'}
                            </strong>
                            <small>
                              {r.parentId
                                ? '基于第 ' +
                                  work.revisions.find((p) => p.id === r.parentId)?.sequence +
                                  ' 版'
                                : '首次生成'}{' '}
                              · {generationStatus[r.generation.status]}
                            </small>
                            <small>{date(r.generation.createdAt)}</small>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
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
