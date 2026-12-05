import { Button, Space } from 'antd';
import { IMAGE_SIZES, defaultImageSizes } from '../../../../../packages/contracts/src/images';

const LANDSCAPE_SIZES = ['1824x1024', '1360x1024', '1536x1024', '1280x1024', '2048x878'];
const PORTRAIT_SIZES = ['1024x1824', '1024x1360', '1024x1536', '1024x1280'];

function aspectBoxDimensions(size: string): { width: number; height: number } {
  const [rawW, rawH] = size.split('x').map(Number);
  if (!rawW || !rawH) return { width: 22, height: 22 };
  const maxSide = 26;
  if (rawW >= rawH) {
    return { width: maxSide, height: Math.max(10, Math.round((rawH / rawW) * maxSide)) };
  }
  return { width: Math.max(10, Math.round((rawW / rawH) * maxSide)), height: maxSide };
}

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
        <Space size={6} wrap>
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
          <Button size="small" disabled={disabled} onClick={() => onChange([...LANDSCAPE_SIZES])}>
            仅横屏
          </Button>
          <Button size="small" disabled={disabled} onClick={() => onChange([...PORTRAIT_SIZES])}>
            仅竖屏
          </Button>
        </Space>
      </div>
      <div className="image-size-grid">
        {IMAGE_SIZES.map((item) => {
          const checked = sizes.includes(item.size);
          const box = aspectBoxDimensions(item.size);
          return (
            <label key={item.size} className={`image-size-option${checked ? ' selected' : ''}`}>
              <div className="image-size-head">
                <div className="image-size-preview-wrap" aria-hidden="true">
                  <span
                    className={`image-size-preview${checked ? ' is-selected' : ''}`}
                    style={{ width: box.width, height: box.height }}
                  />
                </div>
                <input
                  type="checkbox"
                  aria-label={`支持 ${item.ratio}`}
                  checked={checked}
                  disabled={disabled || (checked && sizes.length <= 1)}
                  onChange={(e) => toggle(item.size, e.target.checked)}
                />
              </div>
              <div className="image-size-meta">
                <strong>{item.ratio}</strong>
                <span>{item.size}</span>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
}
