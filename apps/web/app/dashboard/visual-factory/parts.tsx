'use client';
import { useState } from 'react';
import {
  visualScenes,
  type VisualCatalog,
  type VisualCreationView,
  type VisualRevisionView,
  type VisualSavedCard,
  type VisualScene,
  type VisualTemplateView,
} from '../../../../../packages/contracts/src/visual-factory';
import { generationStatus } from '../../../../../packages/contracts/src/generation';
import { BrandMark, date, PageHeading } from '../../ui';

type FactoryBoard = VisualScene | 'video';
const factoryBoards = [
  ...visualScenes.map((scene) => ({ ...scene, cover: '/visual-factory/' + scene.id + '.webp' })),
  {
    id: 'video' as const,
    name: '视频生成',
    description: '用酒店照片制作房型展示与亮点短片',
    tags: ['房型展示', '列表亮点'],
    cover: '/visual-factory/facade-front.webp',
  },
];

export function FactoryHeader({
  history,
  onStart,
  onHistory,
}: {
  history: boolean;
  onStart(): void;
  onHistory(): void;
}) {
  return (
    <PageHeading title="视图工厂" description="从酒店实景到营销物料，开始一次创作。">
      <div className="vf-heading-controls">
        <div className="vf-segmented-switch">
          <button type="button" className={history ? '' : 'active'} onClick={onStart}>
            开始创作
          </button>
          <button type="button" className={history ? 'active' : ''} onClick={onHistory}>
            创作记录
          </button>
        </div>
      </div>
    </PageHeading>
  );
}

/** 每一侧独立回退：后台图 → 内置动作图 → 场景图。 */
export function CoverFrame({ sources, before = false }: { sources: string[]; before?: boolean }) {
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

export function CardMedia({ card }: { card: VisualTemplateView }) {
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

export function WallCard({
  card,
  credits,
  batchAvailable,
  onOpen,
}: {
  card: VisualTemplateView;
  credits: string;
  batchAvailable: boolean;
  onOpen(): void;
}) {
  const requirement =
    card.minReferenceImages === 2
      ? '需 2 张参考图'
      : card.requiresReference
        ? '需参考图'
        : '主题直出';
  return (
    <button type="button" className="vf-scene-card" onClick={onOpen}>
      <CardMedia card={card} />
      <WallCardBody
        title={card.name}
        description={card.description}
        detail={card.category}
        badges={[
          requirement,
          !card.allowBatch ? '不支持批量' : batchAvailable ? '支持批量' : '当前套餐仅单张',
        ]}
        price={credits ? credits + ' 积分 / 张' : undefined}
      />
    </button>
  );
}

export function WallCardBody({
  title,
  description,
  detail,
  badges,
  price,
}: {
  title: string;
  description: string;
  detail: string;
  badges: string[];
  price?: string;
}) {
  return (
    <span className="vf-scene-body">
      <span className="vf-card-meta-row">
        <span className="vf-card-cat">{detail}</span>
        <span className="vf-card-badges">
          {badges.map((badge) => (
            <span className="vf-card-req" key={badge}>
              {badge}
            </span>
          ))}
        </span>
      </span>
      <strong>{title}</strong>
      <span className="muted">{description}</span>
      <span className="vf-card-footer">
        {price && <span className="vf-card-price">{price}</span>}
        <span className="vf-card-enter" aria-hidden="true">
          开始创作 →
        </span>
      </span>
    </span>
  );
}

export function SceneBento({
  catalog,
  categoriesByBoard,
  onSelect,
}: {
  catalog?: VisualCatalog;
  categoriesByBoard: ReadonlyMap<VisualScene, ReadonlySet<string>>;
  onSelect(scene: FactoryBoard): void;
}) {
  return (
    <div className="vf-scene-grid vf-bento-grid">
      {factoryBoards.map((s) => {
        const available = s.id === 'video' || !!catalog?.templates.some((t) => t.scene === s.id);
        const tags =
          s.id === 'free' || s.id === 'video'
            ? s.tags
            : Array.from(categoriesByBoard.get(s.id) ?? []);
        return (
          <button
            type="button"
            className={'vf-scene-card vf-bento-card vf-bento-' + s.id}
            key={s.id}
            disabled={!available}
            onClick={() => onSelect(s.id)}
          >
            <img src={s.cover} alt="" loading="lazy" />
            <span className="vf-bento-scrim" aria-hidden="true" />
            <span className="vf-scene-body vf-bento-body">
              {tags.length > 0 && (
                <span className="vf-bento-top">
                  <span className="vf-scene-tags">
                    {tags.map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </span>
                </span>
              )}
              <span className="vf-bento-bottom">
                <span className="vf-bento-copy">
                  <strong>{s.name}</strong>
                  <span className="muted">{s.description}</span>
                </span>
                <span className="vf-card-action" aria-hidden="true">
                  <span>
                    {s.id === 'video'
                      ? '进入模块'
                      : catalog && !available
                        ? '暂无可用模板'
                        : '进入场景'}
                  </span>
                  <span>→</span>
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function BoardHeader({
  board,
  catalog,
  boardTabs,
  shownCategory,
  onBack,
  onSelectBoard,
  onSelectCategory,
}: {
  board: FactoryBoard;
  catalog?: VisualCatalog;
  boardTabs?: string[];
  shownCategory?: string;
  onBack(): void;
  onSelectBoard(scene: FactoryBoard): void;
  onSelectCategory?(category: string): void;
}) {
  const current = factoryBoards.find((s) => s.id === board)!;
  return (
    <div className="vf-board-header">
      <div className="vf-board-toolbar">
        <button type="button" className="outline vf-board-back" onClick={onBack}>
          ← 返回全部板块
        </button>
        <div className="vf-board-switcher" role="group" aria-label="切换创作板块">
          {factoryBoards.map((s) => (
            <button
              type="button"
              key={s.id}
              aria-label={'切换到' + s.name}
              className={'vf-board-pill' + (s.id === board ? ' active' : '')}
              disabled={
                board !== 'video' &&
                s.id !== 'video' &&
                !catalog?.templates.some((t) => t.scene === s.id)
              }
              onClick={() => onSelectBoard(s.id)}
            >
              {s.name}
            </button>
          ))}
        </div>
      </div>
      <div className="vf-board-banner">
        <img src={current.cover} alt="" loading="lazy" className="vf-board-banner-bg" />
        <div className="vf-board-banner-scrim" aria-hidden="true" />
        <div className="vf-board-banner-body">
          <div>
            <span className="vf-board-eyebrow">VISUAL STUDIO</span>
            <h2 className="vf-start-title">{current.name}</h2>
            <p className="vf-board-desc">{current.description}</p>
          </div>
        </div>
      </div>
      {boardTabs && boardTabs.length > 1 && (
        <div className="tabs vf-category-tabs">
          {['', ...boardTabs].map((c) => (
            <button
              type="button"
              className={c === shownCategory ? 'active' : ''}
              key={c || 'all'}
              onClick={() => onSelectCategory?.(c)}
            >
              {c || '全部'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function StudioHeader({
  scene,
  work,
  personalCard,
  template,
  title,
  editing,
  busy,
  uploading,
  onBack,
  onOpenHistory,
  onStartEdit,
  onCancelEdit,
  onTitleChange,
  onSaveTitle,
  onRemove,
}: {
  scene: VisualScene;
  work?: VisualCreationView;
  personalCard?: VisualSavedCard;
  template?: VisualTemplateView;
  title: string;
  editing: boolean;
  busy: boolean;
  uploading: boolean;
  onBack(): void;
  onOpenHistory(): void;
  onStartEdit(): void;
  onCancelEdit(): void;
  onTitleChange(value: string): void;
  onSaveTitle(): void;
  onRemove(): void;
}) {
  const sceneName = visualScenes.find((s) => s.id === scene)!.name;
  return (
    <header className="vf-studio-header">
      <div className="vf-studio-topbar">
        <div className="vf-studio-breadcrumbs">
          <button
            type="button"
            className="text-link vf-back"
            disabled={busy || uploading}
            onClick={onBack}
          >
            ← 返回视图工厂
          </button>
          <span className="vf-crumb-sep" aria-hidden="true">
            /
          </span>
          <span className="vf-crumb-badge">{sceneName}</span>
          {template && scene !== 'free' && (
            <span className="vf-crumb-badge vf-crumb-template">{template.name}</span>
          )}
        </div>
        <div className="vf-studio-actions">
          {work && !editing && (
            <button type="button" className="text-link" disabled={busy} onClick={onStartEdit}>
              重命名创作
            </button>
          )}
          {work && (
            <button
              type="button"
              className="text-link vf-delete"
              disabled={busy || uploading}
              onClick={onRemove}
            >
              删除记录
            </button>
          )}
          <button
            type="button"
            className="outline vf-history-btn"
            disabled={busy || uploading}
            onClick={onOpenHistory}
          >
            创作记录
          </button>
        </div>
      </div>
      <div className="vf-studio-heading">
        <div>
          <h1>{work?.title ?? personalCard?.name ?? sceneName}</h1>
          <p>{work ? sceneName : '提供素材与要求，开始创作。'}</p>
        </div>
      </div>
      {work && editing && (
        <div className="vf-title-actions">
          <label>
            创作名称
            <input value={title} maxLength={120} onChange={(e) => onTitleChange(e.target.value)} />
          </label>
          <button
            type="button"
            className="outline"
            disabled={busy || !title.trim()}
            onClick={onSaveTitle}
          >
            保存名称
          </button>
          <button type="button" className="text-link" onClick={onCancelEdit}>
            取消
          </button>
        </div>
      )}
    </header>
  );
}

export function VersionStrip({
  work,
  selectedId,
  disabled,
  onSelect,
}: {
  work: VisualCreationView;
  selectedId?: string;
  disabled: boolean;
  onSelect(revision: VisualRevisionView): void;
}) {
  return (
    <section className="panel vf-versions" aria-label="版本记录">
      <div className="vf-versions-header">
        <h2>版本记录</h2>
        <span className="vf-versions-meta">共 {work.revisions.length} 个版本</span>
      </div>
      <div className="vf-version-list">
        {work.revisions.map((r) => (
          <button
            type="button"
            key={r.id}
            className={'vf-version ' + (selectedId === r.id ? 'selected' : '')}
            disabled={disabled}
            onClick={() => onSelect(r)}
          >
            {r.thumbnailUrl ? (
              <img src={r.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
            ) : (
              <span className="vf-version-placeholder" aria-hidden="true">
                <BrandMark size={28} />
              </span>
            )}
            <span>
              <strong>{r.sequence === 1 ? '初版' : '第 ' + r.sequence + ' 版'}</strong>
              <small>
                {r.parentId
                  ? '基于第 ' + work.revisions.find((p) => p.id === r.parentId)?.sequence + ' 版'
                  : '首次生成'}{' '}
                · {generationStatus[r.generation.status]}
              </small>
              <small>{date(r.generation.createdAt)}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
