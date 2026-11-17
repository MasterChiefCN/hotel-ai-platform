'use client';
import Link from 'next/link';
import type { AgentTaskView } from '../../../../../packages/contracts/src/agent';
import { BrandMark, Icon } from '../../ui';
import DownloadImageButton from '../../download-image-button';

export type Artifact = AgentTaskView['artifacts'][number];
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
  selectedId,
  onSelect,
  onAdjust,
  onDownload,
  onClose,
}: {
  artifacts: Artifact[];
  selectedId: string;
  onSelect(id: string): void;
  onAdjust(a: Artifact): void;
  onDownload(id: string): Promise<void>;
  onClose(): void;
}) {
  const groups = artifactGroups(artifacts);
  const selected = artifacts.find((a) => a.id === selectedId) ?? groups[0]?.[0];
  const versions = selected
    ? (groups.find((g) => artifactKey(g[0]!) === artifactKey(selected)) ?? [])
    : [];
  return (
    <section className="agent-preview" aria-label="创作成果">
      <header className="agent-preview-heading">
        <h2>
          <Icon name="panel" size={17} />
          创作成果
        </h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="收起成果">
          <Icon name="close" size={17} />
        </button>
      </header>
      {!selected ? (
        <div className="agent-preview-empty">
          <BrandMark size={40} />
          <p>成果将在生成后显示在这里。</p>
        </div>
      ) : (
        <>
          <div className="agent-preview-controls">
            <div className="agent-preview-selector">
              <label>
                选择成果
                <select
                  value={artifactKey(selected)}
                  onChange={(e) => {
                    const next = groups.find((g) => artifactKey(g[0]!) === e.target.value)?.[0];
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
          <div className="agent-preview-content" key={selected.id}>
            {selected.visual ? (
              <div className="agent-image-preview">
                <div className="agent-image-mat">
                  {selected.visual.thumbnailUrl ? (
                    <img
                      src={selected.visual.thumbnailUrl}
                      alt="生成图片预览"
                      referrerPolicy="no-referrer"
                    />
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
              </div>
            ) : (
              <p className="muted">原创作已删除</p>
            )}
          </div>
          {selected.visual && (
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
    </section>
  );
}
