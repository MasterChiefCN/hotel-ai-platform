import { Form, Select } from 'antd';
import { IMAGE_SIZES, imageSizeLabel } from '../../../packages/contracts/src/images';

export function ImageSizeFields() {
  const form = Form.useFormInstance();
  const sizes: string[] = Form.useWatch('imageSizes', form) ?? [];
  return (
    <section className="image-size-settings">
      <h3>尺寸参数 · 1K</h3>
      <p className="settings-note">点选模型支持的比例。所有比例使用同一图片单价。</p>
      <Form.Item
        name="imageSizes"
        label="支持的图片比例"
        rules={[{ required: true, type: 'array', min: 1, message: '至少选择一种比例' }]}
      >
        <SizePicker
          onSelectionChange={(next) => {
            const current = form.getFieldValue('defaultImageSize');
            if (current !== 'auto' && !next.includes(current))
              form.setFieldValue('defaultImageSize', 'auto');
          }}
        />
      </Form.Item>
      <Form.Item name="defaultImageSize" label="默认输出比例" rules={[{ required: true }]}>
        <Select
          options={[
            { value: 'auto', label: '自动（优先 1:1，否则使用首个支持比例）' },
            ...sizes.map((size) => ({ value: size, label: imageSizeLabel(size) })),
          ]}
        />
      </Form.Item>
    </section>
  );
}
function SizePicker({
  value = [],
  onChange,
  onSelectionChange,
}: {
  value?: string[];
  onChange?: (sizes: string[]) => void;
  onSelectionChange: (sizes: string[]) => void;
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
                onSelectionChange(next);
              }}
            />
          </span>
          <span>{size.replace('x', ' × ')}</span>
        </label>
      ))}
    </div>
  );
}
