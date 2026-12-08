import type { VisualOptionChoice } from '../../../../../packages/contracts/src/visual-factory';

export function OptionSwitches({
  options,
  selectedIds,
  onChange,
  disabled,
}: {
  options: VisualOptionChoice[];
  selectedIds: string[];
  onChange(ids: string[]): void;
  disabled?: boolean;
}) {
  if (!options.length) return null;

  return (
    <div className="vf-option-grid" role="group" aria-label="可选要求">
      {options.map(({ id, label }) => {
        const checked = selectedIds.includes(id);
        return (
          <div className="vf-option" key={id}>
            <span>{label}</span>
            <button
              type="button"
              role="switch"
              aria-label={label}
              aria-checked={checked}
              disabled={disabled}
              onClick={() =>
                onChange(checked ? selectedIds.filter((item) => item !== id) : [...selectedIds, id])
              }
            >
              <span className="vf-option-state" aria-hidden="true">
                {checked ? '是' : '否'}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
