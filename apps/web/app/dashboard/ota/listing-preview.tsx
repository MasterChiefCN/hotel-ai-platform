import { useEffect, useRef } from 'react';
import { listingSections, type ListingForm } from '../../../../../packages/contracts/src/ota';
import type { SelectedReference } from '../../../../../packages/client/src/references';

export type ListingTarget = 'overview' | keyof typeof listingSections;

export default function ListingPreview({
  listing,
  references,
  onLocate,
}: {
  listing: ListingForm;
  references: Record<string, SelectedReference>;
  onLocate: (target: ListingTarget) => void;
}) {
  const preview = useRef<HTMLDivElement>(null);
  const sectionKeys = listing.sections.map((s) => s.type).join(',');

  useEffect(() => {
    const frame = preview.current!;
    const workspace = frame.closest('.ota-listing-workspace')!;
    const editor = workspace.querySelector<HTMLElement>('.ota-input-panel')!;
    const sections = Array.from(editor.querySelectorAll<HTMLElement>('[data-listing-editor]'));
    const dock = editor.querySelector<HTMLElement>('.ota-listing-dock')!;
    const desktop = window.matchMedia('(min-width: 761px)');
    let current: string | undefined;

    // Only a change of editing section takes over the reader's scroll position.
    function follow() {
      if (!desktop.matches) return;
      const line = Math.max(0, window.innerHeight - dock.offsetHeight) * 0.42;
      const section = sections.findLast((item) => item.getBoundingClientRect().top <= line);
      const key = section?.dataset.listingEditor ?? 'overview';
      if (key === current) return;
      current = key;
      const target = frame.querySelector<HTMLElement>(`[data-listing-preview="${key}"]`);
      if (target) {
        frame.querySelector('[aria-current]')?.removeAttribute('aria-current');
        target.setAttribute('aria-current', 'location');
        frame.scrollTop = target.offsetTop;
      }
    }

    follow();
    window.addEventListener('scroll', follow, { passive: true });
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('scroll', follow);
      window.removeEventListener('resize', follow);
    };
  }, [sectionKeys]);

  function photos(ids: string[]) {
    if (!ids.length) return null;
    return (
      <span className="ota-proof-photos">
        {ids.map((id) => {
          const ref = references[id];
          return ref?.previewUrl && ref.available !== false ? (
            <img key={id} alt="" src={ref.previewUrl} referrerPolicy="no-referrer" />
          ) : (
            <span key={id}>{ref?.available === false ? '图片不可用' : '暂无缩略图'}</span>
          );
        })}
      </span>
    );
  }

  return (
    <div
      className={`ota-proof ${listing.style}`}
      ref={preview}
      role="region"
      aria-label="长图编辑预览"
    >
      <button
        type="button"
        data-listing-preview="overview"
        aria-label="定位到酒店概览"
        onClick={() => onLocate('overview')}
      >
        {listing.heroId && photos([listing.heroId])}
        <strong>{listing.title.trim() || '酒店概览'}</strong>
        {listing.description && <span>{listing.description}</span>}
        {photos(listing.galleryIds)}
      </button>
      {listing.sections.map((section) => {
        const label = listingSections[section.type];
        const points = section.highlights.map((h) => h.trim()).filter(Boolean);
        const title = section.title.trim() || label;
        return (
          <button
            type="button"
            key={section.type}
            data-listing-preview={section.type}
            aria-label={`定位到${label}`}
            onClick={() => onLocate(section.type)}
          >
            {title !== label && <small>{label}</small>}
            <strong>{title}</strong>
            {photos(section.materialIds)}
            {section.description && <span>{section.description}</span>}
            {points.length > 0 && <b>{points.join('　·　')}</b>}
            {!section.description && !points.length && !section.materialIds.length && (
              <small>待补充内容</small>
            )}
          </button>
        );
      })}
    </div>
  );
}
