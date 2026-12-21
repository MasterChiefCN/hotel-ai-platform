'use client';
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../../../../packages/client/src';
import {
  listingMaterialIds,
  listingSections,
  type ListingForm,
  type ListingOptimizationField,
  type OtaCatalog,
  type OtaCreation,
  type OtaForm,
  type OtaRevision,
} from '../../../../../packages/contracts/src/ota';
import {
  generationPhaseLabel,
  generationStatus,
  type GenerationPhase,
} from '../../../../../packages/contracts/src/generation';
import { downloadMaterial } from '../../../../../packages/client/src/download';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import DownloadImageButton from '../../download-image-button';
import Modal from '../../modal';
import { Brand, Icon, Skeleton } from '../../ui';
import { ContentTextarea } from '../content-limits';
import {
  LISTING_SECTION_HINTS,
  LISTING_STYLES,
  RENDER_ERRORS,
  listingPhotoSlots,
  sanitizeListingForm,
} from './helpers';
import ListingAdvice from './listing-advice';
import ListingPreview, { type ListingTarget } from './listing-preview';

function ResultImage({ materialId, format }: { materialId: string; format: 'jpg' | 'png' }) {
  const [url, setUrl] = useState('');
  const [missing, setMissing] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [lightbox, setLightbox] = useState(false);

  useEffect(() => {
    let active = true;
    setNaturalSize(null);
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
      {!missing && url && (
        <div className="ota-canvas-toolbar">
          <div className="ota-canvas-meta">
            <span className="ota-canvas-badge">1:1 原尺寸</span>
            {naturalSize && (
              <span className="ota-canvas-dims">
                {naturalSize.width} × {naturalSize.height} px
              </span>
            )}
          </div>
          <button type="button" className="ota-mini-btn" onClick={() => setLightbox(true)}>
            全屏预览
          </button>
        </div>
      )}

      {missing ? (
        <p>成品已删除或暂不可用，可重新排版。</p>
      ) : url ? (
        <div
          className="ota-canvas-frame"
          tabIndex={0}
          aria-label="酒店详情页长图预览，可上下滚动查看"
        >
          <img
            src={url}
            alt="酒店详情页长图成品"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
            onError={() => setMissing(true)}
          />
        </div>
      ) : (
        <Skeleton label="正在读取长图" />
      )}

      <DownloadImageButton
        className="secondary-button"
        download={() => downloadMaterial(materialId, '酒店详情页.' + format)}
      />

      {lightbox && url && (
        <Modal
          title="酒店详情页长图预览"
          className="ota-preview-modal"
          onClose={() => setLightbox(false)}
        >
          <h2>酒店详情页长图预览</h2>
          <div className="ota-preview-modal-body" tabIndex={0}>
            <img src={url} alt="酒店详情页长图放大预览" />
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function ListingStudio({
  catalog,
  form,
  setForm,
  work,
  revision,
  references,
  mobile,
  setMobile,
  busy,
  uploading,
  running,
  activeRender,
  partial,
  progress,
  limit,
  textLimit,
  instruction,
  setInstruction,
  format,
  setFormat,
  onSaveDraft,
  onAnalyze,
  onRender,
  onResumePending,
  onApplyAdvice,
  appliedAdvice,
  renderPicker,
}: {
  catalog: OtaCatalog;
  form: OtaForm;
  setForm(next: OtaForm): void;
  work?: OtaCreation;
  revision?: OtaRevision;
  references: Record<string, SelectedReference>;
  mobile: 'input' | 'output';
  setMobile(next: 'input' | 'output'): void;
  busy: boolean;
  uploading: boolean;
  running: boolean;
  activeRender: boolean;
  partial: string;
  progress?: { id: string; phase: GenerationPhase };
  limit: number;
  textLimit?: number;
  instruction: string;
  setInstruction(v: string): void;
  format: 'jpg' | 'png';
  setFormat(next: 'jpg' | 'png'): void;
  onSaveDraft(): void;
  onAnalyze(field?: ListingOptimizationField): void;
  onRender(): void;
  onResumePending(generationId: string): void;
  onApplyAdvice(listing: ListingForm, field: ListingOptimizationField | null | undefined): void;
  appliedAdvice?: {
    revisionId: string;
    listing: ListingForm;
    original?: ListingForm;
    field?: ListingOptimizationField | null;
  } | null;
  renderPicker(
    ids: string[],
    max: number,
    label: string,
    change: (ids: string[]) => void,
  ): ReactNode;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const editor = useRef<HTMLDivElement>(null);
  const [destination, setDestination] = useState<ListingTarget | null>(null);
  const [view, setView] = useState<{ key: string; preview: boolean }>();
  const listing = form.listing!;

  function locate(target: ListingTarget) {
    if (target !== 'overview' && collapsed[target]) {
      setCollapsed((prev) => ({ ...prev, [target]: false }));
    }
    setMobile('input');
    setDestination(target);
  }

  useLayoutEffect(() => {
    if (!destination) return;
    const block = editor.current?.querySelector<HTMLElement>(
      `[data-listing-editor="${destination}"]`,
    );
    block?.scrollIntoView({ block: 'start', behavior: 'instant' });
    block
      ?.querySelector<HTMLInputElement>('.ota-field-block input')
      ?.focus({ preventScroll: true });
    setDestination(null);
  }, [destination]);
  const availableStyles =
    catalog.templates.find((t) => t.scene === 'listing')?.config.styles ??
    (['business', 'couple', 'fashion'] as ListingForm['style'][]);

  function setListing(next: ListingForm) {
    const all = listingMaterialIds(next);
    const preserved = form.materialIds.filter((id) => all.includes(id));
    setForm({ ...form, listing: next, materialIds: all.length <= limit ? all : preserved });
  }

  function toggleSection(id: keyof typeof listingSections, name: string, enabled: boolean) {
    if (enabled) {
      setCollapsed((prev) => ({ ...prev, [id]: false }));
      if (listing.sections.some((s) => s.type === id)) return;
      setListing({
        ...listing,
        sections: [
          ...listing.sections,
          {
            type: id,
            title: name,
            description: '',
            highlights: [],
            materialIds: [],
          },
        ],
      });
    } else {
      setListing({
        ...listing,
        sections: listing.sections.filter((s) => s.type !== id),
      });
    }
  }

  const photoSlots = listingPhotoSlots(listing);
  const output = revision?.output;
  const rendered = revision?.renders.find((r) => r.status === 'SUCCEEDED' && r.format === format);
  const lastRender = revision?.renders[0];
  const renderError =
    lastRender?.status === 'FAILED'
      ? (RENDER_ERRORS[lastRender.errorCode ?? ''] ??
        '排版未完成，可重新提交排版；不会重新调用AI。')
      : undefined;
  const activeAdvice = output?.listing
    ? {
        listing: output.listing,
        original: revision?.form.listing,
        field: revision?.field,
        applied: false,
      }
    : appliedAdvice && revision && appliedAdvice.revisionId === revision.id && !rendered?.materialId
      ? {
          listing: appliedAdvice.listing,
          original: appliedAdvice.original,
          field: appliedAdvice.field,
          applied: true,
        }
      : null;
  const cleanedRevisionListing = revision?.form.listing
    ? sanitizeListingForm(revision.form).listing
    : undefined;
  const cleanedCurrentListing = sanitizeListingForm(form).listing;
  const listingDirty =
    !!revision && JSON.stringify(cleanedRevisionListing) !== JSON.stringify(cleanedCurrentListing);
  const enabledSections = listing.sections;
  const allCollapsed =
    enabledSections.length > 0 && enabledSections.every((s) => !!collapsed[s.type]);
  const hasOutputReady = !!(activeAdvice || rendered || revision?.formatError);
  const resultKey = rendered?.materialId ?? (activeAdvice ? revision?.id : undefined);
  const viewKey = resultKey && `${resultKey}:${listingDirty}`;
  const hasDraft = !!(
    listing.title.trim() ||
    listing.description.trim() ||
    photoSlots.length ||
    enabledSections.length
  );
  const canPreview = hasDraft && !running && !activeRender && !revision?.formatError;
  const showPreview =
    canPreview && (!viewKey || (view?.key === viewKey ? view.preview : !!rendered && listingDirty));

  return (
    <>
      <div className="ota-mobile-tabs">
        <button type="button" aria-pressed={mobile === 'input'} onClick={() => setMobile('input')}>
          输入与设置
        </button>
        <button
          type="button"
          aria-pressed={mobile === 'output'}
          onClick={() => setMobile('output')}
        >
          结果与版本
          {hasOutputReady && <span className="ota-mobile-dot" aria-hidden="true" />}
        </button>
      </div>

      <div className="ota-workspace ota-listing-workspace" data-mobile={mobile}>
        <div className="panel ota-input-panel" ref={editor}>
          <fieldset disabled={busy || running} className="ota-fields">
            <legend className="sr-only">详情页长图设置</legend>

            <div className="ota-listing-section" data-listing-editor="overview">
              <div className="ota-field-head">
                <h2 className="ota-sub-heading">1. 版式风格与酒店概览</h2>
                <span className="ota-field-hint">{LISTING_STYLES[listing.style].desc}</span>
              </div>

              <div className="ota-styles" aria-label="长图风格">
                {(Object.entries(LISTING_STYLES) as [ListingForm['style'], { name: string }][])
                  .filter(([id]) => availableStyles.includes(id))
                  .map(([id, cfg]) => (
                    <button
                      type="button"
                      className={'ota-style ' + id}
                      key={id}
                      aria-pressed={listing.style === id}
                      onClick={() => setListing({ ...listing, style: id })}
                    >
                      <span className="ota-style-preview" aria-hidden="true">
                        <i />
                        <b />
                      </span>
                      {cfg.name}
                    </button>
                  ))}
              </div>

              <div className="ota-field-block">
                <div className="ota-field-head">
                  <label htmlFor="ota-listing-title" className="ota-field-label">
                    酒店标题
                  </label>
                  <div className="ota-field-meta">
                    <span
                      className={`ota-char-count ${listing.title.length >= 22 ? 'is-near' : ''}`}
                    >
                      {listing.title.length} / 25
                    </span>
                    <button
                      type="button"
                      className="ota-inline-ai-btn"
                      disabled={!catalog.generation}
                      onClick={() => onAnalyze('title')}
                    >
                      <Icon name="bulb" size={13} />
                      AI优化
                    </button>
                  </div>
                </div>
                <input
                  id="ota-listing-title"
                  aria-label="酒店标题"
                  value={listing.title}
                  maxLength={25}
                  placeholder="填写酒店名称或核心定位（25字以内）"
                  onChange={(e) => setListing({ ...listing, title: e.target.value })}
                />
              </div>

              <div className="ota-field-block">
                <div className="ota-field-head">
                  <label htmlFor="ota-listing-desc" className="ota-field-label">
                    酒店介绍
                  </label>
                  <div className="ota-field-meta">
                    <span
                      className={`ota-char-count ${listing.description.length >= 98 ? 'is-near' : ''}`}
                    >
                      {listing.description.length} / 110
                    </span>
                    <button
                      type="button"
                      className="ota-inline-ai-btn"
                      disabled={!catalog.generation}
                      onClick={() => onAnalyze('description')}
                    >
                      <Icon name="bulb" size={13} />
                      AI优化
                    </button>
                  </div>
                </div>
                <textarea
                  id="ota-listing-desc"
                  aria-label="酒店介绍"
                  value={listing.description}
                  maxLength={110}
                  rows={3}
                  placeholder="简要描述商圈位置、建筑风格或核心房型特色"
                  onChange={(e) => setListing({ ...listing, description: e.target.value })}
                />
              </div>

              {renderPicker(listing.heroId ? [listing.heroId] : [], 1, '头图', (ids) =>
                setListing({ ...listing, heroId: ids[0] ?? null }),
              )}

              {listing.heroId && (
                <Link
                  className="text-button ota-vf-link"
                  href={
                    '/dashboard/visual-factory?scene=room&material=' +
                    encodeURIComponent(listing.heroId)
                  }
                >
                  <Icon name="grid" size={14} />
                  去视图工厂美化头图
                </Link>
              )}

              {renderPicker(listing.galleryIds, 3, '概览照片', (galleryIds) =>
                setListing({ ...listing, galleryIds }),
              )}
            </div>

            <div className="ota-listing-section">
              <div className="ota-field-head">
                <h2 className="ota-sub-heading">
                  2. 正文模块（已启用 {enabledSections.length} / 6）
                </h2>
                {enabledSections.length > 0 && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      if (!allCollapsed) {
                        enabledSections.forEach((s) => {
                          next[s.type] = true;
                        });
                      }
                      setCollapsed(next);
                    }}
                  >
                    {allCollapsed ? '全部展开' : '全部收起'}
                  </button>
                )}
              </div>
              <p className="ota-section-desc">
                按需勾选需要展示的酒店板块，未勾选的模块不会出现在长图中。
              </p>

              <div className="ota-blocks-stack">
                {(Object.entries(listingSections) as [keyof typeof listingSections, string][]).map(
                  ([id, name]) => {
                    const block = listing.sections.find((s) => s.type === id);
                    const isCollapsed = !!collapsed[id];
                    const isExpanded = !!block && !isCollapsed;
                    const update = (patch: Partial<NonNullable<typeof block>>) =>
                      setListing({
                        ...listing,
                        sections: listing.sections.map((s) =>
                          s.type === id ? { ...s, ...patch } : s,
                        ),
                      });
                    const validHighlights =
                      block?.highlights.filter((h) => h.trim().length > 0).length ?? 0;

                    return (
                      <div
                        className={`ota-listing-block ${block ? 'is-enabled' : ''} ${
                          isExpanded ? 'is-expanded' : ''
                        }`}
                        key={id}
                        data-listing-editor={block ? id : undefined}
                      >
                        <div
                          className="ota-block-header"
                          onClick={(e) => {
                            if (
                              !block &&
                              !busy &&
                              !running &&
                              !(e.target as HTMLElement).closest('label, input, button')
                            ) {
                              toggleSection(id, name, true);
                            }
                          }}
                        >
                          <div className="ota-block-top">
                            <div className="ota-block-title-group">
                              <label className="ota-checkbox">
                                <input
                                  type="checkbox"
                                  checked={!!block}
                                  onChange={(e) => toggleSection(id, name, e.target.checked)}
                                />
                                <span>{name}</span>
                              </label>
                              {!block && (
                                <span className="ota-block-hint">{LISTING_SECTION_HINTS[id]}</span>
                              )}
                            </div>
                            {block ? (
                              <div className="ota-block-actions">
                                <button
                                  type="button"
                                  className="ota-inline-ai-btn"
                                  disabled={!catalog.generation}
                                  onClick={() => onAnalyze(id)}
                                >
                                  <Icon name="bulb" size={13} />
                                  AI优化此模块
                                </button>
                                <button
                                  type="button"
                                  className="ota-collapse-btn"
                                  aria-expanded={!isCollapsed}
                                  onClick={() =>
                                    setCollapsed((prev) => ({ ...prev, [id]: !isCollapsed }))
                                  }
                                >
                                  {isCollapsed ? '展开' : '收起'}
                                </button>
                              </div>
                            ) : (
                              <span className="ota-block-idle-tag" aria-hidden="true">
                                未启用
                              </span>
                            )}
                          </div>
                          {block && (
                            <span className="ota-block-summary">
                              {block.description.trim() ? '文案已填' : '待填文案'} ·{' '}
                              {block.materialIds.length}/3 图 · {validHighlights}/3 卖点
                            </span>
                          )}
                        </div>

                        {block && !isCollapsed && (
                          <div className="ota-block-body">
                            <div className="ota-field-block">
                              <div className="ota-field-head">
                                <label htmlFor={`ota-sec-title-${id}`}>模块标题</label>
                                <span
                                  className={`ota-char-count ${
                                    block.title.length >= 22 ? 'is-near' : ''
                                  }`}
                                >
                                  {block.title.length} / 25
                                </span>
                              </div>
                              <input
                                id={`ota-sec-title-${id}`}
                                aria-label="模块标题"
                                value={block.title}
                                maxLength={25}
                                onChange={(e) => update({ title: e.target.value })}
                              />
                            </div>

                            <div className="ota-field-block">
                              <div className="ota-field-head">
                                <label htmlFor={`ota-sec-desc-${id}`}>描述</label>
                                <span
                                  className={`ota-char-count ${
                                    block.description.length >= 98 ? 'is-near' : ''
                                  }`}
                                >
                                  {block.description.length} / 110
                                </span>
                              </div>
                              <textarea
                                id={`ota-sec-desc-${id}`}
                                aria-label="描述"
                                value={block.description}
                                maxLength={110}
                                rows={3}
                                placeholder="补充该板块的体验细节、特色服务或设施亮点（110字以内）"
                                onChange={(e) => update({ description: e.target.value })}
                              />
                            </div>

                            <div className="ota-field-block">
                              <div className="ota-field-head">
                                <span id={`ota-sec-hl-${id}`} className="ota-field-label">
                                  核心卖点（最多 3 项，每项 16 字以内）
                                </span>
                              </div>
                              <div
                                className="ota-highlights-slots"
                                role="group"
                                aria-labelledby={`ota-sec-hl-${id}`}
                              >
                                {[0, 1, 2].map((slotIdx) => (
                                  <input
                                    key={slotIdx}
                                    aria-label={`${name}卖点 ${slotIdx + 1}`}
                                    placeholder={`卖点 ${slotIdx + 1}（16字内）`}
                                    maxLength={16}
                                    value={block.highlights[slotIdx] ?? ''}
                                    onChange={(e) => {
                                      const nextSlots = [0, 1, 2].map((idx) =>
                                        idx === slotIdx
                                          ? e.target.value
                                          : (block.highlights[idx] ?? ''),
                                      );
                                      while (
                                        nextSlots.length > 0 &&
                                        !nextSlots[nextSlots.length - 1]
                                      ) {
                                        nextSlots.pop();
                                      }
                                      update({ highlights: nextSlots });
                                    }}
                                  />
                                ))}
                              </div>
                            </div>

                            {renderPicker(block.materialIds, 3, name + '照片', (materialIds) =>
                              update({ materialIds }),
                            )}
                          </div>
                        )}
                      </div>
                    );
                  },
                )}
              </div>
            </div>

            <div className="ota-listing-section">
              <div className="ota-field-head">
                <h2 className="ota-sub-heading">3. 补充要求与 AI 看图范围</h2>
              </div>

              <label className="ota-label-stack">
                <span>文案补充要求</span>
                <ContentTextarea
                  aria-label="文案补充要求"
                  value={form.context}
                  maxLength={textLimit}
                  rows={3}
                  placeholder="仅填写已确认的信息。"
                  onChange={(e) => setForm({ ...form, context: e.target.value })}
                />
              </label>

              {photoSlots.length > 0 && (
                <details
                  className="ota-ai-images"
                  open={form.materialIds.length > limit || photoSlots.length > limit}
                >
                  <summary>
                    <span>
                      AI看图范围：已选{form.materialIds.length}/{limit}张
                    </span>
                    <span className="ota-field-hint">点击展开/调整识图照片</span>
                  </summary>
                  <div className="ota-ai-scope-bar">
                    <p className="muted">
                      已勾选照片参与本次AI分析；其余照片只参与排版。本次可分析的照片数量以上限提示为准。
                    </p>
                    <div className="ota-ai-scope-actions">
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          setForm({
                            ...form,
                            materialIds: photoSlots.slice(0, limit).map((s) => s.id),
                          })
                        }
                      >
                        按上限全选
                      </button>
                      <button
                        type="button"
                        className="text-button ota-muted-link"
                        onClick={() => setForm({ ...form, materialIds: [] })}
                      >
                        清空
                      </button>
                    </div>
                  </div>
                  <div className="ota-image-checks">
                    {photoSlots.map((slot, index) => {
                      const ref = references[slot.id];
                      const checked = form.materialIds.includes(slot.id);
                      const unavailable = ref?.available === false;
                      return (
                        <label
                          key={slot.id}
                          className={`ota-ai-photo-tile ${checked ? 'is-checked' : ''} ${
                            unavailable ? 'is-unavailable' : ''
                          }`}
                        >
                          <div className="ota-ai-photo-thumb">
                            {ref?.previewUrl ? (
                              <img
                                src={ref.previewUrl}
                                alt={slot.slotLabel}
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <span className="ota-ai-photo-empty">
                                <Icon name="image" size={16} />
                              </span>
                            )}
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  materialIds: e.target.checked
                                    ? [...form.materialIds, slot.id]
                                    : form.materialIds.filter((v) => v !== slot.id),
                                })
                              }
                            />
                          </div>
                          <span className="ota-ai-photo-label">
                            {unavailable
                              ? `${slot.slotLabel} (已删除)`
                              : `${slot.slotLabel} · 照片${index + 1}`}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </details>
              )}

              {form.materialIds.length > limit && (
                <p role="alert" className="ota-warning">
                  已选图片超过本次数量上限，请调整AI看图范围。
                </p>
              )}

              {work && (
                <label className="ota-label-stack">
                  <span>继续调整要求</span>
                  <ContentTextarea
                    aria-label="继续调整要求"
                    value={instruction}
                    maxLength={textLimit}
                    rows={2}
                    onChange={(e) => setInstruction(e.target.value)}
                    placeholder="描述这次希望调整的内容"
                  />
                </label>
              )}
            </div>

            <div className="ota-sticky-dock ota-listing-dock">
              <div className="ota-dock-tools">
                <button
                  type="button"
                  className="ota-ai-btn"
                  disabled={
                    busy ||
                    uploading ||
                    !catalog.generation ||
                    running ||
                    form.materialIds.length > limit
                  }
                  onClick={() => onAnalyze()}
                >
                  <Icon name="bulb" size={15} />
                  AI整体优化
                </button>
                <label className="ota-format">
                  <span>导出格式</span>
                  <select
                    aria-label="导出格式"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'jpg' | 'png')}
                  >
                    <option value="jpg">JPG</option>
                    <option value="png">PNG</option>
                  </select>
                </label>
              </div>
              <div className="ota-dock-commit">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || uploading || running}
                  onClick={onSaveDraft}
                >
                  保存文字与选图
                </button>
                <button
                  type="button"
                  className="ota-primary-btn"
                  disabled={busy || uploading || running}
                  onClick={onRender}
                >
                  生成排版
                </button>
              </div>
              <p className="ota-dock-note ota-dock-full">
                模板排版不收AI积分，成品占用素材空间；AI优化按实际用量计费。
              </p>
            </div>
          </fieldset>
        </div>

        <div className="panel ota-result-panel" aria-live={showPreview ? 'off' : 'polite'}>
          <div className="ota-line ota-result-head">
            <h2>长图与文案版本</h2>
            {viewKey && canPreview && (
              <button
                type="button"
                className="ota-mini-btn"
                onClick={() => setView({ key: viewKey, preview: !showPreview })}
              >
                {!showPreview ? '编辑预览' : rendered ? '查看成品' : '查看文案建议'}
              </button>
            )}
          </div>

          {revision?.generation && (
            <p className="ota-help">
              {generationStatus[revision.generation.status]} · 实扣{revision.generation.charged}积分
              {revision.generation.status === 'FAILED' ? ' · 失败调用不收费，可主动重新分析。' : ''}
            </p>
          )}

          {revision?.generation?.status === 'PENDING' && (
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => onResumePending(revision.generation!.id)}
            >
              继续读取原请求结果
            </button>
          )}

          {running && (
            <div className="ota-wait">
              <Icon name="refresh" />
              <div>
                <p>
                  {progress && progress.id === revision?.generation?.id
                    ? generationPhaseLabel[progress.phase]
                    : '正在读取分析结果，思考可能需要较长时间。刷新后可以继续查看原请求。'}
                </p>
                {partial && <p>已收到部分内容，正在整理结果…</p>}
              </div>
            </div>
          )}

          {revision?.formatError && (
            <div className="ota-warning">
              <p>结构化结果不可用，原文已保留。可手工整理，或主动重新分析；不会自动重新分析。</p>
              <details>
                <summary>查看原文</summary>
                <pre className="ota-text">{revision.rawText}</pre>
              </details>
            </div>
          )}

          {showPreview && (
            <>
              <p className="ota-help">
                编辑预览 · 点击对应板块可定位编辑，最终效果以排版成品为准。
              </p>
              <ListingPreview listing={listing} references={references} onLocate={locate} />
            </>
          )}

          {activeAdvice && !showPreview && (
            <ListingAdvice
              listing={activeAdvice.listing}
              original={activeAdvice.original}
              field={activeAdvice.field}
              applied={activeAdvice.applied}
              disabled={busy || running || uploading}
              onApply={() => onApplyAdvice(activeAdvice.listing, activeAdvice.field)}
            />
          )}

          {revision && (
            <div className="ota-long-result">
              {listingDirty && (!showPreview || rendered) && (
                <p role="status" className="ota-warning">
                  预览待更新：文字、选图或风格已修改，点击“生成排版”保存并更新成品。
                </p>
              )}
              {activeRender && <p role="status">正在排版，刷新后可继续查看。</p>}
              {renderError && !rendered && (
                <p role="status" className="ota-warning">
                  {renderError}
                </p>
              )}
              {!showPreview && rendered?.materialId && (
                <ResultImage
                  key={rendered.materialId}
                  materialId={rendered.materialId}
                  format={rendered.format}
                />
              )}
              {!showPreview && !rendered?.materialId && !renderError && (
                <div className="ota-empty">
                  <Brand linked={false} />
                  <p>
                    {revision.source === 'EDIT' || revision.source === 'DRAFT'
                      ? '资料已保存，点击“生成排版”查看真实成品。'
                      : '采用建议或核对左侧资料后，点击“生成排版”查看真实成品。'}
                  </p>
                </div>
              )}
            </div>
          )}

          {!revision && !showPreview && (
            <div className="ota-empty">
              <Brand linked={false} />
              <div className="ota-empty-checklist">
                <strong>长图就绪清单</strong>
                <p>填完左侧基础文案并绑定酒店实景图后，可免费保存排版或先进行 AI 润色。</p>
                <ul>
                  <li>版式风格：{LISTING_STYLES[listing.style].name}</li>
                  <li>
                    酒店标题与介绍：
                    {listing.title.trim() && listing.description.trim() ? '已填写' : '待补充'}
                  </li>
                  <li>已选酒店实景图：{photoSlots.length} 张</li>
                  <li>已启用正文模块：{enabledSections.length} / 6 个</li>
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
