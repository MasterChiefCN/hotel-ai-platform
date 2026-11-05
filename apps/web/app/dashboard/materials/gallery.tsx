'use client';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import { storageSize } from '../../../../../packages/contracts/src/materials';
import { BrandMark } from '../../ui';
export default function MaterialGallery({
  items,
  selected = [],
  onSelect,
  onPreview,
  actions,
}: {
  items: MaterialView[];
  selected?: string[];
  onSelect?: (m: MaterialView) => void;
  onPreview?: (m: MaterialView) => void;
  actions?: (m: MaterialView) => React.ReactNode;
}) {
  return (
    <div className="material-grid">
      {items.map((m) => (
        <article
          className={`material-card ${selected.includes(m.id) ? 'selected' : ''}`}
          key={m.id}
        >
          <button
            type="button"
            className="material-cover"
            disabled={m.state !== 'READY'}
            aria-label={onSelect ? `选择素材 ${m.name}` : `预览 ${m.name}`}
            onClick={() => (onSelect ?? onPreview)?.(m)}
          >
            {m.thumbnailUrl ? (
              <img loading="lazy" src={m.thumbnailUrl} alt={m.name} referrerPolicy="no-referrer" />
            ) : (
              <span className="material-placeholder">
                <BrandMark size={48} />
                <span>图片{m.state === 'READY' ? '处理中' : '不可用'}</span>
              </span>
            )}
            {onSelect && (
              <span className={`material-check ${selected.includes(m.id) ? 'checked' : ''}`}>
                {selected.includes(m.id) ? selected.indexOf(m.id) + 1 : ''}
              </span>
            )}
          </button>
          <div className="material-meta">
            <strong title={m.name}>{m.name}</strong>
            <span className="material-source">
              {m.source === 'UPLOAD'
                ? '上传'
                : m.source === 'OTA_RENDER'
                  ? '详情页排版'
                  : 'AI 生成'}
            </span>
            <small>
              {m.width && m.height ? `${m.width} × ${m.height}` : '尺寸待核对'} ·{' '}
              {storageSize(m.sizeBytes)}
            </small>
            {m.state !== 'READY' && (
              <small>{m.state === 'DELETING' ? '删除中，完成后释放容量' : '文件待核对'}</small>
            )}
            {m.cleanupError && <small role="status">文件处理待重试</small>}
            {actions && <div className="material-actions">{actions(m)}</div>}
          </div>
        </article>
      ))}
    </div>
  );
}
