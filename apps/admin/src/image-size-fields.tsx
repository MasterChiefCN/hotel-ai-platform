import { Form } from 'antd';
import { IMAGE_SIZES } from '../../../packages/contracts/src/images';

export function ImageSizeFields() {
  return (
    <section className="image-size-settings">
      <h3>尺寸参数 · 1K</h3>
      <p className="settings-note">
        默认自动，由模型决定比例；也可点选模型支持的 1K 比例。所有比例使用同一图片单价。
      </p>
      <Form.Item
        name="imageSizes"
        label="支持的图片比例"
        rules={[{ required: true, type: 'array', min: 1, message: '至少选择一种比例' }]}
      >
        <SizePicker />
      </Form.Item>
    </section>
  );
}
function SizePicker({
  value = [],
  onChange,
}: {
  value?: string[];
  onChange?: (sizes: string[]) => void;
}) {
  return (
    <div className="image-size-grid">
      {IMAGE_SIZES.map(({ size, ratio }) => (
        <label key={size} className={`image-size-option${value.includes(size) ? ' selected' : ''}`}>
          <span>
            <strong>{ratio}</strong>
            <input
              type="checkbox"
              checked={value.includes(size)}
              aria-label={`支持 ${ratio}`}
              onChange={() => {
                const next = IMAGE_SIZES.map((item) => item.size).filter((item) =>
                  item === size ? !value.includes(item) : value.includes(item),
                );
                onChange?.(next);
              }}
            />
          </span>
          <span>{size.replace('x', ' × ')}</span>
        </label>
      ))}
    </div>
  );
}
