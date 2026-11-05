'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import { streamGeneration } from '../../../../../packages/client/src/generation';
import { asReference } from '../../../../../packages/client/src/materials';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';
import {
  otaScenes,
  otaPlatforms,
  listingSections,
  listingMaterialIds,
  otaOutputSchema,
  campaignSchema,
  calculateCampaign,
  type OtaScene,
  type OtaCatalog,
  type OtaCreation,
  type OtaForm,
  type OtaOutput,
  type ListingForm,
  type OtaPage as HistoryPage,
} from '../../../../../packages/contracts/src/ota';
import { generationStatus } from '../../../../../packages/contracts/src/generation';
import { Brand, ErrorNotice, Icon, PageHeading, Skeleton, date } from '../../ui';
import ReferencePicker from '../reference-picker';
import { useDashboard } from '../shell';

type Tab = 'home' | 'rules' | 'history' | OtaScene;
const styles = { business: '商务风', couple: '情侣风', fashion: '时尚风' };
const renderErrors: Record<string, string> = {
  RENDER_ACCESS_EXPIRED: '订阅已过期或账号不可用，请恢复订阅后重新排版。',
  RENDER_TEXT_OVERFLOW: '文案超出版式范围，请精简文字后保存并重新排版。',
  RENDER_OUTPUT_TOO_LARGE: 'PNG成品超过20MB，请改用JPG或减少照片。',
  RENDER_MATERIAL_UNAVAILABLE: '源图已不可用或损坏，请重新选择照片。',
  RENDER_INVALID_INPUT: '排版资料不完整，请检查内容后重新保存。',
};
const emptyListing = (): ListingForm => ({
  style: 'business',
  title: '',
  description: '',
  heroId: null,
  galleryIds: [],
  sections: [],
});
const blankForm = (catalog: OtaCatalog, scene: OtaScene): OtaForm => {
  const template = catalog.templates.find((t) => t.scene === scene);
  if (!template) throw new Error('此工具已停用');
  const model =
    catalog.models.find((m) => m.id === template.config.defaultModelId) ??
    catalog.models.find((m) => scene !== 'review' || m.maxReferenceImages > 0);
  return {
    templateVersionId: template.versionId,
    ...(model ? { modelId: model.id } : {}),
    platform: 'ctrip',
    context: '',
    materialIds: [],
    ...(scene === 'listing' ? { listing: emptyListing() } : {}),
    ...(scene === 'campaign'
      ? { campaign: { price: '', discount: '0', cost: '', commission: '0' } }
      : {}),
  };
};

function ResultImage({
  materialId,
  format,
  onError,
}: {
  materialId: string;
  format: 'jpg' | 'png';
  onError(message: string): void;
}) {
  const [url, setUrl] = useState(''),
    [missing, setMissing] = useState(false);
  useEffect(() => {
    let active = true;
    void api<{ url: string }>('/materials/' + materialId + '/download')
      .then((v) => {
        if (active) {
          setUrl(v.url);
          setMissing(false);
        }
      })
      .catch(() => {
        if (active) setMissing(true);
      });
    return () => {
      active = false;
    };
  }, [materialId]);
  return (
    <div className="ota-image-result">
      {missing ? (
        <p>成品已删除或暂不可用，可重新排版。</p>
      ) : url ? (
        <img src={url} alt="酒店详情页长图成品" onError={() => setMissing(true)} />
      ) : (
        <Skeleton label="正在读取长图" />
      )}
      <button
        className="secondary-button"
        onClick={() =>
          void api<{ url: string }>('/materials/' + materialId + '/download')
            .then((v) => {
              const a = document.createElement('a');
              a.href = v.url;
              a.download = '酒店详情页.' + format;
              a.rel = 'noopener';
              a.click();
            })
            .catch((e) => onError(messageOf(e)))
        }
      >
        下载原图
      </button>
    </div>
  );
}
export default function OtaWorkspace() {
  const { refresh } = useDashboard();
  const [catalog, setCatalog] = useState<OtaCatalog>(),
    [tab, setTab] = useState<Tab>('home'),
    [form, setForm] = useState<OtaForm>(),
    [work, setWork] = useState<OtaCreation>(),
    [selected, setSelected] = useState(''),
    [references, setReferences] = useState<Record<string, SelectedReference>>({}),
    [records, setRecords] = useState<HistoryPage>(),
    [page, setPage] = useState(1),
    [filter, setFilter] = useState(''),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [partial, setPartial] = useState(''),
    [instruction, setInstruction] = useState(''),
    [editing, setEditing] = useState<OtaOutput>(),
    [mobile, setMobile] = useState<'input' | 'output'>('input'),
    [format, setFormat] = useState<'jpg' | 'png'>('jpg'),
    [title, setTitle] = useState('');
  const alive = useRef(true),
    serial = useRef(0),
    historySerial = useRef(0),
    lock = useRef(false),
    pending = useRef<{ signature: string; key: string } | undefined>(undefined);
  const revision = work?.revisions.find((r) => r.id === selected) ?? work?.revisions.at(-1),
    scene = otaScenes.find((s) => s.id === tab),
    model = catalog?.models.find((m) => m.id === form?.modelId),
    limit = Math.min(REFERENCE_MAX_FILES, model?.maxReferenceImages ?? 0);
  const running =
      revision?.generation && ['PENDING', 'RUNNING'].includes(revision.generation.status),
    activeRender = revision?.renders.some((r) => ['PENDING', 'RUNNING'].includes(r.status));
  async function loadHistory() {
    const token = ++historySerial.current;
    const q = new URLSearchParams({ page: String(page), ...(filter ? { scene: filter } : {}) });
    const r = await api<HistoryPage>('/ota/creations?' + q);
    if (alive.current && token === historySerial.current) setRecords(r);
  }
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
  async function hydrate(f: OtaForm) {
    const ids = [
      ...new Set([...f.materialIds, ...(f.listing ? listingMaterialIds(f.listing) : [])]),
    ];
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
    const r = w.revisions.find((r) => r.id === versionId) ?? w.revisions.at(-1);
    setWork(w);
    setTitle(w.title);
    selectVersion(id, r?.id ?? '');
    setTab(w.scene);
    setEditing(undefined);
    setPartial('');
    if (replaceForm && r) {
      setForm(r.form);
      await hydrate(r.form);
    }
  }
  function navigate(next: Tab) {
    serial.current++;
    setTab(next);
    setWork(undefined);
    setSelected('');
    setEditing(undefined);
    setPartial('');
    setInstruction('');
    setNotice('');
    setError('');
    pending.current = undefined;
    if (catalog && otaScenes.some((s) => s.id === next)) {
      try {
        setForm(blankForm(catalog, next as OtaScene));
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
    void api<OtaCatalog>('/ota/catalog')
      .then(async (c) => {
        if (!alive.current) return;
        setCatalog(c);
        if (serial.current !== token) return;
        const q = new URLSearchParams(window.location.search);
        if (q.get('creation')) await open(q.get('creation')!, q.get('version') ?? undefined);
        else if (q.get('tab')) {
          const next = q.get('tab') as Tab;
          if (['home', 'rules', 'history', ...otaScenes.map((s) => s.id)].includes(next)) {
            setTab(next);
            if (otaScenes.some((s) => s.id === next)) setForm(blankForm(c, next as OtaScene));
          }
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
  }, []);
  useEffect(() => {
    void loadHistory().catch((e) => {
      if (alive.current) setError(messageOf(e));
    });
  }, [page, filter, tab]);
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
  }, [work?.id, running, activeRender]);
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
  function setListing(next: ListingForm) {
    if (!form) return;
    const all = listingMaterialIds(next),
      old = form.materialIds.filter((id) => all.includes(id));
    setForm({ ...form, listing: next, materialIds: all.length <= limit ? all : old });
  }
  function picker(ids: string[], max: number, label: string, change: (ids: string[]) => void) {
    return (
      <ReferencePicker
        compact
        label={label}
        value={listRefs(ids)}
        maximum={max}
        disabled={busy || !!running || uploading}
        onBusyChange={setUploading}
        onChange={(items) => {
          remember(items);
          change(items.map((r) => r.id));
        }}
      />
    );
  }
  async function saveDraft(): Promise<{
    creationId: string;
    revisionId: string;
    generation: null;
  }> {
    if (!form) throw new Error('请填写详情页');
    const current = revision;
    if (work && current) {
      const signature = JSON.stringify({ kind: 'edit', work: work.id, parent: current.id, form });
      const edited = await api<OtaCreation>('/ota/creations/' + work.id + '/edits', 'POST', {
        parentId: current.id,
        idempotencyKey: keyFor(signature),
        form,
        output: null,
      });
      const r = edited.revisions.at(-1)!;
      setWork(edited);
      selectVersion(edited.id, r.id);
      pending.current = undefined;
      return { creationId: edited.id, revisionId: r.id, generation: null };
    }
    const signature = JSON.stringify({ mode: 'draft', form });
    const saved = await api<{ creationId: string; revisionId: string; generation: null }>(
      '/ota/creations',
      'POST',
      { mode: 'draft', form, idempotencyKey: keyFor(signature) },
    );
    pending.current = undefined;
    await open(saved.creationId, saved.revisionId);
    return saved;
  }
  function analyze(field?: string) {
    if (!form || !catalog) return;
    void action(async () => {
      if (
        form.materialIds.length > limit ||
        form.materialIds.some((id) => references[id]?.available === false)
      )
        throw new Error('请移除不可用或超出当前模型配置的AI参考图');
      const template = catalog.templates.find((t) => t.scene === tab);
      if (!template) throw new Error('此工具已停用');
      const submitted = { ...form, templateVersionId: template.versionId };
      const body = {
        form: submitted,
        mode: field ? 'field' : 'analyze',
        ...(field ? { field } : {}),
        instruction,
        ...(work && revision ? { parentId: revision.id } : {}),
      };
      const signature = JSON.stringify({ creationId: work?.id, ...body }),
        token = serial.current;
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
        await streamGeneration(result.generation.id, (text) => {
          if (alive.current && serial.current === taskToken) setPartial((p) => p + text);
        });
      if (alive.current && serial.current === taskToken) {
        await open(result.creationId, result.revisionId);
        await refresh();
        await loadHistory();
      }
    });
  }
  function render() {
    void action(async () => {
      let current = revision;
      let creationId = work?.id;
      if (
        !current ||
        current.source === 'AI' ||
        JSON.stringify(current.form) !== JSON.stringify(form)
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
      await loadHistory();
    });
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('已复制');
    } catch {
      setError('复制失败，请选中文字复制');
    }
  }
  function downloadText(value: string) {
    const blob = new Blob([value], { type: 'text/plain;charset=utf-8' }),
      url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = (work?.title ?? 'OTA运营结果') + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function openRuleAsset(id: string) {
    const result = await api<{ url: string }>('/ota/rules/assets/' + id);
    window.open(result.url, '_blank', 'noopener,noreferrer');
  }
  function outputFields() {
    return [
      ['publicReply', '公开回复'],
      ['basis', '分析依据'],
      ['category', tab === 'review' ? '建议分类' : '平台分类'],
      ['appealContent', '申诉文案'],
      ['reportScript', '备案话术'],
      ['summary', '分析建议'],
    ] as const;
  }
  const output = revision?.output,
    rendered = revision?.renders.find((r) => r.status === 'SUCCEEDED' && r.format === format),
    listingDirty =
      tab === 'listing' &&
      revision &&
      JSON.stringify(revision.form.listing) !== JSON.stringify(form?.listing),
    calc = form?.campaign ? campaignSchema.safeParse(form.campaign) : null;
  return (
    <section className="ota-page">
      <PageHeading
        title={
          scene?.name ??
          (tab === 'rules' ? '平台规则' : tab === 'history' ? '运营记录' : 'OTA 运营')
        }
        description={scene?.description ?? '处理评价与事件，评估活动，制作清晰的酒店详情页。'}
      />
      <nav className="ota-nav" aria-label="OTA工具">
        {(
          [
            ['home', '工作台'],
            ...otaScenes.map((s) => [s.id, s.name]),
            ['rules', '平台规则'],
            ['history', '运营记录'],
          ] as [Tab, string][]
        ).map(([id, name]) => (
          <button
            key={id}
            disabled={!catalog || busy || uploading}
            className={tab === id ? 'active' : ''}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => navigate(id)}
          >
            {name}
          </button>
        ))}
      </nav>
      {error && <ErrorNotice message={error} />}{' '}
      {notice && (
        <p className="ota-notice" role="status">
          {notice}
        </p>
      )}
      {!catalog && !error && <Skeleton label="正在加载OTA工具" />}
      {catalog && tab === 'home' && (
        <>
          <div className="ota-tools">
            {otaScenes.map((s) => {
              const template = catalog.templates.find((t) => t.scene === s.id);
              return (
                <button
                  className="ota-tool"
                  key={s.id}
                  disabled={!template}
                  onClick={() => navigate(s.id)}
                >
                  <Icon
                    name={
                      s.id === 'review'
                        ? 'document'
                        : s.id === 'incident'
                          ? 'info'
                          : s.id === 'campaign'
                            ? 'chart'
                            : 'grid'
                    }
                  />
                  <h2>{template?.config.name ?? s.name}</h2>
                  <p>{s.description}</p>
                  <span>
                    {!template
                      ? '暂未开放'
                      : s.id === 'listing'
                        ? '可选AI优化 · 模板排版免费'
                        : '按实际模型用量计费'}
                    <Icon name="arrow" size={15} />
                  </span>
                </button>
              );
            })}
          </div>
          <div className="ota-section-heading">
            <h2>平台规则</h2>
            <button className="text-button" onClick={() => navigate('rules')}>
              查看规则库
            </button>
          </div>
          {catalog.rules.length ? (
            <div className="panel ota-rule-preview">
              {catalog.rules.slice(0, 2).map((r) => (
                <p key={r.id}>
                  {otaPlatforms[r.platform]} · {r.config.title}{' '}
                  <span className="badge">v{r.version}</span>
                </p>
              ))}
            </div>
          ) : (
            <div className="panel">
              <p className="muted">
                暂无已发布且适用的规则。差评工具仍可生成公开回复，申诉条件需要有效规则支持。
              </p>
            </div>
          )}
          <div className="ota-section-heading">
            <h2>最近运营记录</h2>
            <button className="text-button" onClick={() => navigate('history')}>
              全部记录
            </button>
          </div>
          {records?.items.slice(0, 3).map((r) => (
            <button className="ota-recent" key={r.id} onClick={() => void action(() => open(r.id))}>
              <span>{r.title}</span>
              <span>
                {r.versionCount}个版本 · {date(r.updatedAt)}
              </span>
            </button>
          ))}
          {!records?.items.length && <p className="muted">还没有记录，从上方选择一个工具开始。</p>}
        </>
      )}
      {catalog && tab === 'rules' && (
        <div className="ota-rules">
          {catalog.rules.map((r) => (
            <article className="panel" key={r.versionId}>
              <div className="ota-line">
                <span className="badge">
                  {otaPlatforms[r.platform]} ·{' '}
                  {r.kind === 'NEWS' ? '规则资讯' : r.kind === 'APPEAL' ? '申诉依据' : '报备分类'}
                </span>
                <span className="muted">v{r.version}</span>
              </div>
              <h2>{r.config.title}</h2>
              <p className="muted">
                发布于 {r.config.publishedDate} · 生效于 {r.config.effectiveFrom}
                {r.config.effectiveUntil ? ' · 有效至 ' + r.config.effectiveUntil : ''}
              </p>
              <details>
                <summary>查看原文与解读</summary>
                <pre className="ota-text">{r.config.content}</pre>
                {r.config.guidance && (
                  <>
                    <h3>审核后的解读</h3>
                    <p className="ota-text">{r.config.guidance}</p>
                  </>
                )}
                {r.config.sourceUrl && (
                  <a
                    href={r.config.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-button"
                  >
                    查看来源
                  </a>
                )}
                {r.config.assetIds.map((id, i) => (
                  <button
                    className="text-button"
                    key={id}
                    onClick={() => void action(() => openRuleAsset(id))}
                  >
                    查看规则截图{i + 1}
                  </button>
                ))}
              </details>
            </article>
          ))}
          {!catalog.rules.length && (
            <div className="panel">
              <p>暂无已发布且适用的规则。</p>
              <p className="muted">平台规则经管理员核验来源与有效日期后发布。</p>
            </div>
          )}
        </div>
      )}
      {tab === 'history' && (
        <>
          <div className="ota-line">
            <label>
              工具筛选{' '}
              <select
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部工具</option>
                {otaScenes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="secondary-button" onClick={() => void action(loadHistory)}>
              刷新记录
            </button>
          </div>
          <div className="ota-records">
            {records?.items.map((r) => (
              <article className="panel" key={r.id}>
                <button className="text-button" onClick={() => void action(() => open(r.id))}>
                  {r.title}
                </button>
                <p className="muted">
                  {otaScenes.find((s) => s.id === r.scene)?.name} · {r.versionCount}个版本 ·{' '}
                  {date(r.updatedAt)}
                </p>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      await api('/ota/creations/' + r.id, 'DELETE');
                      await loadHistory();
                    })
                  }
                >
                  删除记录
                </button>
              </article>
            ))}
            {records && !records.items.length && <p className="muted">暂无记录。</p>}
          </div>
          <div className="ota-pagination">
            <button
              className="secondary-button"
              disabled={page <= 1 || busy}
              onClick={() => setPage((p) => p - 1)}
            >
              上一页
            </button>
            <span>
              第{page}页 · 共{records?.total ?? 0}条
            </span>
            <button
              className="secondary-button"
              disabled={page * 12 >= (records?.total ?? 0) || busy}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </button>
          </div>
        </>
      )}
      {scene && form && catalog && (
        <>
          <div className="ota-mobile-tabs">
            <button aria-pressed={mobile === 'input'} onClick={() => setMobile('input')}>
              输入与设置
            </button>
            <button aria-pressed={mobile === 'output'} onClick={() => setMobile('output')}>
              结果与版本
            </button>
          </div>
          <div className="ota-workspace" data-mobile={mobile}>
            <div className="panel ota-input-panel">
              <fieldset disabled={busy || !!running} className="ota-fields">
                <legend className="sr-only">{scene.name}设置</legend>
                {tab !== 'listing' && (
                  <label>
                    来源平台
                    <select
                      aria-label="来源平台"
                      value={form.platform}
                      onChange={(e) =>
                        setForm({ ...form, platform: e.target.value as OtaForm['platform'] })
                      }
                    >
                      {Object.entries(otaPlatforms)
                        .filter(([id]) => tab !== 'incident' || ['ctrip', 'meituan'].includes(id))
                        .map(([id, name]) => (
                          <option value={id} key={id}>
                            {name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {tab === 'listing' && form.listing && (
                  <>
                    <div className="ota-styles" aria-label="长图风格">
                      {Object.entries(styles)
                        .filter(([id]) =>
                          catalog.templates
                            .find((t) => t.scene === 'listing')
                            ?.config.styles.includes(id as ListingForm['style']),
                        )
                        .map(([id, name]) => (
                          <button
                            type="button"
                            className={'ota-style ' + id}
                            key={id}
                            aria-pressed={form.listing!.style === id}
                            onClick={() =>
                              setListing({ ...form.listing!, style: id as ListingForm['style'] })
                            }
                          >
                            <span aria-hidden="true" />
                            {name}
                          </button>
                        ))}
                    </div>
                    <label>
                      酒店标题
                      <div className="ota-field-line">
                        <input
                          aria-label="酒店标题"
                          value={form.listing.title}
                          maxLength={25}
                          onChange={(e) => setListing({ ...form.listing!, title: e.target.value })}
                        />
                        <button
                          className="text-button"
                          disabled={!form.modelId}
                          onClick={() => analyze('title')}
                        >
                          AI优化
                        </button>
                      </div>
                    </label>
                    <label>
                      酒店介绍
                      <div className="ota-field-line">
                        <textarea
                          aria-label="酒店介绍"
                          value={form.listing.description}
                          maxLength={110}
                          onChange={(e) =>
                            setListing({ ...form.listing!, description: e.target.value })
                          }
                        />
                        <button
                          className="text-button"
                          disabled={!form.modelId}
                          onClick={() => analyze('description')}
                        >
                          AI优化
                        </button>
                      </div>
                    </label>
                    {picker(form.listing.heroId ? [form.listing.heroId] : [], 1, '头图', (ids) =>
                      setListing({ ...form.listing!, heroId: ids[0] ?? null }),
                    )}
                    {picker(form.listing.galleryIds, 3, '概览照片', (galleryIds) =>
                      setListing({ ...form.listing!, galleryIds }),
                    )}
                    <h3>正文模块</h3>
                    {Object.entries(listingSections).map(([id, name]) => {
                      const block = form.listing!.sections.find((s) => s.type === id);
                      const update = (patch: Partial<NonNullable<typeof block>>) =>
                        setListing({
                          ...form.listing!,
                          sections: form.listing!.sections.map((s) =>
                            s.type === id ? { ...s, ...patch } : s,
                          ),
                        });
                      return (
                        <div className="ota-listing-block" key={id}>
                          <label className="ota-checkbox">
                            <input
                              type="checkbox"
                              checked={!!block}
                              onChange={(e) =>
                                setListing({
                                  ...form.listing!,
                                  sections: e.target.checked
                                    ? [
                                        ...form.listing!.sections,
                                        {
                                          type: id as keyof typeof listingSections,
                                          title: name,
                                          description: '',
                                          highlights: [],
                                          materialIds: [],
                                        },
                                      ]
                                    : form.listing!.sections.filter((s) => s.type !== id),
                                })
                              }
                            />
                            {name}
                          </label>
                          {block && (
                            <>
                              <label>
                                模块标题
                                <input
                                  value={block.title}
                                  maxLength={25}
                                  onChange={(e) => update({ title: e.target.value })}
                                />
                              </label>
                              <label>
                                描述
                                <textarea
                                  value={block.description}
                                  maxLength={110}
                                  onChange={(e) => update({ description: e.target.value })}
                                />
                              </label>
                              <label>
                                卖点（每行一项，最多三项）
                                <textarea
                                  value={block.highlights.join('\n')}
                                  onChange={(e) =>
                                    update({ highlights: e.target.value.split('\n').slice(0, 3) })
                                  }
                                />
                              </label>
                              {picker(block.materialIds, 3, name + '照片', (materialIds) =>
                                update({ materialIds }),
                              )}
                              <button
                                className="text-button"
                                disabled={!form.modelId}
                                onClick={() => analyze(id)}
                              >
                                AI优化此模块
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </>
                )}
                {tab === 'campaign' && form.campaign && (
                  <div className="ota-price-grid">
                    {(
                      [
                        ['price', '原房价（元）'],
                        ['discount', '酒店承担直减（元）'],
                        ['cost', '单晚可变成本（元）'],
                        ['commission', '佣金（%）'],
                      ] as const
                    ).map(([id, name]) => (
                      <label key={id}>
                        {name}
                        <input
                          inputMode="decimal"
                          value={form.campaign![id]}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              campaign: { ...form.campaign!, [id]: e.target.value },
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                )}
                <label>
                  {tab === 'incident'
                    ? '事件经过'
                    : tab === 'campaign'
                      ? '活动规则与补充条件'
                      : tab === 'listing'
                        ? '文案补充要求'
                        : '事件补充说明（选填）'}
                  <textarea
                    value={form.context}
                    maxLength={2200}
                    rows={4}
                    placeholder={
                      tab === 'review'
                        ? '填写酒店实际掌握的情况，不补造证据。'
                        : tab === 'incident'
                          ? '客观描述事件及已经采取的措施。'
                          : '仅填写已确认的信息。'
                    }
                    onChange={(e) => setForm({ ...form, context: e.target.value })}
                  />
                </label>
                <label>
                  分析模型
                  <select
                    aria-label="分析模型"
                    value={form.modelId ?? ''}
                    onChange={(e) => setForm({ ...form, modelId: e.target.value || undefined })}
                  >
                    <option value="">请选择文本模型</option>
                    {catalog.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.maxReferenceImages > 0 ? ' · 最多' + m.maxReferenceImages + '张图' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {tab !== 'listing' &&
                  limit > 0 &&
                  picker(
                    form.materialIds,
                    limit,
                    tab === 'review' ? '差评截图' : '参考图片',
                    (materialIds) => setForm({ ...form, materialIds }),
                  )}
                {tab === 'listing' &&
                  form.listing &&
                  listingMaterialIds(form.listing).length > 0 && (
                    <details className="ota-ai-images" open={form.materialIds.length > limit}>
                      <summary>
                        AI看图范围：已选{form.materialIds.length}/{limit}张
                      </summary>
                      <p className="muted">
                        已勾选照片参与本次AI分析；其余照片只参与排版。支持30张的模型可一次分析全部22张。
                      </p>
                      <div className="ota-image-checks">
                        {listingMaterialIds(form.listing).map((id, i) => (
                          <label key={id}>
                            <input
                              type="checkbox"
                              checked={form.materialIds.includes(id)}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  materialIds: e.target.checked
                                    ? [...form.materialIds, id]
                                    : form.materialIds.filter((v) => v !== id),
                                })
                              }
                            />
                            照片{i + 1}
                          </label>
                        ))}
                      </div>
                    </details>
                  )}
                {form.materialIds.length > limit && (
                  <p role="alert" className="ota-warning">
                    已选图片超过模型配置上限，请调整AI看图范围或选择容量更大的模型。
                  </p>
                )}
                {work && (
                  <label>
                    继续调整要求
                    <textarea
                      value={instruction}
                      maxLength={800}
                      onChange={(e) => setInstruction(e.target.value)}
                      placeholder="描述这次希望调整的内容"
                    />
                  </label>
                )}
                <div className="ota-actions">
                  <button
                    disabled={
                      busy ||
                      uploading ||
                      !form.modelId ||
                      !!running ||
                      form.materialIds.length > limit
                    }
                    onClick={() => analyze()}
                  >
                    <Icon name="bulb" size={17} />
                    {tab === 'listing'
                      ? 'AI整体优化'
                      : revision?.generation?.status === 'FAILED'
                        ? '重新分析'
                        : work
                          ? 'AI继续调整'
                          : '开始分析'}
                  </button>
                  {tab === 'listing' && (
                    <>
                      <button
                        className="secondary-button"
                        disabled={busy || uploading || !!running}
                        onClick={() =>
                          void action(async () => {
                            const saved = await saveDraft();
                            await open(saved.creationId, saved.revisionId);
                            setNotice('已免费保存详情页');
                            await loadHistory();
                          })
                        }
                      >
                        保存文字与选图
                      </button>
                      <label className="ota-format">
                        导出格式
                        <select
                          value={format}
                          onChange={(e) => setFormat(e.target.value as 'jpg' | 'png')}
                        >
                          <option value="jpg">JPG</option>
                          <option value="png">PNG</option>
                        </select>
                      </label>
                      <button disabled={busy || uploading || !!running} onClick={render}>
                        生成排版
                      </button>
                    </>
                  )}
                </div>
                <p className="ota-help">
                  {tab === 'listing'
                    ? '模板排版不收AI积分，成品占用素材空间；AI优化按模型实际用量计费。'
                    : '分析按模型实际用量计费，完成后可免费编辑、复制和下载。'}
                </p>
              </fieldset>
            </div>
            <div className="panel ota-result-panel" aria-live="polite">
              <div className="ota-line">
                <h2>{tab === 'listing' ? '长图与文案版本' : '处理结果'}</h2>
                {work && (
                  <label>
                    版本
                    <select
                      aria-label="选择运营版本"
                      disabled={busy}
                      value={revision?.id ?? ''}
                      onChange={(e) => void action(() => open(work.id, e.target.value))}
                    >
                      {work.revisions.map((r) => (
                        <option value={r.id} key={r.id}>
                          v{r.sequence} ·{' '}
                          {r.source === 'AI' ? 'AI' : r.source === 'EDIT' ? '人工编辑' : '手工草稿'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {tab === 'campaign' && calc?.success && (
                <div className="ota-calculation">
                  <div>
                    <span>活动成交价</span>
                    <b>¥{calculateCampaign(calc.data).sale}</b>
                  </div>
                  <div>
                    <span>佣金</span>
                    <b>¥{calculateCampaign(calc.data).commission}</b>
                  </div>
                  <div>
                    <span>扣佣后到手</span>
                    <b>¥{calculateCampaign(calc.data).receipt}</b>
                  </div>
                  <div>
                    <span>单晚贡献（未扣固定成本）</span>
                    <b>¥{calculateCampaign(calc.data).contribution}</b>
                  </div>
                  <p>{calculateCampaign(calc.data).basis}</p>
                </div>
              )}
              {revision?.generation && (
                <p className="ota-help">
                  {generationStatus[revision.generation.status]} · 实扣{revision.generation.charged}
                  积分
                  {revision.generation.status === 'FAILED'
                    ? ' · 失败调用不收费，可主动重新分析。'
                    : ''}
                </p>
              )}
              {revision?.generation?.status === 'PENDING' && (
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      await streamGeneration(revision.generation!.id, (text) =>
                        setPartial((v) => v + text),
                      );
                      await open(work!.id, revision.id);
                      await refresh();
                    })
                  }
                >
                  继续读取原请求结果
                </button>
              )}
              {running && (
                <div className="ota-wait">
                  <Icon name="refresh" />
                  <p>正在读取模型结果，刷新后可以继续查看原请求。</p>
                  {partial && <p>已收到部分内容，正在整理结果…</p>}
                </div>
              )}
              {revision?.formatError && (
                <div className="ota-warning">
                  <p>
                    结构化结果不可用，原文已保留。可手工整理，或主动重新分析；不会自动重调模型。
                  </p>
                  <details>
                    <summary>查看原文</summary>
                    <pre className="ota-text">{revision.rawText}</pre>
                  </details>
                </div>
              )}
              {tab === 'listing' && output?.listing && (
                <div className="ota-optimized">
                  <h3>AI文案建议</h3>
                  <p>原标题：{revision?.form.listing?.title}</p>
                  <p>建议标题：{output.listing.title}</p>
                  <details>
                    <summary>查看完整建议</summary>
                    <p>{output.listing.description}</p>
                    {output.listing.sections.map((s) => (
                      <div key={s.type}>
                        <h4>{s.title}</h4>
                        <p>{s.description}</p>
                      </div>
                    ))}
                  </details>
                  <button
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => {
                      setForm({ ...form, listing: output.listing! });
                      setNotice('已将建议填入左侧，请核对后保存。');
                      setMobile('input');
                    }}
                  >
                    采用到编辑区
                  </button>
                </div>
              )}
              {tab === 'listing' && revision && (
                <div className="ota-long-result">
                  {listingDirty && (
                    <p role="status" className="ota-warning">
                      预览待更新：文字、选图或风格已修改，点击“生成排版”保存并更新成品。
                    </p>
                  )}
                  {activeRender && <p role="status">正在排版，刷新后可继续查看。</p>}
                  {rendered?.materialId ? (
                    <ResultImage
                      key={rendered.materialId}
                      materialId={rendered.materialId}
                      format={rendered.format}
                      onError={setError}
                    />
                  ) : (
                    <div className="ota-empty">
                      <Brand />
                      <p>
                        {revision.renders[0]?.status === 'FAILED'
                          ? (renderErrors[revision.renders[0]?.errorCode ?? ''] ??
                            '排版未完成，可重新提交排版；不会重新调用AI。')
                          : '保存资料后点击“生成排版”，查看真实成品。'}
                      </p>
                    </div>
                  )}
                </div>
              )}
              {output && tab !== 'listing' && !editing && (
                <div className="ota-output">
                  {tab === 'review' && output.appealStatus && (
                    <span className="badge">{output.appealStatus}</span>
                  )}
                  {outputFields()
                    .filter(([id]) => output[id])
                    .map(([id, name]) => (
                      <article key={id}>
                        <div className="ota-line">
                          <h3>{name}</h3>
                          <button
                            className="text-button"
                            onClick={() => void copy(String(output[id]))}
                          >
                            复制
                          </button>
                        </div>
                        <p className="ota-text">{output[id]}</p>
                      </article>
                    ))}
                  {output.evidence.length > 0 && (
                    <article>
                      <h3>需要准备的证据</h3>
                      <ul>
                        {output.evidence.map((v, i) => (
                          <li key={i}>{v}</li>
                        ))}
                      </ul>
                    </article>
                  )}
                  {output.risks.length > 0 && (
                    <article>
                      <h3>注意事项</h3>
                      <ul>
                        {output.risks.map((v, i) => (
                          <li key={i}>{v}</li>
                        ))}
                      </ul>
                    </article>
                  )}
                </div>
              )}
              {tab !== 'listing' && revision && (output || revision.formatError) && !editing && (
                <div className="ota-actions">
                  <button
                    className="secondary-button"
                    disabled={busy}
                    onClick={() =>
                      setEditing(output ?? otaOutputSchema.parse({ summary: revision.rawText }))
                    }
                  >
                    人工编辑
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() =>
                      downloadText(
                        output
                          ? outputFields()
                              .filter(([id]) => output[id])
                              .map(([id, label]) => label + '：' + output[id])
                              .concat(
                                output.appealStatus ? ['申诉建议：' + output.appealStatus] : [],
                                output.evidence.map((v) => '证据：' + v),
                                output.risks.map((v) => '风险：' + v),
                              )
                              .join('\n\n')
                          : revision.rawText,
                      )
                    }
                  >
                    下载TXT
                  </button>
                </div>
              )}
              {editing && revision && (
                <div className="ota-edit-output">
                  {tab === 'review' && (
                    <label>
                      申诉建议
                      <select
                        aria-label="申诉建议"
                        value={editing.appealStatus ?? ''}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            appealStatus: e.target.value as OtaOutput['appealStatus'],
                          })
                        }
                      >
                        <option value="" disabled>
                          请选择申诉建议
                        </option>
                        <option value="建议申诉">建议申诉</option>
                        <option value="暂不建议申诉">暂不建议申诉</option>
                      </select>
                    </label>
                  )}
                  {outputFields()
                    .filter(
                      ([id]) =>
                        (tab === 'review' &&
                          ['publicReply', 'basis', 'category', 'appealContent'].includes(id)) ||
                        editing[id] ||
                        id ===
                          (tab === 'review'
                            ? 'publicReply'
                            : tab === 'incident'
                              ? 'reportScript'
                              : 'summary'),
                    )
                    .map(([id, name]) => (
                      <label key={id}>
                        {name}
                        <textarea
                          aria-label={name}
                          rows={5}
                          value={String(editing[id])}
                          onChange={(e) => setEditing({ ...editing, [id]: e.target.value })}
                        />
                      </label>
                    ))}
                  <div className="ota-actions">
                    <button
                      disabled={busy || (tab === 'review' && !editing.appealStatus)}
                      onClick={() =>
                        void action(async () => {
                          const edited = await api<OtaCreation>(
                            '/ota/creations/' + work!.id + '/edits',
                            'POST',
                            {
                              parentId: revision.id,
                              idempotencyKey: keyFor(
                                JSON.stringify({ edit: revision.id, editing }),
                              ),
                              output: editing,
                            },
                          );
                          pending.current = undefined;
                          setWork(edited);
                          selectVersion(edited.id, edited.revisions.at(-1)!.id);
                          setEditing(undefined);
                          setNotice('已保存免费编辑版本');
                          await loadHistory();
                        })
                      }
                    >
                      保存编辑
                    </button>
                    <button className="secondary-button" onClick={() => setEditing(undefined)}>
                      取消
                    </button>
                  </div>
                </div>
              )}
              {!revision && tab !== 'campaign' && (
                <div className="ota-empty">
                  <Brand />
                  <p>填写左侧资料后开始，结果与版本将在这里保存。</p>
                </div>
              )}
              {revision?.rules.length ? (
                <details className="ota-rule-basis">
                  <summary>本次使用的规则依据</summary>
                  {revision.rules.map((r) => (
                    <div key={r.versionId}>
                      <p>
                        {otaPlatforms[r.platform]} · {r.config.title} · v{r.version}
                      </p>
                      <p className="ota-help">
                        生效于{r.config.effectiveFrom}，保留本次使用时的规则版本。
                      </p>
                    </div>
                  ))}
                </details>
              ) : (
                tab === 'review' && (
                  <p className="ota-help">
                    暂无适用参考规则，AI将结合评价和补充材料提供回复及申诉建议。
                  </p>
                )
              )}
              {work && (
                <details className="ota-record-settings">
                  <summary>记录设置</summary>
                  <label>
                    记录名称
                    <input
                      value={title}
                      maxLength={120}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <div className="ota-actions">
                    <button
                      className="secondary-button"
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          await api('/ota/creations/' + work.id, 'PATCH', { title });
                          await open(work.id, revision?.id, false);
                          await loadHistory();
                          setNotice('名称已保存');
                        })
                      }
                    >
                      保存名称
                    </button>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          await api('/ota/creations/' + work.id, 'DELETE');
                          navigate('history');
                          await loadHistory();
                        })
                      }
                    >
                      删除记录
                    </button>
                  </div>
                </details>
              )}
              {tab === 'campaign' && revision?.output && (
                <Link className="text-button" href={'/dashboard/operations?ota=' + revision.id}>
                  去运营策划生成执行方案
                </Link>
              )}
              {tab === 'listing' && form.listing?.heroId && (
                <Link
                  className="text-button"
                  href={
                    '/dashboard/visual-factory?scene=room&material=' +
                    encodeURIComponent(form.listing.heroId)
                  }
                >
                  去视图工厂美化头图
                </Link>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
