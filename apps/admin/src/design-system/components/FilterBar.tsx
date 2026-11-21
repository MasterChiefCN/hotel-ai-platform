import type { ReactNode } from 'react';

export interface FilterPillOption {
  key: string;
  label: string;
  count?: number;
}

export function FilterBar({
  title,
  count,
  pills,
  activePill,
  onPillChange,
  controls,
}: {
  title?: string;
  count?: number;
  pills?: FilterPillOption[];
  activePill?: string;
  onPillChange?: (key: string) => void;
  controls?: ReactNode;
}) {
  return (
    <div className="filter-bar">
      <div className="filter-bar-leading">
        {title && (
          <p className="filter-bar-title">
            {title}
            {count !== undefined && <span className="count-label">{count}</span>}
          </p>
        )}
        {pills && pills.length > 0 && (
          <div className="filter-pills" role="group" aria-label="快捷筛选">
            {pills.map((pill) => {
              const selected = pill.key === activePill;
              return (
                <button
                  key={pill.key}
                  type="button"
                  aria-pressed={selected}
                  className={`filter-pill${selected ? ' is-active' : ''}`}
                  onClick={() => onPillChange?.(pill.key)}
                >
                  <span>{pill.label}</span>
                  {pill.count !== undefined && (
                    <span className="filter-pill-count">{pill.count}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {controls && <div className="filter-bar-controls">{controls}</div>}
    </div>
  );
}
