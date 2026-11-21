import { Icon } from '../icons';
import { toast } from '../../shared/toast';

export function CopyableId({
  value,
  label = '复制',
  truncate = true,
}: {
  value: string;
  label?: string;
  truncate?: boolean;
}) {
  function copy() {
    void navigator.clipboard
      .writeText(value)
      .then(() => toast.success(`已复制：${value}`))
      .catch(() => toast.error('浏览器无法自动复制，请手动选择复制'));
  }

  return (
    <span className="copyable-id">
      <code
        className={truncate ? 'copyable-id-code is-truncated' : 'copyable-id-code'}
        title={value}
      >
        {value}
      </code>
      <button
        type="button"
        className="copyable-id-btn"
        aria-label={`${label} ${value}`}
        title={label}
        onClick={copy}
      >
        <Icon name="copy" size={13} />
      </button>
    </span>
  );
}
