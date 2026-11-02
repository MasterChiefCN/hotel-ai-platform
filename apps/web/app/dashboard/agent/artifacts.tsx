'use client';
import Link from 'next/link';
import type { AgentTaskView, SearchSource } from '../../../../../packages/contracts/src/agent';
import { operationText } from '../../../../../packages/contracts/src/operations';
import { BrandMark, Icon } from '../../ui';
import RichText from './rich-text';

export type Artifact = AgentTaskView['artifacts'][number];
export function artifactName(a: Artifact) {
  return (
    a.operation?.output?.title ??
    a.operation?.template.name ??
    a.visual?.template.name ??
    '原创作已删除'
  );
}
export function artifactKey(a: Artifact) {
  return a.operationCreationId
    ? 'copy:' + a.operationCreationId
    : a.visualCreationId
      ? 'image:' + a.visualCreationId
      : a.id;
}
export function artifactSequence(a: Artifact) {
  return a.operation?.sequence ?? a.visual?.sequence ?? 0;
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
          <span className="agent-artifact-symbol">
            {artifact.visual ? <BrandMark size={28} /> : <Icon name="document" />}
          </span>
        )}
        <span>
          <strong>{artifactName(artifact)}</strong>
          <small>
            {artifact.operation ? '文案' : artifact.visual ? '图片' : '成果不可用'}
            {artifactSequence(artifact) > 0 && ' · V' + artifactSequence(artifact)}
          </small>
        </span>
        <Icon name="external" size={15} />
      </button>
    </article>
  );
}

export default function ArtifactPreview({
  artifacts,
  sources,
  selectedId,
  onSelect,
  onAdjust,
  onCopy,
  onDownload,
  onClose,
}: {
  artifacts: Artifact[];
  sources: SearchSource[];
  selectedId: string;
  onSelect(id: string): void;
  onAdjust(a: Artifact): void;
  onCopy(text: string): void;
  onDownload(id: string): void;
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
          <Icon name="panel" size={18} />
          创作成果
        </h2>
        <button className="icon-button" onClick={onClose} aria-label="收起成果">
          <Icon name="close" size={18} />
        </button>
      </header>
      {!selected ? (
        <p className="agent-preview-empty">成果将在生成后显示在这里。</p>
      ) : (
        <>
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
            <span>
              {selected.operation?.template.name ??
                selected.visual?.template.name ??
                '原创作已删除'}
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
          <div className="agent-preview-content" key={selected.id}>
            {selected.operation ? (
              <article className="agent-document">
                <h2>{selected.operation.output?.title ?? '文案结果'}</h2>
                {selected.operation.output ? (
                  selected.operation.output.sections.map((s, i) => (
                    <section key={i}>
                      <h3>{s.heading}</h3>
                      <RichText text={s.body} sources={sources} />
                    </section>
                  ))
                ) : (
                  <RichText text={selected.operation.rawText} sources={sources} />
                )}
              </article>
            ) : selected.visual ? (
              <div className="agent-image-preview">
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
                <h3>{selected.visual.template.name}</h3>
                <p className="muted">V{selected.visual.sequence}</p>
              </div>
            ) : (
              <p className="muted">原创作已删除</p>
            )}
          </div>
          {(selected.operation || selected.visual) && (
            <footer className="agent-preview-actions">
              <button className="primary" onClick={() => onAdjust(selected)}>
                {selected.operation ? '调整此文案' : '调整此图片'}
              </button>
              {selected.operation ? (
                <button
                  className="outline"
                  onClick={() =>
                    onCopy(
                      selected.operation!.output
                        ? operationText(selected.operation!.output)
                        : selected.operation!.rawText,
                    )
                  }
                >
                  <Icon name="copy" size={16} />
                  复制文案
                </button>
              ) : (
                <button
                  className="outline"
                  disabled={!selected.visual!.generation.assets.some((a) => a.available)}
                  onClick={() => {
                    const asset = selected.visual!.generation.assets.find((a) => a.available);
                    if (asset) onDownload(asset.id);
                  }}
                >
                  下载原图
                </button>
              )}
              <Link
                className="agent-open-editor"
                href={
                  selected.operation
                    ? '/dashboard/operations?creation=' +
                      selected.operationCreationId +
                      '&revision=' +
                      selected.operation.id
                    : '/dashboard/visual-factory?creation=' +
                      selected.visualCreationId +
                      '&revision=' +
                      selected.visual!.id
                }
              >
                {selected.operation ? '在运营策划中打开' : '在视图工厂中打开'}{' '}
                <Icon name="external" size={14} />
              </Link>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
