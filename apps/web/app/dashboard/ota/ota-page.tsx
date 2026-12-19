'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import Link from 'next/link';
import { streamGeneration } from '../../../../../packages/client/src/generation';
import { asReference } from '../../../../../packages/client/src/materials';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import type { GenerationPhase } from '../../../../../packages/contracts/src/generation';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import {
  applyListingOptimization,
  listingMaterialIds,
  listingOptimizationForm,
  otaScenes,
  type ListingForm,
  type ListingOptimizationField,
  type OtaCatalog,
  type OtaCreation,
  type OtaForm,
  type OtaOutput,
  type OtaPage as HistoryPage,
  type OtaScene,
} from '../../../../../packages/contracts/src/ota';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';
import Modal from '../../modal';
import { ErrorNotice, Icon, PageHeading, Skeleton } from '../../ui';
import { rememberGuestDraft, takeGuestDraft } from '../../guest-intent';
import { useGenerationLimits } from '../content-limits';
import ReferencePicker from '../reference-picker';
import { useDashboard } from '../shell';
import { blankForm, sanitizeListingForm, type OtaTab } from './helpers';
import OtaHistoryPanel from './history-panel';
import ListingStudio from './listing-studio';
import ReviewIncidentStudio from './review-incident-studio';
import TaskContextBar from './task-context-bar';
import OtaWorkbenchHome from './workbench-home';

export default function OtaWorkspace() {
  const limits = useGenerationLimits();
  const { refresh, summary, isGuest, requireAuth, showSubscriptionRequired } = useDashboard();
  const [catalog, setCatalog] = useState<OtaCatalog>();
  const [tab, setTab] = useState<OtaTab>('home');
  const [form, setForm] = useState<OtaForm>();
  const [work, setWork] = useState<OtaCreation>();
  const [selected, setSelected] = useState('');
  const [references, setReferences] = useState<Record<string, SelectedReference>>({});
  const [records, setRecords] = useState<HistoryPage>();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [billingError, setBillingError] = useState('');
  const [notice, setNotice] = useState('');
  const [partial, setPartial] = useState('');
  const [progress, setProgress] = useState<{ id: string; phase: GenerationPhase }>();
  const [instruction, setInstruction] = useState('');
  const [editing, setEditing] = useState<OtaOutput>();
  const [mobile, setMobile] = useState<'input' | 'output'>('input');
  const [format, setFormat] = useState<'jpg' | 'png'>('jpg');
  const [copiedKey, setCopiedKey] = useState('');
  const [appliedAdvice, setAppliedAdvice] = useState<{
    revisionId: string;
    listing: ListingForm;
    original?: ListingForm;
    field?: ListingOptimizationField | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    title: string;
    scene: OtaScene;
  } | null>(null);

  const alive = useRef(true);
  const serial = useRef(0);
  const historySerial = useRef(0);
  const lock = useRef(false);
  const pending = useRef<{ signature: string; key: string } | undefined>(undefined);

  const revision = work?.revisions.find((r) => r.id === selected) ?? work?.revisions.at(-1);
  const scene = otaScenes.find((s) => s.id === tab);
  const model = catalog?.generation;
  const limit = Math.min(REFERENCE_MAX_FILES, model?.maxReferenceImages ?? 0);
  const running = !!(
    revision?.generation && ['PENDING', 'RUNNING'].includes(revision.generation.status)
  );
  const activeRender = !!revision?.renders.some((r) => ['PENDING', 'RUNNING'].includes(r.status));

  const loadHistory = useCallback(
    async (targetPage = page, targetFilter = filter, targetSearch = searchQuery) => {
      if (isGuest) return;
      const token = ++historySerial.current;
      const q = new URLSearchParams({
        page: String(targetPage),
        ...(targetFilter ? { scene: targetFilter } : {}),
        ...(targetSearch ? { search: targetSearch } : {}),
      });
      const r = await api<HistoryPage>('/ota/creations?' + q);
      if (alive.current && token === historySerial.current) setRecords(r);
    },
    [isGuest, page, filter, searchQuery],
  );

  async function action(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setBillingError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      if (alive.current && !showSubscriptionRequired(e)) {
        const message = messageOf(e);
        setError(message);
        if (e instanceof ApiError && e.status === 402) setBillingError(message);
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function hydrate(f: OtaForm) {
    const ids = [
      ...new Set([...f.materialIds, ...(f.listing ? listingMaterialIds(f.listing) : [])]),
    ];
    if (!ids.length) return;
    const rows = await Promise.all(
      ids.map(async (id) => {
        try {
          const m = await api<MaterialView>('/materials/' + id);
          return [id, { ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }] as const;
        } catch {
          return [
            id,
            {
              id,
              contentType: 'image/jpeg',
              width: 0,
              height: 0,
              sizeBytes: '0',
              expiresAt: null,
              available: false,
              cleanupError: null,
              previewUrl: '',
            },
          ] as const;
        }
      }),
    );
    if (alive.current) setReferences((old) => ({ ...old, ...Object.fromEntries(rows) }));
  }

  function selectVersion(creationId: string, revisionId: string) {
    setSelected(revisionId);
    window.history.replaceState(
      null,
      '',
      '?creation=' + encodeURIComponent(creationId) + (revisionId ? '&version=' + revisionId : ''),
    );
  }

  async function open(id: string, versionId?: string, replaceForm = true) {
    const token = ++serial.current;
    const w = await api<OtaCreation>('/ota/creations/' + id);
    if (!alive.current || token !== serial.current) return;
    const r = w.revisions.find((item) => item.id === versionId) ?? w.revisions.at(-1);
    setWork(w);
    selectVersion(id, r?.id ?? '');
    setTab(w.scene);
    setEditing(undefined);
    setAppliedAdvice(null);
    setPartial('');
    if (replaceForm && r) {
      setForm(r.form);
      await hydrate(r.form);
    }
  }

  function navigate(next: OtaTab) {
    serial.current++;
    setTab(next);
    setWork(undefined);
    setSelected('');
    setEditing(undefined);
    setAppliedAdvice(null);
    setPartial('');
    setInstruction('');
    setNotice('');
    setError('');
    pending.current = undefined;
    const nextScene = otaScenes.find((s) => s.id === next);
    if (catalog && nextScene) {
      try {
        const fresh = blankForm(catalog, nextScene.id);
        const draft = isGuest ? null : takeGuestDraft<OtaForm>(`ota-${nextScene.id}`);
        setForm(
          draft
            ? { ...fresh, ...draft, templateVersionId: fresh.templateVersionId, materialIds: [] }
            : fresh,
        );
      } catch (e) {
        setError(messageOf(e));
      }
    } else setForm(undefined);
    window.history.replaceState(null, '', next === 'home' ? '?' : '?tab=' + next);
    setMobile('input');
  }

  useEffect(() => {
    alive.current = true;
    const token = serial.current;
    void api<OtaCatalog>(isGuest ? '/public/ota/catalog' : '/ota/catalog')
      .then(async (c) => {
        if (!alive.current) return;
        setCatalog(c);
        if (serial.current !== token) return;
        const q = new URLSearchParams(window.location.search);
        const next = q.get('tab');
        if (!isGuest && q.get('creation'))
          await open(q.get('creation')!, q.get('version') ?? undefined);
        else if (next) {
          const nextScene = otaScenes.find((s) => s.id === next);
          if (nextScene) {
            setTab(nextScene.id);
            const fresh = blankForm(c, nextScene.id);
            const draft = isGuest ? null : takeGuestDraft<OtaForm>(`ota-${nextScene.id}`);
            setForm(
              draft
                ? {
                    ...fresh,
                    ...draft,
                    templateVersionId: fresh.templateVersionId,
                    materialIds: [],
                  }
                : fresh,
            );
          } else if (next === 'home' || next === 'history') {
            setTab(next);
          } else window.history.replaceState(null, '', window.location.pathname);
        }
      })
      .catch((e) => {
        if (alive.current) setError(messageOf(e));
      });
    return () => {
      alive.current = false;
      serial.current++;
      historySerial.current++;
    };
  }, [isGuest]);

  useEffect(() => {
    const next = searchInput.trim();
    if (next === searchQuery) return;
    const timer = setTimeout(() => {
      setSearchQuery(next);
      setPage(1);
    }, 260);
    return () => clearTimeout(timer);
  }, [searchInput, searchQuery]);

  useEffect(() => {
    if (isGuest) return;
    void loadHistory(page, filter, searchQuery).catch((e) => {
      if (alive.current) setError(messageOf(e));
    });
  }, [isGuest, page, filter, searchQuery, tab, loadHistory]);

  useEffect(() => {
    if (!work || (!running && !activeRender)) return;
    const token = serial.current;
    const timer = setInterval(() => {
      void api<OtaCreation>('/ota/creations/' + work.id)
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
    }, 2200);
    return () => clearInterval(timer);
  }, [work?.id, running, activeRender, refresh]);

  const keyFor = (signature: string) => {
    if (pending.current?.signature !== signature)
      pending.current = { signature, key: crypto.randomUUID() };
    return pending.current.key;
  };

  function listRefs(ids: string[]) {
    return ids.map(
      (id) =>
        references[id] ?? {
          id,
          contentType: 'image/jpeg',
          width: 0,
          height: 0,
          sizeBytes: '0',
          available: true,
          expiresAt: null,
          cleanupError: null,
          previewUrl: '',
        },
    );
  }

  function remember(items: SelectedReference[]) {
    setReferences((old) => ({ ...old, ...Object.fromEntries(items.map((r) => [r.id, r])) }));
  }

  function picker(
    ids: string[],
    max: number,
    label: string,
    change: (ids: string[]) => void,
    labelSuffix?: ReactNode,
  ) {
    return (
      <ReferencePicker
        compact
        replaceSingle={max === 1}
        label={label}
        labelSuffix={labelSuffix}
        value={listRefs(ids)}
        maximum={max}
        disabled={busy || running || uploading}
        onBusyChange={setUploading}
        onChange={(items) => {
          remember(items);
          change(items.map((r) => r.id));
        }}
      />
    );
  }

  async function saveDraft(targetForm = form): Promise<{
    creationId: string;
    revisionId: string;
    savedForm: OtaForm;
    generation: null;
  }> {
    if (!targetForm) throw new Error('请填写详情页');
    const cleanedForm = sanitizeListingForm(targetForm);
    const current = revision;
    if (work && current) {
      const signature = JSON.stringify({
        kind: 'edit',
        work: work.id,
        parent: current.id,
        form: cleanedForm,
      });
      const edited = await api<OtaCreation>('/ota/creations/' + work.id + '/edits', 'POST', {
        parentId: current.id,
        idempotencyKey: keyFor(signature),
        form: cleanedForm,
        output: null,
      });
      const r = edited.revisions.at(-1)!;
      setWork(edited);
      selectVersion(edited.id, r.id);
      pending.current = undefined;
      return { creationId: edited.id, revisionId: r.id, savedForm: r.form, generation: null };
    }
    const signature = JSON.stringify({ mode: 'draft', form: cleanedForm });
    const saved = await api<{ creationId: string; revisionId: string; generation: null }>(
      '/ota/creations',
      'POST',
      { mode: 'draft', form: cleanedForm, idempotencyKey: keyFor(signature) },
    );
    pending.current = undefined;
    await open(saved.creationId, saved.revisionId);
    return { ...saved, savedForm: cleanedForm };
  }

  function analyze(field?: ListingOptimizationField) {
    if (isGuest) {
      if (form && scene) rememberGuestDraft(`ota-${scene.id}`, form);
      requireAuth({
        actionLabel: `执行「${scene?.name ?? 'OTA 运营'}」AI 分析`,
        returnTo: '/dashboard/ota?tab=' + (scene?.id ?? 'review'),
        preserveNote: '你在当前工具填写的表单草稿已暂存，登录后将自动恢复。',
      });
      return;
    }
    if (!form || !catalog) return;
    void action(async () => {
      setAppliedAdvice(null);
      const cleanedForm = sanitizeListingForm(form);
      const analyzedForm = listingOptimizationForm(cleanedForm, field);
      if (
        analyzedForm.materialIds.length > limit ||
        analyzedForm.materialIds.some((id) => references[id]?.available === false)
      )
        throw new Error('请移除不可用或超出本次数量上限的AI参考图');
      const template = catalog.templates.find((t) => t.scene === tab);
      if (!template) throw new Error('此工具已停用');
      const submitted = { ...cleanedForm, templateVersionId: template.versionId };
      const body = {
        form: submitted,
        mode: field ? 'field' : 'analyze',
        ...(field ? { field } : {}),
        instruction,
        ...(work && revision ? { parentId: revision.id } : {}),
      };
      const signature = JSON.stringify({ creationId: work?.id, ...body });
      const token = serial.current;
      const result = await api<{
        creationId: string;
        revisionId: string;
        generation: { id: string; status: string };
      }>(work ? '/ota/creations/' + work.id + '/revisions' : '/ota/creations', 'POST', {
        ...body,
        idempotencyKey: keyFor(signature),
      });
      pending.current = undefined;
      if (!alive.current || serial.current !== token) return;
      await open(result.creationId, result.revisionId);
      const taskToken = serial.current;
      setMobile('output');
      setPartial('');
      if (result.generation.status === 'PENDING')
        await streamGeneration(
          result.generation.id,
          (text) => {
            if (alive.current && serial.current === taskToken) setPartial((p) => p + text);
          },
          (phase) => {
            if (alive.current && serial.current === taskToken)
              setProgress({ id: result.generation.id, phase });
          },
        );
      if (alive.current && serial.current === taskToken) {
        await open(result.creationId, result.revisionId);
        await refresh();
        await loadHistory(page, filter, searchQuery);
      }
    });
  }

  function renderListing() {
    if (isGuest) {
      if (form) rememberGuestDraft('ota-listing', form);
      requireAuth({
        actionLabel: '免费排版导出酒店详情页',
        returnTo: '/dashboard/ota?tab=listing',
        preserveNote: '你编辑的详情页内容草稿已暂存，登录后将自动恢复。',
      });
      return;
    }
    if (!form) return;
    void action(async () => {
      const cleanedForm = sanitizeListingForm(form);
      let current = revision;
      let creationId = work?.id;
      if (
        !current ||
        current.source === 'AI' ||
        JSON.stringify(sanitizeListingForm(current.form)) !== JSON.stringify(cleanedForm)
      ) {
        const saved = await saveDraft();
        creationId = saved.creationId;
        const w = await api<OtaCreation>('/ota/creations/' + saved.creationId);
        current = w.revisions.find((r) => r.id === saved.revisionId);
      }
      if (!current || !creationId) throw new Error('请先保存详情页');
      const signature = JSON.stringify({ render: current.id, format });
      await api('/ota/revisions/' + current.id + '/renders', 'POST', {
        idempotencyKey: keyFor(signature),
        format,
      });
      pending.current = undefined;
      await open(creationId, current.id, false);
      setMobile('output');
      setNotice('已提交免费排版任务');
      await loadHistory(page, filter, searchQuery);
    });
  }

  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setNotice('已复制');
      setTimeout(() => {
        if (alive.current) setCopiedKey((prev) => (prev === key ? '' : prev));
      }, 1800);
    } catch {
      setError('复制失败，请选中文字复制');
    }
  }

  function downloadText(value: string) {
    const blob = new Blob([value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (work?.title ?? 'OTA运营结果') + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function resumePending(generationId: string) {
    if (!work || !revision) return;
    void action(async () => {
      const token = serial.current;
      await streamGeneration(
        generationId,
        (text) => {
          if (alive.current && serial.current === token) setPartial((v) => v + text);
        },
        (phase) => {
          if (alive.current && serial.current === token) setProgress({ id: generationId, phase });
        },
      );
      await open(work.id, revision.id);
      await refresh();
    });
  }

  function saveManualEdit() {
    if (!work || !revision || !editing) return;
    void action(async () => {
      const edited = await api<OtaCreation>('/ota/creations/' + work.id + '/edits', 'POST', {
        parentId: revision.id,
        idempotencyKey: keyFor(JSON.stringify({ edit: revision.id, editing })),
        output: editing,
      });
      pending.current = undefined;
      setWork(edited);
      selectVersion(edited.id, edited.revisions.at(-1)!.id);
      setEditing(undefined);
      setNotice('已保存免费编辑版本');
      await loadHistory(page, filter, searchQuery);
    });
  }

  async function renameWork(nextTitle: string): Promise<boolean> {
    if (!work) return false;
    let saved = false;
    await action(async () => {
      await api('/ota/creations/' + work.id, 'PATCH', { title: nextTitle });
      await open(work.id, revision?.id, false);
      await loadHistory(page, filter, searchQuery);
      setNotice('名称已保存');
      saved = true;
    });
    return saved;
  }

  function applyAdvice(
    advisedListing: ListingForm,
    field: ListingOptimizationField | null | undefined,
  ) {
    if (!form?.listing) return;
    if (
      field &&
      field !== 'title' &&
      field !== 'description' &&
      !form.listing.sections.some((section) => section.type === field)
    ) {
      setError('该板块已移除，请重新启用后再采用建议。');
      return;
    }
    const nextForm: OtaForm = {
      ...form,
      listing: applyListingOptimization(form.listing, advisedListing, field),
    };
    const sourceOriginal = revision?.form.listing;
    const token = serial.current;
    void action(async () => {
      try {
        const saved = await saveDraft(nextForm);
        if (!alive.current || serial.current !== token) return;
        setForm(saved.savedForm);
        setAppliedAdvice({
          revisionId: saved.revisionId,
          listing: advisedListing,
          original: sourceOriginal,
          field,
        });
        setNotice(
          field
            ? '已采用指定内容建议并自动保存，可直接点击“生成排版”。'
            : '已采用整页文案建议并自动保存，可直接点击“生成排版”。',
        );
        setMobile('input');
        await loadHistory(page, filter, searchQuery);
      } catch (e) {
        if (alive.current && serial.current === token) setForm(nextForm);
        throw e;
      }
    });
  }

  const totalCount =
    !filter && !searchQuery ? (records?.totalAll ?? records?.total) : records?.totalAll;

  return (
    <section className="ota-page">
      <PageHeading
        title={scene?.name ?? (tab === 'history' ? '运营记录' : 'OTA 运营')}
        description={scene?.description ?? '处理评价与事件，制作清晰的酒店详情页。'}
      />

      <nav className="ota-nav" aria-label="OTA工具">
        {(
          [
            ['home', '工作台'],
            ...otaScenes.map((s) => [s.id, s.name]),
            ['history', '运营记录'],
          ] as [OtaTab, string][]
        ).map(([id, name]) => (
          <button
            key={id}
            type="button"
            disabled={!catalog || busy || uploading}
            className={tab === id ? 'active' : ''}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => navigate(id)}
          >
            {name}
            {id === 'history' && totalCount !== undefined && (
              <span className="ota-nav-count" aria-hidden="true">
                {totalCount}
              </span>
            )}
          </button>
        ))}
      </nav>

      {error && <ErrorNotice message={error} />}
      {error &&
        error === billingError &&
        summary?.registrationTrial &&
        (!summary.subscription || summary.subscription.source === 'REGISTRATION_TRIAL') && (
          <Link className="text-link" href="/dashboard/billing">
            查看积分和正式套餐
          </Link>
        )}
      {notice && (
        <p className="ota-notice" role="status">
          {notice}
        </p>
      )}

      {!catalog && !error && <Skeleton label="正在加载OTA工具" />}

      {catalog && tab === 'home' && (
        <OtaWorkbenchHome
          catalog={catalog}
          records={records}
          busy={busy}
          isGuest={isGuest}
          onRequireAuth={() =>
            requireAuth({
              actionLabel: '查看个人 OTA 运营记录',
              returnTo: '/dashboard/ota?tab=history',
            })
          }
          onNavigate={navigate}
          onOpenRecord={(id) => void action(() => open(id))}
        />
      )}

      {tab === 'history' && isGuest && (
        <div className="panel guest-empty-panel">
          <h2>保存你的 OTA 运营处理历史与详情页版本</h2>
          <p className="muted">
            登录后可管理差评回复、客诉方案与房型详情页的历史修订版本，随时继续优化或导出。
          </p>
          <div>
            <button
              type="button"
              className="button"
              onClick={() =>
                requireAuth({
                  actionLabel: '查看个人 OTA 运营记录',
                  returnTo: '/dashboard/ota?tab=history',
                })
              }
            >
              登录查看运营记录 <Icon name="arrow" size={16} />
            </button>
          </div>
        </div>
      )}

      {tab === 'history' && !isGuest && (
        <OtaHistoryPanel
          records={records}
          page={page}
          filter={filter}
          searchInput={searchInput}
          searchQuery={searchQuery}
          busy={busy}
          onFilterChange={(next) => {
            setFilter(next);
            setPage(1);
          }}
          onSearchChange={setSearchInput}
          onClearSearch={() => {
            setSearchInput('');
            setSearchQuery('');
            setPage(1);
          }}
          onRefresh={() => void action(() => loadHistory(page, filter, searchQuery))}
          onPageChange={setPage}
          onOpenRecord={(id) => void action(() => open(id))}
          onRequestDelete={setDeleteTarget}
        />
      )}

      {scene && form && catalog && (
        <>
          {work && (
            <TaskContextBar
              work={work}
              revision={revision}
              busy={busy || running}
              onSelectVersion={(versionId) => void action(() => open(work.id, versionId))}
              onRename={renameWork}
              onNewDraft={(targetScene) => navigate(targetScene)}
              onRequestDelete={() =>
                setDeleteTarget({ id: work.id, title: work.title, scene: work.scene })
              }
            />
          )}

          {tab === 'listing' ? (
            <ListingStudio
              catalog={catalog}
              form={form}
              setForm={setForm}
              work={work}
              revision={revision}
              references={references}
              mobile={mobile}
              setMobile={setMobile}
              busy={busy}
              uploading={uploading}
              running={running}
              activeRender={activeRender}
              partial={partial}
              progress={progress}
              limit={limit}
              textLimit={limits?.textInputChars ?? undefined}
              instruction={instruction}
              setInstruction={setInstruction}
              format={format}
              setFormat={setFormat}
              onSaveDraft={() => {
                if (isGuest) {
                  if (form) rememberGuestDraft('ota-listing', form);
                  requireAuth({
                    actionLabel: '保存酒店详情页草稿',
                    returnTo: '/dashboard/ota?tab=listing',
                    preserveNote: '你编辑的详情页内容草稿已暂存，登录后将自动恢复。',
                  });
                  return;
                }
                void action(async () => {
                  setAppliedAdvice(null);
                  const saved = await saveDraft();
                  await open(saved.creationId, saved.revisionId);
                  setNotice('已免费保存详情页');
                  await loadHistory(page, filter, searchQuery);
                });
              }}
              onAnalyze={analyze}
              onRender={renderListing}
              onResumePending={resumePending}
              onApplyAdvice={applyAdvice}
              appliedAdvice={appliedAdvice}
              renderPicker={picker}
            />
          ) : (
            <ReviewIncidentStudio
              tab={tab as 'review' | 'incident'}
              form={form}
              setForm={setForm}
              work={work}
              revision={revision}
              mobile={mobile}
              setMobile={setMobile}
              busy={busy}
              uploading={uploading}
              running={running}
              partial={partial}
              progress={progress}
              hasGeneration={!!catalog.generation}
              limit={limit}
              textLimit={limits?.textInputChars ?? undefined}
              instruction={instruction}
              setInstruction={setInstruction}
              editing={editing}
              setEditing={setEditing}
              copiedKey={copiedKey}
              onCopy={(k, v) => void copy(k, v)}
              onDownloadText={downloadText}
              onAnalyze={() => analyze()}
              onResumePending={resumePending}
              onSaveEdit={saveManualEdit}
              renderPicker={picker}
            />
          )}
        </>
      )}

      {deleteTarget && (
        <Modal
          title="删除运营记录"
          className="ota-delete-modal"
          busy={busy}
          onClose={() => setDeleteTarget(null)}
        >
          <h2>删除运营记录</h2>
          <p className="ota-delete-desc">
            确定删除记录「<strong>{deleteTarget.title}</strong>
            」吗？删除后仅从列表与工作台移除该入口，已生成的成品图片与账务流水仍安全保留；此操作无法恢复。
          </p>
          <div className="ota-actions ota-modal-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="ota-danger-btn"
              disabled={busy}
              onClick={() => {
                const target = deleteTarget;
                void action(async () => {
                  await api('/ota/creations/' + target.id, 'DELETE');
                  setDeleteTarget(null);
                  if (work?.id === target.id) {
                    navigate('history');
                  } else {
                    const isLastOnPage = records && records.items.length === 1 && page > 1;
                    const nextPage = isLastOnPage ? page - 1 : page;
                    if (isLastOnPage) setPage(nextPage);
                    await loadHistory(nextPage, filter, searchQuery);
                  }
                  setNotice('已删除记录');
                });
              }}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
