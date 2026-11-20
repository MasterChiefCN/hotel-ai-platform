'use client';
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentTaskView, SearchSource } from '../../../../../packages/contracts/src/agent';
import type {
  OtaResultLink,
  TaskPlan,
} from '../../../../../packages/contracts/src/agent-capabilities';
import { messageOf } from '../../../../../packages/client/src';
import { BrandMark, Icon, date } from '../../ui';
import DownloadImageButton from '../../download-image-button';
import RichText from './rich-text';

export type Artifact = AgentTaskView['artifacts'][number];
export type StudioTab = 'doc' | 'visual' | 'context';
const tabOrder: Record<StudioTab, number> = { doc: 0, visual: 1, context: 2 };

export interface DeliverableDoc {
  id: string;
  runId: string | null;
  title: string;
  content: string;
  createdAt: string;
  version: number;
}

const IGNORED_ASSISTANT_NOTICE = '酒店资料或偏好已更新。请先补全基础设置，再发送新的要求继续。';

function extractDocTitle(content: string, version: number): string {
  const heading = /^\s*#{1,6}\s+(.+)$/m.exec(content);
  if (heading?.[1]) {
    const clean = heading[1].replace(/[*`]/g, '').trim();
    if (clean) return clean.length > 28 ? clean.slice(0, 27) + '…' : clean;
  }
  const section = /^\s*[一二三四五六七八九十]+[、.．]\s*(.+)$/m.exec(content);
  if (section?.[1]) {
    const clean = section[1].replace(/[*`]/g, '').trim();
    if (clean) return clean.length > 28 ? clean.slice(0, 27) + '…' : clean;
  }
  const firstLine = content
    .replace(/[#*`>-]/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .find(Boolean);
  if (firstLine) return firstLine.length > 26 ? firstLine.slice(0, 25) + '…' : firstLine;
  return '交付方案 V' + version;
}

export function extractDeliverableDocs(messages: AgentTaskView['messages']): DeliverableDoc[] {
  const assistantMessages = messages.filter(
    (m) =>
      m.role !== 'user' &&
      m.content.trim().length > 0 &&
      m.content.trim() !== IGNORED_ASSISTANT_NOTICE,
  );
  return assistantMessages
    .map((m, idx) => ({
      id: m.id,
      runId: m.runId,
      title: extractDocTitle(m.content, idx + 1),
      content: m.content,
      createdAt: m.createdAt,
      version: idx + 1,
    }))
    .reverse();
}

export function artifactName(a: Artifact) {
  return a.visual?.template.name ?? '原创作已删除';
}
export function artifactKey(a: Artifact) {
  return a.visualCreationId ? 'image:' + a.visualCreationId : a.id;
}
export function artifactSequence(a: Artifact) {
  return a.visual?.sequence ?? 0;
}
export function artifactGroups(artifacts: Artifact[]) {
  const groups = new Map<string, Artifact[]>();
  for (const a of artifacts) groups.set(artifactKey(a), [...(groups.get(artifactKey(a)) ?? []), a]);
  return [...groups.values()].map((versions) =>
    versions.sort((a, b) => artifactSequence(b) - artifactSequence(a)),
  );
}
export function ArtifactCard({
  artifact,
  onOpen,
}: {
  artifact: Artifact;
  onOpen(id: string): void;
}) {
  return (
    <article className="agent-artifact" data-artifact-id={artifact.id}>
      <button
        type="button"
        className="agent-artifact-card"
        onClick={() => onOpen(artifact.id)}
        aria-label={'预览：' + artifactName(artifact)}
      >
        {artifact.visual?.thumbnailUrl ? (
          <img
            src={artifact.visual.thumbnailUrl}
            alt="生成图片缩略图"
            referrerPolicy="no-referrer"
          />
        ) : (
          <span className="agent-artifact-symbol" data-kind={'visual'}>
            <BrandMark size={26} />
          </span>
        )}
        <span className="agent-artifact-meta">
          <strong>{artifactName(artifact)}</strong>
          <small>
            {artifact.visual ? '图片' : '成果不可用'}
            {artifactSequence(artifact) > 0 && ' · V' + artifactSequence(artifact)}
          </small>
        </span>
        <span className="agent-artifact-open" aria-hidden="true">
          <Icon name="arrow" size={14} />
        </span>
      </button>
    </article>
  );
}

export default function ArtifactPreview({
  artifacts,
  docs = [],
  otaResults = [],
  plan = null,
  sources = [],
  activeTab = 'visual',
  onTabChange,
  selectedDocId = '',
  onSelectDoc,
  onRefineDoc,
  onCopyDoc,
  selectedId,
  onSelect,
  onAdjust,
  onDownload,
  onClose,
}: {
  artifacts: Artifact[];
  docs?: DeliverableDoc[];
  otaResults?: OtaResultLink[];
  plan?: TaskPlan | null;
  sources?: SearchSource[];
  activeTab?: StudioTab;
  onTabChange?: (tab: StudioTab) => void;
  selectedDocId?: string;
  onSelectDoc?: (id: string) => void;
  onRefineDoc?: (doc: DeliverableDoc) => void;
  onCopyDoc?: (text: string) => void;
  selectedId: string;
  onSelect(id: string): void;
  onAdjust(a: Artifact): void;
  onDownload(id: string): Promise<void>;
  onClose(): void;
}) {
  const [otaError, setOtaError] = useState('');
  const [loadedSrc, setLoadedSrc] = useState('');
  const [slideDir, setSlideDir] = useState<'from-right' | 'from-left' | ''>('');
  const [indicator, setIndicator] = useState({ left: 0, width: 0, ready: false });
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<StudioTab, HTMLButtonElement | null>>({
    doc: null,
    visual: null,
    context: null,
  });
  const imgRef = useRef<HTMLImageElement>(null);

  const groups = artifactGroups(artifacts);
  const selected = artifacts.find((a) => a.id === selectedId) ?? groups[0]?.[0];
  const versions = selected
    ? (groups.find((g) => artifactKey(g[0]!) === artifactKey(selected)) ?? [])
    : [];
  const activeDoc = docs.find((d) => d.id === selectedDocId) ?? docs[0];
  const visualCount = groups.length + otaResults.length;
  const contextCount = (plan ? 1 : 0) + sources.length;
  const currentThumb = selected?.visual?.thumbnailUrl ?? '';

  useLayoutEffect(() => {
    const syncIndicator = () => {
      const btn = tabRefs.current[activeTab];
      if (!btn) return;
      setIndicator({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: btn.offsetWidth > 0,
      });
    };
    syncIndicator();
    const container = tabsRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(syncIndicator);
    ro.observe(container);
    return () => ro.disconnect();
  }, [activeTab, docs.length, visualCount, contextCount]);

  useEffect(() => {
    if (!currentThumb) return undefined;
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      const frame = requestAnimationFrame(() => setLoadedSrc(currentThumb));
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [currentThumb]);

  function handleTabClick(nextTab: StudioTab) {
    if (nextTab === activeTab) return;
    setSlideDir(tabOrder[nextTab] > tabOrder[activeTab] ? 'from-right' : 'from-left');
    onTabChange?.(nextTab);
  }

  return (
    <section className="agent-preview" aria-label="创作成果">
      <header className="agent-preview-heading">
        <h2>
          <Icon name="panel" size={17} />
          工作台成果
        </h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="收起成果">
          <Icon name="close" size={17} />
        </button>
      </header>
      <div className="agent-preview-tabs" ref={tabsRef} role="tablist" aria-label="工作台画布视图">
        <span
          className="agent-preview-tab-indicator"
          aria-hidden="true"
          style={{
            transform: `translateX(${indicator.left}px)`,
            width: `${indicator.width}px`,
            opacity: indicator.ready ? 1 : 0,
          }}
        />
        <button
          ref={(el) => {
            tabRefs.current.doc = el;
          }}
          type="button"
          role="tab"
          aria-selected={activeTab === 'doc'}
          className={'agent-preview-tab' + (activeTab === 'doc' ? ' active' : '')}
          onClick={() => handleTabClick('doc')}
        >
          <span>方案文档</span>
          <small>{docs.length}</small>
        </button>
        <button
          ref={(el) => {
            tabRefs.current.visual = el;
          }}
          type="button"
          role="tab"
          aria-selected={activeTab === 'visual'}
          className={'agent-preview-tab' + (activeTab === 'visual' ? ' active' : '')}
          onClick={() => handleTabClick('visual')}
        >
          <span>图片与OTA</span>
          <small>{visualCount}</small>
        </button>
        <button
          ref={(el) => {
            tabRefs.current.context = el;
          }}
          type="button"
          role="tab"
          aria-selected={activeTab === 'context'}
          className={'agent-preview-tab' + (activeTab === 'context' ? ' active' : '')}
          onClick={() => handleTabClick('context')}
        >
          <span>计划与来源</span>
          <small>{contextCount}</small>
        </button>
      </div>

      {activeTab === 'doc' && (
        <>
          {!activeDoc ? (
            <div className={'agent-preview-empty ' + slideDir}>
              <BrandMark size={40} />
              <p>生成的方案与文案将沉淀在这里，方便对照阅读与持续精修。</p>
            </div>
          ) : (
            <>
              {docs.length > 1 && (
                <div className="agent-preview-controls">
                  <div className="agent-preview-selector">
                    <label>
                      选择交付版本
                      <select value={activeDoc.id} onChange={(e) => onSelectDoc?.(e.target.value)}>
                        {docs.map((doc) => (
                          <option key={doc.id} value={doc.id}>
                            V{doc.version} · {doc.title}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              )}
              <div className={'agent-preview-content ' + slideDir} key={'doc:' + activeDoc.id}>
                <article className="agent-doc-paper">
                  <header className="agent-doc-header">
                    <div>
                      <span className="agent-doc-badge">交付方案 · V{activeDoc.version}</span>
                      <h3>{activeDoc.title}</h3>
                    </div>
                    <small>{date(activeDoc.createdAt)}</small>
                  </header>
                  <RichText text={activeDoc.content} sources={sources} />
                </article>
              </div>
              <footer className="agent-preview-actions">
                {onRefineDoc && (
                  <button type="button" className="primary" onClick={() => onRefineDoc(activeDoc)}>
                    基于此方案微调
                  </button>
                )}
                {onCopyDoc && (
                  <button
                    type="button"
                    className="outline"
                    onClick={() => onCopyDoc(activeDoc.content)}
                  >
                    复制全文
                  </button>
                )}
              </footer>
            </>
          )}
        </>
      )}

      {activeTab === 'visual' && (
        <>
          {!selected && !otaResults.length ? (
            <div className={'agent-preview-empty ' + slideDir}>
              <BrandMark size={40} />
              <p>图片与 OTA 长图成果将在生成后显示在这里。</p>
            </div>
          ) : (
            <>
              {selected && (
                <div className="agent-preview-controls">
                  <div className="agent-preview-selector">
                    <label>
                      选择成果
                      <select
                        value={artifactKey(selected)}
                        onChange={(e) => {
                          const next = groups.find(
                            (g) => artifactKey(g[0]!) === e.target.value,
                          )?.[0];
                          if (next) onSelect(next.id);
                        }}
                      >
                        {groups.map((g) => (
                          <option key={artifactKey(g[0]!)} value={artifactKey(g[0]!)}>
                            {artifactName(g[0]!)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="agent-preview-meta">
                    <span className="agent-preview-template">
                      {selected.visual?.template.name ?? '原创作已删除'}
                    </span>
                    {versions.length > 0 && artifactSequence(selected) > 0 && (
                      <label>
                        版本
                        <select
                          aria-label="成果版本"
                          value={selected.id}
                          onChange={(e) => onSelect(e.target.value)}
                        >
                          {versions.map((a) => (
                            <option key={a.id} value={a.id}>
                              V{artifactSequence(a)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              )}
              <div
                className={'agent-preview-content ' + slideDir}
                key={'visual:' + (selected?.id ?? 'ota')}
              >
                {selected && (
                  <div className="agent-image-preview">
                    {selected.visual ? (
                      <>
                        <div className="agent-image-mat">
                          {currentThumb ? (
                            <div className="agent-image-stage">
                              {loadedSrc !== currentThumb && (
                                <div className="agent-image-skeleton" aria-hidden="true" />
                              )}
                              <img
                                ref={imgRef}
                                key={currentThumb}
                                src={currentThumb}
                                alt="生成图片预览"
                                referrerPolicy="no-referrer"
                                className={loadedSrc === currentThumb ? 'is-loaded' : 'is-loading'}
                                onLoad={() => setLoadedSrc(currentThumb)}
                                onError={() => setLoadedSrc(currentThumb)}
                              />
                            </div>
                          ) : (
                            <div className="material-placeholder">
                              <BrandMark size={56} />
                              <p className="muted">图片已删除或暂不可用</p>
                            </div>
                          )}
                        </div>
                        <div className="agent-image-caption">
                          <h3>{selected.visual.template.name}</h3>
                          <span>V{selected.visual.sequence}</span>
                        </div>
                      </>
                    ) : (
                      <p className="muted">原创作已删除</p>
                    )}
                  </div>
                )}
                {otaResults.length > 0 && (
                  <div className="agent-studio-ota">
                    {otaError && <p role="alert">{otaError}</p>}
                    <h4>OTA 业务成果</h4>
                    {otaResults.map((r) => (
                      <article key={r.id} className="agent-studio-ota-card">
                        <div className="agent-studio-ota-head">
                          <strong>{r.title}</strong>
                          <span>
                            {r.status === 'SUCCEEDED'
                              ? '已完成'
                              : r.status === 'FAILED'
                                ? '未完成'
                                : '处理中'}
                          </span>
                        </div>
                        <div className="agent-studio-ota-actions">
                          <Link
                            href={`/dashboard/ota?creation=${r.creationId}&version=${r.revisionId}`}
                          >
                            查看并继续编辑 ↗
                          </Link>
                          {r.materialId && (
                            <button
                              type="button"
                              className="text-link"
                              onClick={() => {
                                setOtaError('');
                                void onDownload(r.materialId!).catch((e) =>
                                  setOtaError(messageOf(e)),
                                );
                              }}
                            >
                              下载长图
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
              {selected?.visual && (
                <footer className="agent-preview-actions">
                  <button type="button" className="primary" onClick={() => onAdjust(selected)}>
                    调整此图片
                  </button>
                  <DownloadImageButton
                    className="outline"
                    disabled={!selected.visual!.generation.assets.some((a) => a.available)}
                    download={() =>
                      onDownload(selected.visual!.generation.assets.find((a) => a.available)!.id)
                    }
                  />

                  <Link
                    className="agent-open-editor"
                    href={
                      '/dashboard/visual-factory?creation=' +
                      selected.visualCreationId +
                      '&revision=' +
                      selected.visual!.id
                    }
                  >
                    在视图工厂中打开 <Icon name="external" size={14} />
                  </Link>
                </footer>
              )}
            </>
          )}
        </>
      )}

      {activeTab === 'context' && (
        <div className={'agent-preview-content ' + slideDir} key="context">
          {!plan && !sources.length ? (
            <div className="agent-preview-empty">
              <BrandMark size={40} />
              <p>当前对话的任务计划与联网来源会同步展示在这里。</p>
            </div>
          ) : (
            <div className="agent-studio-context">
              {plan && (
                <section className="agent-studio-card">
                  <div className="agent-studio-card-head">
                    <h3>任务交付清单</h3>
                    <span>
                      {plan.items.filter((i) => i.status === 'DONE').length}/{plan.items.length}
                    </span>
                  </div>
                  <p className="agent-studio-goal">{plan.goal}</p>
                  <ol className="agent-plan-list">
                    {plan.items.map((item) => (
                      <li key={item.id} data-status={item.status}>
                        <span className={'agent-plan-badge ' + item.status}>
                          {item.status === 'DONE'
                            ? '✓ 已完成'
                            : item.status === 'DOING'
                              ? '● 进行中'
                              : '○ 待完成'}
                        </span>
                        <div className="agent-plan-item-main">
                          <strong>{item.title}</strong>
                          <small>{item.criterion}</small>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              {sources.length > 0 && (
                <section className="agent-studio-card agent-studio-sources">
                  <div className="agent-studio-card-head">
                    <h3>联网参考来源</h3>
                    <span>{sources.length} 条</span>
                  </div>
                  <ol>
                    {sources.map((s) => (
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
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
