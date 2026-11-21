import { Button, Space } from 'antd';
import { IMAGE_SIZES, defaultImageSizes } from '../../../../../packages/contracts/src/images';

export function ImageSizeFields({
  sizes,
  disabled,
  onChange,
}: {
  sizes: string[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}) {
  function toggle(size: string, checked: boolean) {
    if (checked) {
      if (!sizes.includes(size)) onChange([...sizes, size]);
    } else if (sizes.length > 1) {
      onChange(sizes.filter((item) => item !== size));
    }
  }

  return (
    <div className="module-stack">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <span className="settings-note">
          已选 {sizes.length} / {IMAGE_SIZES.length} 种 1K 比例；输出默认自动（向模型传 size=auto）
        </span>
        <Space size={6}>
          <Button
            size="small"
            disabled={disabled || sizes.length === IMAGE_SIZES.length}
            onClick={() => onChange([...defaultImageSizes])}
          >
            全选 10 种比例
          </Button>
          <Button
            size="small"
            disabled={disabled}
            onClick={() => onChange(['1024x1024', '1824x1024', '1024x1824'])}
          >
            仅保留常用
          </Button>
        </Space>
      </div>
      <div className="image-size-grid">
        {IMAGE_SIZES.map((item) => {
          const checked = sizes.includes(item.size);
          return (
            <label key={item.size} className={`image-size-option${checked ? ' selected' : ''}`}>
              <span>
                <strong>{item.ratio}</strong>
                <span>{item.size}</span>
              </span>
              <input
                type="checkbox"
                aria-label={`支持 ${item.ratio}`}
                checked={checked}
                disabled={disabled || (checked && sizes.length <= 1)}
                onChange={(e) => toggle(item.size, e.target.checked)}
              />
            </label>
          );
        })}
      </div>
    </div>
  );
}
