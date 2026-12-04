import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Form, Input, Modal, Select, Space, Spin, Switch } from 'antd';
import { api, getCsrfToken, messageOf } from '../../../../../packages/client/src';
import type { PlatformModelView } from '../../../../../packages/contracts/src/channels';
import {
  videoToolIds,
  videoTools,
  type VideoToolId,
} from '../../../../../packages/contracts/src/video-tools';
import {
  visualCategoryName,
  visualDisclaimerMaxLength,
  visualDisplayConfig,
  visualPlatformScenes,
  type AdminVisualTemplate,
  type VisualConfig,
  type VisualCoverSlot,
  type VisualDisclaimer,
  type VisualOption,
  type VisualScene,
} from '../../../../../packages/contracts/src/visual-factory';
import { MediaDropzone } from '../../design-system/components/MediaDropzone';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { toast } from '../../shared/toast';
import { FreeCreationPricing } from './FreeCreationPricing';
import { DisclaimerEditor } from './DisclaimerEditor';
import { VideoToolEditor } from './VideoToolEditor';

type TemplateSection = VisualScene | 'video';

function editableConfigOf(template: AdminVisualTemplate): VisualConfig {
  const base = template.draft ?? template.published;
  if (!base) {
    return {
      name: '',
      description: '',
      prompt: '',
      defaultModelId: null,
      category: visualCategoryName(template.scene),
      referenceMode: 'primary',
      allowBatch: false,
      creditsPerImage: '6.00',
      options: [],
    };
  }
  return {
    name: base.name ?? '',
    description: base.description ?? '',
    prompt: base.prompt ?? '',
    defaultModelId: base.defaultModelId ?? null,
    category: base.category ?? visualCategoryName(template.scene),
    referenceMode: base.referenceMode ?? 'primary',
    allowBatch: Boolean(base.allowBatch),
    creditsPerImage: base.creditsPerImage ?? '6.00',
    options: (base.options ?? []).map((o) => ({ id: o.id, label: o.label, prompt: o.prompt })),
  };
}

function serializeConfig(config: VisualConfig): string {
  return JSON.stringify({
    name: config.name.trim(),
    description: config.description.trim(),
    prompt: config.prompt.trim(),
    defaultModelId: config.defaultModelId ?? null,
    category: config.category?.trim() || undefined,
    referenceMode: config.referenceMode ?? 'primary',
    allowBatch: Boolean(config.allowBatch),
    creditsPerImage: config.creditsPerImage?.trim() || undefined,
    options: (config.options ?? []).map((o) => ({
      id: o.id,
      label: o.label.trim(),
      prompt: o.prompt.trim(),
    })),
  });
}

async function uploadCover(
  id: string,
  slot: VisualCoverSlot,
  revision: number,
  file: File,
): Promise<AdminVisualTemplate[]> {
  const form = new FormData();
  form.append('revision', String(revision));
  form.append('file', file);
  const res = await fetch(`/api/v1/admin/visual-factory/templates/${id}/covers/${slot}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'x-csrf-token': await getCsrfToken() },
    body: form,
  });
  const text = await res.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const msg =
      payload && typeof payload === 'object' && 'message' in payload
        ? String((payload as { message: unknown }).message)
        : `卡面上传失败（${res.status}）`;
    throw new Error(msg);
  }
  return payload as AdminVisualTemplate[];
}

export function VisualFactoryPage({ initialVideo = false }: { initialVideo?: boolean }) {
  const [templates, setTemplates] = useState<AdminVisualTemplate[]>([]);
  const [models, setModels] = useState<PlatformModelView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [sceneFilter, setSceneFilter] = useState<TemplateSection>(initialVideo ? 'video' : 'room');
  const [selectedVideoId, setSelectedVideoId] = useState<VideoToolId>('prompt');
  const showingVideo = sceneFilter === 'video';
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [form, setForm] = useState<VisualConfig | null>(null);
  const [baselineSerialized, setBaselineSerialized] = useState('');
  const [comparePosition, setComparePosition] = useState(50);
  const [previewPrompt, setPreviewPrompt] = useState('');
  const [disclaimer, setDisclaimer] = useState<VisualDisclaimer | null>(null);
  const [disclaimerError, setDisclaimerError] = useState('');
  const disclaimerTooLong = Boolean(
    disclaimer?.enabled && disclaimer.text.length > visualDisclaimerMaxLength,
  );
  const disclaimerNeedsText = Boolean(disclaimer?.enabled && !disclaimer.text.trim());

  const [createOpen, setCreateOpen] = useState(false);
  const [createScene, setCreateScene] = useState<Exclude<VisualScene, 'free'>>('room');
  const [createCategory, setCreateCategory] = useState('');
  const [createName, setCreateName] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [createPrice, setCreatePrice] = useState('6.00');
  const [createMode, setCreateMode] = useState<'primary' | 'compose'>('primary');
  const [createPrompt, setCreatePrompt] = useState('');
  const [createBeforeFile, setCreateBeforeFile] = useState<File | null>(null);
  const [createAfterFile, setCreateAfterFile] = useState<File | null>(null);
  const [createError, setCreateError] = useState('');

  function categoryListForScene(list: AdminVisualTemplate[], scene: VisualScene) {
    const counts = new Map<string, number>();
    for (const t of list) {
      if (t.scene !== scene) continue;
      const cat = visualCategoryName(t.scene, visualDisplayConfig(t)?.category);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([category, count]) => ({ category, count }));
  }

  async function loadAll(preferId?: string) {
    setLoading(true);
    setError('');
    try {
      const [list, modelList] = await Promise.all([
        api<AdminVisualTemplate[]>('/admin/visual-factory/templates'),
        api<PlatformModelView[]>('/admin/models'),
      ]);
      setTemplates(list);
      setModels(modelList);
      if (sceneFilter === 'video') return;
      const cats = categoryListForScene(list, sceneFilter);
      const activeCat = cats.some((c) => c.category === categoryFilter)
        ? categoryFilter
        : (cats[0]?.category ?? '');
      if (activeCat !== categoryFilter) setCategoryFilter(activeCat);
      const firstInCat = list.find(
        (t) =>
          t.scene === sceneFilter &&
          visualCategoryName(t.scene, visualDisplayConfig(t)?.category) === activeCat,
      );
      const nextId =
        (preferId && list.some((t) => t.id === preferId) && preferId) ||
        (selectedId && list.some((t) => t.id === selectedId) && selectedId) ||
        firstInCat?.id ||
        list[0]?.id ||
        null;
      setSelectedId(nextId);
      const target = list.find((t) => t.id === nextId);
      if (target) {
        const cfg = editableConfigOf(target);
        setForm(cfg);
        setBaselineSerialized(serializeConfig(cfg));
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const selected = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? null,
    [templates, selectedId],
  );

  function syncSelection(nextTemplates: AdminVisualTemplate[], nextId: string | null) {
    setTemplates(nextTemplates);
    const id =
      nextId && nextTemplates.some((t) => t.id === nextId)
        ? nextId
        : (nextTemplates[0]?.id ?? null);
    setSelectedId(id);
    const target = nextTemplates.find((t) => t.id === id);
    if (target) {
      const cfg = editableConfigOf(target);
      setForm(cfg);
      setBaselineSerialized(serializeConfig(cfg));
      setPreviewPrompt('');
    } else {
      setForm(null);
      setBaselineSerialized('');
    }
  }

  function selectCard(item: AdminVisualTemplate) {
    setSelectedId(item.id);
    const cfg = editableConfigOf(item);
    setForm(cfg);
    setBaselineSerialized(serializeConfig(cfg));
    setPreviewPrompt('');
    setError('');
  }

  const categoryCounts = useMemo(
    () => (sceneFilter === 'video' ? [] : categoryListForScene(templates, sceneFilter)),
    [templates, sceneFilter],
  );

  const effectiveCategory = useMemo(() => {
    if (sceneFilter === 'free') return '';
    return categoryCounts.some((c) => c.category === categoryFilter)
      ? categoryFilter
      : (categoryCounts[0]?.category ?? '');
  }, [sceneFilter, categoryCounts, categoryFilter]);

  const clusterItems = useMemo(() => {
    if (sceneFilter === 'free' || sceneFilter === 'video') return [];
    const term = search.trim().toLowerCase();
    return templates.filter((t) => {
      if (t.scene !== sceneFilter) return false;
      const cfg = visualDisplayConfig(t);
      const cat = visualCategoryName(t.scene, cfg?.category);
      if (effectiveCategory && cat !== effectiveCategory) return false;
      if (!term) return true;
      return `${cfg?.name ?? ''} ${cfg?.description ?? ''} ${t.key}`.toLowerCase().includes(term);
    });
  }, [templates, sceneFilter, effectiveCategory, search]);

  function handleSceneChange(nextScene: TemplateSection) {
    setSceneFilter(nextScene);
    setSearch('');
    if (nextScene === 'free' || nextScene === 'video') {
      setCategoryFilter('');
      return;
    }
    const cats = categoryListForScene(templates, nextScene);
    const nextCat = cats[0]?.category ?? '';
    setCategoryFilter(nextCat);
    const first = templates.find(
      (t) =>
        t.scene === nextScene &&
        visualCategoryName(t.scene, visualDisplayConfig(t)?.category) === nextCat,
    );
    if (first) selectCard(first);
  }

  function handleCategoryChange(nextCategory: string) {
    setCategoryFilter(nextCategory);
    setSearch('');
    const first = templates.find(
      (t) =>
        t.scene === sceneFilter &&
        visualCategoryName(t.scene, visualDisplayConfig(t)?.category) === nextCategory,
    );
    if (first) selectCard(first);
  }

  const dirty = Boolean(form && serializeConfig(form) !== baselineSerialized);

  const sameClusterNeighbors = useMemo(() => {
    if (!selected) return { prev: null, next: null };
    const cfg = visualDisplayConfig(selected);
    const group = visualCategoryName(selected.scene, cfg?.category);
    const siblings = templates.filter((t) => {
      if (t.scene !== selected.scene) return false;
      const c = visualDisplayConfig(t);
      return visualCategoryName(t.scene, c?.category) === group;
    });
    const idx = siblings.findIndex((t) => t.id === selected.id);
    return {
      prev: idx > 0 ? siblings[idx - 1]! : null,
      next: idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1]! : null,
    };
  }, [templates, selected]);

  function buildCleanConfig(input: VisualConfig): VisualConfig {
    return {
      name: input.name.trim(),
      description: input.description.trim(),
      prompt: input.prompt.trim(),
      defaultModelId: input.defaultModelId || null,
      ...(input.category?.trim() ? { category: input.category.trim() } : {}),
      referenceMode: input.referenceMode ?? 'primary',
      allowBatch: input.referenceMode === 'compose' ? false : Boolean(input.allowBatch),
      creditsPerImage: input.creditsPerImage?.trim() || '6.00',
      options: (input.options ?? [])
        .filter((o) => o.label.trim() || o.prompt.trim())
        .map((o) => ({ id: o.id, label: o.label.trim(), prompt: o.prompt.trim() })),
    };
  }

  async function saveDraft() {
    if (!selected || !form) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<AdminVisualTemplate[]>(
        `/admin/visual-factory/templates/${selected.id}/versions`,
        'POST',
        {
          revision: selected.revision,
          config: buildCleanConfig(form),
        },
      );
      toast.success('草稿已保存，发布后对新创作生效');
      syncSelection(next, selected.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function publishDraft() {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<AdminVisualTemplate[]>(
        `/admin/visual-factory/templates/${selected.id}/publish`,
        'POST',
        { revision: selected.revision },
      );
      toast.success('卡片配置已发布');
      syncSelection(next, selected.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(enabled: boolean) {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<AdminVisualTemplate[]>(
        `/admin/visual-factory/templates/${selected.id}`,
        'PATCH',
        { revision: selected.revision, enabled, sort: selected.sort },
      );
      toast.success(enabled ? '模板已启用' : '模板已停用');
      syncSelection(next, selected.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveDisclaimer() {
    if (!selected || !disclaimer || busy || disclaimerTooLong || disclaimerNeedsText) return;
    setBusy(true);
    setDisclaimerError('');
    try {
      const next = await api<AdminVisualTemplate[]>(
        `/admin/visual-factory/templates/${selected.id}/disclaimer`,
        'PATCH',
        {
          revision: selected.revision,
          disclaimer: disclaimer.enabled ? disclaimer : { enabled: false },
        },
      );
      setTemplates(next);
      setDisclaimer(null);
      toast.success(disclaimer.enabled ? '免责说明已保存' : '免责说明已关闭');
    } catch (e) {
      setDisclaimerError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function reorder(target: AdminVisualTemplate) {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<AdminVisualTemplate[]>(
        `/admin/visual-factory/templates/${selected.id}/reorder`,
        'POST',
        {
          revision: selected.revision,
          targetId: target.id,
          targetRevision: target.revision,
        },
      );
      toast.success('卡片排序已调整');
      syncSelection(next, selected.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleCoverUpload(slot: VisualCoverSlot, file: File) {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const next = await uploadCover(selected.id, slot, selected.revision, file);
      toast.success(slot === 'before' ? '修前示例图已更新' : '修后示例图已更新');
      syncSelection(next, selected.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleCoverClear(slot: VisualCoverSlot) {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<AdminVisualTemplate[]>(
        `/admin/visual-factory/templates/${selected.id}/covers/${slot}?revision=${selected.revision}`,
        'DELETE',
      );
      toast.success('已清除自定义示例图');
      syncSelection(next, selected.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function runPreview() {
    if (!selected || !form) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ prompt: string }>('/admin/visual-factory/templates/preview', 'POST', {
        scene: selected.scene,
        config: buildCleanConfig(form),
      });
      setPreviewPrompt(res.prompt);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  function addOption() {
    if (!form) return;
    const item: VisualOption = { id: crypto.randomUUID(), label: '', prompt: '' };
    setForm({ ...form, options: [...(form.options ?? []), item] });
  }

  function updateOption(id: string, patch: Partial<VisualOption>) {
    if (!form) return;
    setForm({
      ...form,
      options: (form.options ?? []).map((o) => (o.id === id ? { ...o, ...patch } : o)),
    });
  }

  function removeOption(id: string) {
    if (!form) return;
    setForm({
      ...form,
      options: (form.options ?? []).filter((o) => o.id !== id),
    });
  }

  function openCreateModal() {
    setCreateError('');
    setCreateScene(sceneFilter === 'free' || sceneFilter === 'video' ? 'room' : sceneFilter);
    setCreateCategory('');
    setCreateName('');
    setCreateDesc('');
    setCreatePrice('6.00');
    setCreateMode('primary');
    setCreatePrompt('');
    setCreateBeforeFile(null);
    setCreateAfterFile(null);
    setCreateOpen(true);
  }

  async function createCard() {
    if (!createBeforeFile || !createAfterFile) {
      setCreateError('请上传修前和修后两张示例图');
      return;
    }
    setBusy(true);
    setCreateError('');
    try {
      const id = crypto.randomUUID();
      const targetCategory = createCategory.trim() || visualCategoryName(createScene);
      const createdList = await api<AdminVisualTemplate[]>(
        '/admin/visual-factory/templates',
        'POST',
        {
          id,
          scene: createScene,
          config: {
            name: createName.trim(),
            description: createDesc.trim(),
            prompt: createPrompt.trim(),
            defaultModelId: null,
            category: targetCategory,
            referenceMode: createMode,
            allowBatch: false,
            creditsPerImage: createPrice.trim() || '6.00',
            options: [],
          },
        },
      );
      const rev1 = createdList.find((t) => t.id === id)?.revision ?? 1;
      const afterBefore = await uploadCover(id, 'before', rev1, createBeforeFile);
      const rev2 = afterBefore.find((t) => t.id === id)?.revision ?? rev1 + 1;
      const finalList = await uploadCover(id, 'after', rev2, createAfterFile);

      toast.success('卡片草稿与两张示例图已保存，发布后启用');
      setCreateOpen(false);
      setSceneFilter(createScene);
      setCategoryFilter(targetCategory);
      setSearch('');
      syncSelection(finalList, id);
    } catch (e) {
      setCreateError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const imageModels = models.filter((m) => m.kind === 'image-generation');
  const videoSearch = search.trim().toLowerCase();
  const visibleVideoIds = videoToolIds.filter((id) => {
    const { name, description } = videoTools[id];
    return `${name} ${description}`.toLowerCase().includes(videoSearch);
  });
  const beforeUrl = selected?.covers.before ?? null;
  const afterUrl = selected?.covers.after ?? null;

  return (
    <PageShell
      title="创作模板"
      description="管理视图工厂的图片与视频动作卡片。"
      actions={
        !showingVideo && (
          <Button type="primary" icon={<Icon name="plus" size={14} />} onClick={openCreateModal}>
            新建卡片
          </Button>
        )
      }
    >
      {loading && !templates.length ? (
        <div className="module-loading">
          <Spin />
          <span>正在加载创作模板…</span>
        </div>
      ) : (
        <div className="visual-admin-layout">
          <Card
            className="visual-template-sidebar"
            size="small"
            title={`动作卡片列表（${templates.length + videoToolIds.length}）`}
          >
            <div className="visual-template-filters">
              <div className="vf-filter-item">
                <label htmlFor="vf-filter-scene">筛选板块</label>
                <Select
                  id="vf-filter-scene"
                  value={sceneFilter}
                  options={[
                    ...visualPlatformScenes.map((s) => ({
                      value: s.id,
                      label: `${s.name}（${templates.filter((t) => t.scene === s.id).length}）`,
                    })),
                    { value: 'free', label: '自由创作' },
                    { value: 'video', label: `视频生成（${videoToolIds.length}）` },
                  ]}
                  onChange={handleSceneChange}
                />
              </div>
              {sceneFilter !== 'free' && (
                <>
                  {!showingVideo && (
                    <div className="vf-filter-item">
                      <label htmlFor="vf-filter-category">筛选分类</label>
                      <Select
                        id="vf-filter-category"
                        value={effectiveCategory}
                        options={categoryCounts.map((c) => ({
                          value: c.category,
                          label: `${c.category}（${c.count}）`,
                        }))}
                        onChange={handleCategoryChange}
                      />
                    </div>
                  )}
                  <label>
                    <span>{showingVideo ? '搜索视频卡片' : '搜索当前分类卡片'}</span>
                    <Input
                      type="search"
                      aria-label={showingVideo ? '搜索视频卡片' : '搜索当前分类卡片'}
                      placeholder="输入卡片名称…"
                      prefix={<Icon name="search" size={14} />}
                      allowClear
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>

            {sceneFilter === 'free' ? (
              <p className="settings-note">
                自由创作卡片由用户自主保存和管理，平台仅按右侧统一定价单张计费。
              </p>
            ) : showingVideo ? (
              visibleVideoIds.length ? (
                <div className="visual-template-groups">
                  <div className="visual-template-cluster">
                    <h4>视频生成</h4>
                    <div className="visual-template-list">
                      {visibleVideoIds.map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={`visual-template-item${id === selectedVideoId ? ' selected' : ''}`}
                          aria-pressed={id === selectedVideoId}
                          onClick={() => setSelectedVideoId(id)}
                        >
                          <span className="visual-template-item-main">
                            <span className="visual-template-thumb" aria-hidden="true">
                              <Icon name="template" size={14} />
                            </span>
                            <span className="visual-template-meta">
                              <strong>{videoTools[id].name}</strong>
                              <small>{videoTools[id].durations.join(' / ')} 秒</small>
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div role="status" className="settings-note">
                  没有匹配的视频卡片
                </div>
              )
            ) : clusterItems.length === 0 ? (
              <div role="status" className="settings-note">
                当前分类没有匹配的卡片
              </div>
            ) : (
              <div className="visual-template-groups">
                <div className="visual-template-cluster">
                  <h4>{effectiveCategory}</h4>
                  <div className="visual-template-list">
                    {clusterItems.map((item) => {
                      const cfg = visualDisplayConfig(item);
                      const thumbUrl = item.covers.after ?? item.covers.before;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`visual-template-item${selectedId === item.id ? ' selected' : ''}${item.enabled ? '' : ' off'}`}
                          onClick={() => selectCard(item)}
                        >
                          <span className="visual-template-item-main">
                            <span className="visual-template-thumb" aria-hidden="true">
                              {thumbUrl ? (
                                <img src={thumbUrl} alt="" />
                              ) : (
                                <Icon name="image" size={14} />
                              )}
                            </span>
                            <span className="visual-template-meta">
                              <strong>{cfg?.name ?? item.key}</strong>
                              <small>{cfg?.creditsPerImage ?? '6.00'} 积分</small>
                            </span>
                          </span>
                          <span className="visual-template-badges">
                            <StatusBadge tone={item.enabled ? 'success' : 'neutral'}>
                              {item.enabled ? '已启用' : '已停用'}
                            </StatusBadge>
                            {item.draft && <StatusBadge tone="warning">草稿</StatusBadge>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </Card>

          <Space direction="vertical" size={16} className="module-stack">
            {error && <Alert type="error" showIcon message={error} />}

            {showingVideo ? (
              <VideoToolEditor toolId={selectedVideoId} />
            ) : sceneFilter === 'free' ? (
              <FreeCreationPricing />
            ) : !selected || !form ? (
              <Card>
                <Empty description="请在左侧选择一张动作卡片进行编辑" />
              </Card>
            ) : (
              <>
                <Card
                  title={form.name || selected.key}
                  extra={
                    <Space wrap size={8}>
                      <span className="settings-note">显示顺序</span>
                      <Button
                        size="small"
                        disabled={busy || !sameClusterNeighbors.prev}
                        onClick={() =>
                          sameClusterNeighbors.prev && void reorder(sameClusterNeighbors.prev)
                        }
                      >
                        上移
                      </Button>
                      <Button
                        size="small"
                        disabled={busy || !sameClusterNeighbors.next}
                        onClick={() =>
                          sameClusterNeighbors.next && void reorder(sameClusterNeighbors.next)
                        }
                      >
                        下移
                      </Button>
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() => {
                          setDisclaimerError('');
                          setDisclaimer(selected.disclaimer);
                        }}
                      >
                        免责说明
                      </Button>
                      <Switch
                        aria-label="启用此卡片"
                        checked={selected.enabled}
                        disabled={busy}
                        checkedChildren="已启用"
                        unCheckedChildren="已停用"
                        onChange={(checked) => void toggleEnabled(checked)}
                      />
                    </Space>
                  }
                >
                  {(beforeUrl || afterUrl) && (
                    <div style={{ marginBottom: 14 }}>
                      <div className="visual-cover-compare-stage">
                        <div className="visual-cover-compare-after">
                          {afterUrl ? (
                            <img src={afterUrl} alt="修后示例图预览" />
                          ) : (
                            <div className="visual-cover-frame">未上传修后图</div>
                          )}
                        </div>
                        <div
                          className="visual-cover-compare-before"
                          style={{ clipPath: `inset(0 ${100 - comparePosition}% 0 0)` }}
                        >
                          {beforeUrl ? (
                            <img src={beforeUrl} alt="修前示例图预览" />
                          ) : (
                            <div className="visual-cover-frame">未上传修前图</div>
                          )}
                        </div>
                        <div
                          className="visual-cover-compare-divider"
                          style={{ left: `${comparePosition}%` }}
                          aria-hidden="true"
                        />
                        <span className="visual-cover-compare-tag is-left">修前</span>
                        <span className="visual-cover-compare-tag is-right">修后</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={comparePosition}
                        aria-label="修前后对比滑块"
                        className="visual-cover-slider"
                        onChange={(e) => setComparePosition(Number(e.target.value))}
                      />
                    </div>
                  )}

                  <div className="visual-cover-grid" style={{ marginBottom: 16 }}>
                    <div className="visual-cover-slot">
                      <Space style={{ justifyContent: 'space-between' }}>
                        <h4>修前卡面示例图</h4>
                        {beforeUrl && (
                          <Button
                            size="small"
                            type="link"
                            disabled={busy}
                            onClick={() => void handleCoverClear('before')}
                          >
                            清除
                          </Button>
                        )}
                      </Space>
                      <div className="visual-cover-frame">
                        {beforeUrl ? <img src={beforeUrl} alt="修前卡面图" /> : '使用默认内置图'}
                      </div>
                      <MediaDropzone
                        ariaLabel="上传修前卡面图"
                        title="点击或拖拽替换修前图"
                        disabled={busy}
                        onFile={(file) => void handleCoverUpload('before', file)}
                      />
                    </div>

                    <div className="visual-cover-slot">
                      <Space style={{ justifyContent: 'space-between' }}>
                        <h4>修后卡面示例图</h4>
                        {afterUrl && (
                          <Button
                            size="small"
                            type="link"
                            disabled={busy}
                            onClick={() => void handleCoverClear('after')}
                          >
                            清除
                          </Button>
                        )}
                      </Space>
                      <div className="visual-cover-frame">
                        {afterUrl ? <img src={afterUrl} alt="修后卡面图" /> : '使用默认内置图'}
                      </div>
                      <MediaDropzone
                        ariaLabel="上传修后卡面图"
                        title="点击或拖拽替换修后图"
                        disabled={busy}
                        onFile={(file) => void handleCoverUpload('after', file)}
                      />
                    </div>
                  </div>

                  <Form layout="vertical" component="div">
                    <div className="form-grid">
                      <Form.Item label="卡片名称" required>
                        <Input
                          aria-label="卡片名称"
                          maxLength={80}
                          value={form.name}
                          disabled={busy}
                          onChange={(e) => setForm({ ...form, name: e.target.value })}
                        />
                      </Form.Item>
                      <Form.Item label="所属分类">
                        <Input
                          aria-label="所属分类"
                          maxLength={20}
                          placeholder={visualCategoryName(selected.scene)}
                          value={form.category ?? ''}
                          disabled={busy}
                          onChange={(e) => setForm({ ...form, category: e.target.value })}
                        />
                      </Form.Item>
                      <Form.Item label="参考图使用方式" htmlFor="vf-edit-reference-mode">
                        <Select
                          id="vf-edit-reference-mode"
                          value={form.referenceMode ?? 'primary'}
                          disabled={busy || selected.key === 'food-plate'}
                          options={[
                            { value: 'primary', label: '首图基准（以第一张为主体）' },
                            { value: 'compose', label: '多图合成（至少 2 张参考图）' },
                            ...(selected.key === 'food-plate'
                              ? [{ value: 'tableware', label: '菜品+餐具双口上传' }]
                              : []),
                          ]}
                          onChange={(referenceMode) =>
                            setForm({
                              ...form,
                              referenceMode,
                              allowBatch:
                                referenceMode === 'compose' ? false : Boolean(form.allowBatch),
                            })
                          }
                        />
                      </Form.Item>
                      <Form.Item label="单张积分价格" required>
                        <Input
                          aria-label="单张积分价格"
                          value={form.creditsPerImage ?? '6.00'}
                          disabled={busy}
                          onChange={(e) => setForm({ ...form, creditsPerImage: e.target.value })}
                        />
                      </Form.Item>
                      <Form.Item
                        label="默认绑定模型（留空使用全平台图片模型）"
                        htmlFor="vf-edit-default-model"
                      >
                        <Select
                          id="vf-edit-default-model"
                          allowClear
                          placeholder="跟随全平台默认图片模型"
                          value={form.defaultModelId ?? undefined}
                          disabled={busy}
                          options={imageModels.map((m) => ({ value: m.id, label: m.name }))}
                          onChange={(v) => setForm({ ...form, defaultModelId: v ?? null })}
                        />
                      </Form.Item>
                      <Form.Item label="允许批量修图">
                        <Switch
                          aria-label="允许批量修图"
                          checked={Boolean(form.allowBatch)}
                          disabled={busy || form.referenceMode === 'compose'}
                          onChange={(allowBatch) => setForm({ ...form, allowBatch })}
                        />
                      </Form.Item>
                    </div>

                    <Form.Item label="功能介绍">
                      <Input
                        aria-label="功能介绍"
                        maxLength={200}
                        value={form.description}
                        disabled={busy}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                      />
                    </Form.Item>

                    <Form.Item label="卡片提示词" required>
                      <Input.TextArea
                        aria-label="卡片提示词"
                        rows={4}
                        value={form.prompt}
                        disabled={busy}
                        onChange={(e) => setForm({ ...form, prompt: e.target.value })}
                      />
                    </Form.Item>

                    <div style={{ marginBottom: 16 }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 8,
                        }}
                      >
                        <strong>可选要求开关（{(form.options ?? []).length} / 20）</strong>
                        <Button
                          size="small"
                          disabled={busy || (form.options?.length ?? 0) >= 20}
                          onClick={addOption}
                        >
                          添加可选要求
                        </Button>
                      </div>
                      <Space direction="vertical" size={10} className="module-stack">
                        {(form.options ?? []).map((opt) => (
                          <Card key={opt.id} size="small">
                            <Space direction="vertical" size={8} className="module-stack">
                              <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                                <Input
                                  aria-label="按钮名称"
                                  placeholder="按钮名称（如：保留原招牌文字）"
                                  maxLength={60}
                                  style={{ width: 260 }}
                                  value={opt.label}
                                  disabled={busy}
                                  onChange={(e) => updateOption(opt.id, { label: e.target.value })}
                                />
                                <Button
                                  size="small"
                                  danger
                                  disabled={busy}
                                  onClick={() => removeOption(opt.id)}
                                >
                                  删除
                                </Button>
                              </Space>
                              <Input.TextArea
                                aria-label="选是时的提示词"
                                rows={2}
                                maxLength={2000}
                                placeholder="选是时的提示词（如：严格保留原图门头及玻璃门上所有文字标识）"
                                value={opt.prompt}
                                disabled={busy}
                                onChange={(e) => updateOption(opt.id, { prompt: e.target.value })}
                              />
                            </Space>
                          </Card>
                        ))}
                      </Space>
                    </div>
                  </Form>

                  <Space wrap size={8}>
                    <Button disabled={busy} onClick={() => void runPreview()}>
                      预览提示词
                    </Button>
                    {dirty && (
                      <Button disabled={busy} onClick={() => selectCard(selected)}>
                        放弃修改
                      </Button>
                    )}
                    <Button
                      aria-label="保存草稿"
                      loading={busy}
                      disabled={busy}
                      onClick={() => void saveDraft()}
                    >
                      保存草稿
                    </Button>
                    <Button
                      type="primary"
                      aria-label="发布已保存草稿"
                      loading={busy}
                      disabled={busy || !selected.draft}
                      onClick={() => void publishDraft()}
                    >
                      发布已保存草稿
                    </Button>
                  </Space>

                  {previewPrompt && (
                    <div className="visual-prompt-preview">
                      <h3>组装预览</h3>
                      <pre>{previewPrompt}</pre>
                    </div>
                  )}
                </Card>
                {!selected.published && (
                  <p className="settings-note">卡片尚未发布，用户端暂不可见。</p>
                )}
              </>
            )}
          </Space>
        </div>
      )}

      <Modal
        title="免责说明"
        open={disclaimer !== null}
        onCancel={() => {
          if (!busy) setDisclaimer(null);
        }}
        onOk={() => void saveDisclaimer()}
        okText="保存"
        confirmLoading={busy}
        okButtonProps={{ disabled: disclaimerTooLong || disclaimerNeedsText }}
        cancelButtonProps={{ disabled: busy }}
      >
        {disclaimerError && (
          <Alert type="error" showIcon message={disclaimerError} style={{ marginBottom: 12 }} />
        )}
        {disclaimer && (
          <Form layout="vertical" component="div">
            <Form.Item label="启用声明" htmlFor="vf-disclaimer-enabled">
              <Switch
                id="vf-disclaimer-enabled"
                checked={disclaimer.enabled}
                disabled={busy}
                onChange={(enabled) =>
                  setDisclaimer((current) => current && { ...current, enabled })
                }
              />
            </Form.Item>
            {disclaimer.enabled && (
              <Form.Item
                label="声明正文"
                required
                help={
                  disclaimerNeedsText
                    ? '启用时须填写正文。要隐藏声明，请关闭「启用声明」后保存。'
                    : undefined
                }
                validateStatus={disclaimerNeedsText ? 'warning' : undefined}
              >
                <DisclaimerEditor
                  disabled={busy}
                  value={disclaimer.text}
                  onChange={(text) => setDisclaimer((current) => current && { ...current, text })}
                />
              </Form.Item>
            )}
            {disclaimerTooLong && (
              <Alert type="error" showIcon message="声明正文过长，请缩短文字或减少加粗片段。" />
            )}
            {!disclaimerNeedsText && (
              <p className="settings-note">
                {disclaimer.enabled
                  ? '保存后，用户刷新创作页面即可看到最新设置。'
                  : '保存后会隐藏声明，并保留上次保存的正文。'}
              </p>
            )}
          </Form>
        )}
      </Modal>

      <Modal
        title="新建动作卡片"
        open={createOpen}
        width={680}
        onCancel={() => {
          if (!busy) setCreateOpen(false);
        }}
        onOk={() => void createCard()}
        okText="创建草稿"
        confirmLoading={busy}
        destroyOnHidden
      >
        {createError && (
          <Alert type="error" showIcon message={createError} style={{ marginBottom: 12 }} />
        )}
        <Form layout="vertical" component="div">
          <div className="form-grid">
            <Form.Item label="场景" htmlFor="vf-create-scene">
              <Select
                id="vf-create-scene"
                value={createScene}
                disabled={busy}
                options={visualPlatformScenes.map((s) => ({ value: s.id, label: s.name }))}
                onChange={(v) => setCreateScene(v)}
              />
            </Form.Item>
            <Form.Item label="板块">
              <Input
                aria-label="板块"
                placeholder="留空默认与场景同名"
                maxLength={20}
                value={createCategory}
                disabled={busy}
                onChange={(e) => setCreateCategory(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="卡片名称" required>
              <Input
                aria-label="卡片名称"
                maxLength={80}
                value={createName}
                disabled={busy}
                onChange={(e) => setCreateName(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="单张积分价格" required>
              <Input
                aria-label="单张积分价格"
                value={createPrice}
                disabled={busy}
                onChange={(e) => setCreatePrice(e.target.value)}
              />
            </Form.Item>
          </div>
          <Form.Item label="参考图使用方式" htmlFor="vf-create-reference-mode">
            <Select
              id="vf-create-reference-mode"
              value={createMode}
              disabled={busy}
              options={[
                { value: 'primary', label: '首图基准' },
                { value: 'compose', label: '多图合成（至少 2 张参考图）' },
              ]}
              onChange={(v) => setCreateMode(v)}
            />
          </Form.Item>
          <Form.Item label="卡片功能描述">
            <Input
              aria-label="卡片功能描述"
              maxLength={200}
              value={createDesc}
              disabled={busy}
              onChange={(e) => setCreateDesc(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="卡片提示词" required>
            <Input.TextArea
              aria-label="卡片提示词"
              rows={3}
              value={createPrompt}
              disabled={busy}
              onChange={(e) => setCreatePrompt(e.target.value)}
            />
          </Form.Item>
          <div className="visual-cover-grid">
            <div className="visual-cover-slot">
              <h4>修前示例图（必传）</h4>
              <MediaDropzone
                ariaLabel="新卡片修前示例图"
                title="点击或拖拽上传修前示例图"
                fileName={createBeforeFile?.name}
                disabled={busy}
                onFile={setCreateBeforeFile}
              />
            </div>
            <div className="visual-cover-slot">
              <h4>修后示例图（必传）</h4>
              <MediaDropzone
                ariaLabel="新卡片修后示例图"
                title="点击或拖拽上传修后示例图"
                fileName={createAfterFile?.name}
                disabled={busy}
                onFile={setCreateAfterFile}
              />
            </div>
          </div>
        </Form>
      </Modal>
    </PageShell>
  );
}
