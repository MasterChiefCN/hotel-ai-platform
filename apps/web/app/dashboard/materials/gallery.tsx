'use client';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import { storageSize } from '../../../../../packages/contracts/src/materials';
import { BrandMark, Icon } from '../../ui';

function sourceText(source: MaterialView['source']) {
  if (source === 'UPLOAD') return '上传';
  if (source === 'OTA_RENDER') return '详情页排版';
  return 'AI 生成';
}

function sourceBadgeClass(source: MaterialView['source']) {
  if (source === 'UPLOAD') return 'mp-badge mp-badge-upload';
  if (source === 'OTA_RENDER') return 'mp-badge mp-badge-ota';
  return 'mp-badge mp-badge-aigc';
}

export default function MaterialGallery({
  items,
  selected = [],
  onSelect,
  onPreview,
  actions,
  replaceSingle = false,
}: {
  items: MaterialView[];
  selected?: string[];
  onSelect?: (m: MaterialView) => void;
  onPreview?: (m: MaterialView) => void;
  actions?: (m: MaterialView) => React.ReactNode;
  replaceSingle?: boolean;
}) {
  return (
    <div className="material-grid">
      {items.map((m) => {
        const selIdx = selected.indexOf(m.id);
        const isSelected = selIdx >= 0;
        const isPng = m.contentType === 'image/png';
        const isLong =
          m.source === 'OTA_RENDER' ||
          (Boolean(m.width && m.height) && m.height! / Math.max(1, m.width!) >= 2);

        return (
          <article className={`material-card ${isSelected ? 'selected' : ''}`} key={m.id}>
            <button
              type="button"
              className={`material-cover${isPng ? ' mp-checker' : ''}`}
              disabled={m.state !== 'READY'}
              aria-label={onSelect ? `选择素材 ${m.name}` : `预览 ${m.name}`}
              onClick={() => (onSelect ?? onPreview)?.(m)}
            >
              {m.thumbnailUrl ? (
                <img
                  loading="lazy"
                  src={m.thumbnailUrl}
                  alt={m.name}
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="material-placeholder">
                  <BrandMark size={44} />
                  <span>图片{m.state === 'READY' ? '处理中' : '不可用'}</span>
                </span>
              )}

              <span className="mp-cover-badges" aria-hidden="true">
                <span className={sourceBadgeClass(m.source)}>{sourceText(m.source)}</span>
                {isLong && <span className="mp-badge mp-badge-long">长图</span>}
              </span>

              {onSelect && (
                <span
                  aria-hidden="true"
                  className={`material-check ${isSelected ? 'checked' : ''}`}
                >
                  {isSelected ? replaceSingle ? <Icon name="check" size={14} /> : selIdx + 1 : null}
                </span>
              )}
            </button>

            <div className="material-meta">
              <strong title={m.name}>{m.name}</strong>
              <small className="mp-meta-line">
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
        );
      })}
    </div>
  );
}
