import { useEffect, useRef, useState } from 'react';
import { Alert, AutoComplete, Button, Form, Input, Radio, Select, Space } from 'antd';
import { getCsrfToken, messageOf } from '../../../../../packages/client/src';
import {
  SUPPLIER_CATEGORIES,
  SUPPLIER_IMAGE_MAX_BYTES,
  SUPPLIER_MAX_IMAGES,
  SUPPLIER_MAX_PRODUCTS,
  SUPPLIER_MINIMUM_PATTERN,
  SUPPLIER_PHONE_PATTERN,
  SUPPLIER_PRICE_PATTERN,
  SUPPLIER_TERMS,
  SUPPLIER_UNITS,
  supplierImageUrl,
  type AdminSupplierDetail,
  type SupplierProductFields,
  type SupplierProductPricing,
  type SupplierSave,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';

type Photo = { id: string } | { file: File };
type ProductFields = SupplierProductFields &
  SupplierProductPricing & { photos: Photo[]; id?: string };
type EditorValues = Omit<SupplierSave, 'id' | 'revision' | 'products'> & {
  published: boolean;
  products: ProductFields[];
};

const options = (values: readonly string[]) => values.map((value) => ({ value }));
const unitOptions = options(SUPPLIER_UNITS);
const required = [{ required: true, whitespace: true, message: '请填写此项' }];
const priceRules = [
  ...required,
  { pattern: SUPPLIER_PRICE_PATTERN, message: '请输入最多两位小数的价格' },
];
const emptyProduct: ProductFields = {
  name: '',
  spec: '',
  supplyPrice: '',
  supplyUnit: '',
  retailPrice: '',
  retailUnit: '',
  minimum: '',
  minimumUnit: '',
  photos: [],
};

function createInitial(supplier?: AdminSupplierDetail): EditorValues {
  if (supplier) {
    return {
      name: supplier.name,
      contactName: supplier.contactName,
      contactPhone: supplier.contactPhone,
      categories: supplier.categories,
      terms: supplier.terms,
      partners: supplier.partners,
      notes: supplier.notes,
      published: supplier.published,
      products: supplier.products.map(({ imageIds, ...product }) => ({
        ...product,
        photos: imageIds.map((id) => ({ id })),
      })),
    };
  }
  return {
    name: '',
    contactName: '',
    contactPhone: '',
    categories: [],
    terms: [],
    partners: '',
    notes: '',
    published: false,
    products: [emptyProduct],
  };
}

function PhotoThumbnail({ photo, alt }: { photo: Photo; alt: string }) {
  const [localUrl, setLocalUrl] = useState('');
  useEffect(() => {
    if (!('file' in photo)) return;
    const url = URL.createObjectURL(photo.file);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  const src = 'id' in photo ? supplierImageUrl(photo.id, 'admin') : localUrl;
  return src ? <img src={src} alt={alt} /> : null;
}

function PhotoInput({
  id,
  value = [],
  onChange,
  productNumber,
  disabled,
}: {
  id?: string;
  value?: Photo[];
  onChange?: (value: Photo[]) => void;
  productNumber: number;
  disabled: boolean;
}) {
  const [error, setError] = useState('');
  return (
    <div className="supplier-photo-input">
      {value.length > 0 && (
        <div className="supplier-photo-thumbnails">
          {value.map((photo, index) => (
            <div key={'id' in photo ? photo.id : photo.file.name + index}>
              <PhotoThumbnail photo={photo} alt={`产品 ${productNumber} 图片 ${index + 1}`} />
              <Button
                size="small"
                danger
                disabled={disabled}
                aria-label={`移除产品 ${productNumber} 图片 ${index + 1}`}
                onClick={() => {
                  setError('');
                  onChange?.(value.filter((_, position) => position !== index));
                }}
              >
                移除
              </Button>
            </div>
          ))}
        </div>
      )}
      <input
        id={id}
        type="file"
        multiple
        disabled={disabled || value.length >= SUPPLIER_MAX_IMAGES}
        accept="image/jpeg,image/png,image/webp"
        aria-label={`产品 ${productNumber} 上传图片`}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (!files.length) return;
          if (files.length + value.length > SUPPLIER_MAX_IMAGES) {
            setError('每款产品最多上传 3 张图');
            return;
          }
          if (files.some((file) => file.size > SUPPLIER_IMAGE_MAX_BYTES)) {
            setError('每张产品图须小于或等于 4 MB');
            return;
          }
          setError('');
          onChange?.([...value, ...files.map((file) => ({ file }))]);
        }}
      />
      {error && (
        <p className="supplier-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function SupplierEditor({
  supplier,
  onClose,
  onSaved,
}: {
  supplier?: AdminSupplierDetail;
  onClose: () => void;
  onSaved: (published: boolean) => void;
}) {
  const [form] = Form.useForm<EditorValues>();
  const wasPublished = supplier?.published ?? false;
  const published = Form.useWatch('published', form) ?? wasPublished;
  const saveLabel = published
    ? wasPublished
      ? '保存修改'
      : '保存并上架'
    : wasPublished
      ? '保存并下架'
      : '仅保存';
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  async function save({ products, ...fields }: EditorValues) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const files: File[] = [];
      const data: SupplierSave = {
        ...fields,
        ...(supplier && { id: supplier.id }),
        revision: supplier?.revision ?? 0,
        products: products.map(({ photos, ...product }) => ({
          ...product,
          images: photos.map((photo) => {
            if ('id' in photo) return photo.id;
            return files.push(photo.file) - 1;
          }),
        })),
      };
      const body = new FormData();
      body.set('data', JSON.stringify(data));
      for (const file of files) body.append('files', file);
      const result = await fetch('/api/v1/admin/hotel-suppliers/save', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-csrf-token': await getCsrfToken() },
        body,
      });
      if (!result.ok) {
        const data = (await result.json().catch(() => null)) as { message?: string } | null;
        throw new Error(
          data?.message ?? (result.status === 413 ? '上传的图片过大' : '保存失败，请重试'),
        );
      }
      onSaved(fields.published);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <WorkDrawer
      title={supplier ? '编辑供应商' : '新增供应商'}
      open
      busy={saving}
      onClose={onClose}
      footer={
        <Space>
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="primary" loading={saving} onClick={() => form.submit()}>
            {saveLabel}
          </Button>
        </Space>
      }
    >
      {error && <Alert type="error" showIcon message={error} />}
      <Form
        form={form}
        layout="vertical"
        initialValues={createInitial(supplier)}
        disabled={saving}
        onFinish={save}
      >
        <Form.Item
          className="supplier-publish-settings"
          name="published"
          label="前台展示状态"
          extra={
            published ? '保存后，产品会在用户端「酒店用品」里展示。' : '保存后，资料仅在后台可见。'
          }
        >
          <Radio.Group
            optionType="button"
            buttonStyle="solid"
            options={[
              { label: '暂不展示', value: false },
              { label: '上架展示', value: true },
            ]}
          />
        </Form.Item>
        <Form.Item name="name" label="公司／品牌名称" rules={required}>
          <Input maxLength={120} />
        </Form.Item>
        <div className="supplier-admin-grid">
          <Form.Item name="contactName" label="联系人" rules={required}>
            <Input maxLength={60} />
          </Form.Item>
          <Form.Item
            name="contactPhone"
            label="联系电话"
            rules={[
              ...required,
              { pattern: SUPPLIER_PHONE_PATTERN, message: '请输入有效的联系电话' },
            ]}
          >
            <Input type="tel" maxLength={40} />
          </Form.Item>
        </div>
        <Form.Item
          name="categories"
          label="主营品类"
          rules={[{ required: true, type: 'array', min: 1, message: '请添加至少一个品类' }]}
        >
          <Select
            mode="tags"
            maxCount={20}
            options={options(SUPPLIER_CATEGORIES)}
            placeholder="可多选，自定义内容输入后按回车"
          />
        </Form.Item>
        <Form.Item name="terms" label="供货条件">
          <Select
            mode="tags"
            maxCount={20}
            options={options(SUPPLIER_TERMS)}
            placeholder="按实际情况勾选，也可自填"
          />
        </Form.Item>
        <Form.Item name="partners" label="现有合作酒店（选填）">
          <Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 6 }} />
        </Form.Item>
        <Form.Item name="notes" label="补充说明（选填）">
          <Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 8 }} />
        </Form.Item>

        <h3 className="supplier-editor-heading">主推产品</h3>
        <Form.List name="products">
          {(fields, { add, remove }) => (
            <>
              {fields.map(({ key, name }) => (
                <fieldset key={key} className="supplier-editor-product">
                  <legend>产品 {name + 1}</legend>
                  <Form.Item name={[name, 'id']} hidden>
                    <Input />
                  </Form.Item>
                  <div className="supplier-admin-grid">
                    <Form.Item name={[name, 'name']} label="品名" rules={required}>
                      <Input maxLength={120} />
                    </Form.Item>
                    <Form.Item name={[name, 'spec']} label="规格" rules={required}>
                      <Input maxLength={160} placeholder="如 40 份/箱" />
                    </Form.Item>
                  </div>
                  <div className="supplier-product-pricing">
                    <div className="supplier-price-group" role="group" aria-label="供货价及单位">
                      <Form.Item name={[name, 'supplyPrice']} label="供货价" rules={priceRules}>
                        <Input
                          prefix="¥"
                          inputMode="decimal"
                          maxLength={13}
                          placeholder="如 86.50"
                        />
                      </Form.Item>
                      <Form.Item name={[name, 'supplyUnit']} label="单位" rules={required}>
                        <AutoComplete aria-label="供货价单位" options={unitOptions}>
                          <Input maxLength={24} placeholder="如 箱" />
                        </AutoComplete>
                      </Form.Item>
                    </div>
                    <div className="supplier-price-group" role="group" aria-label="建议售价及单位">
                      <Form.Item name={[name, 'retailPrice']} label="建议售价" rules={priceRules}>
                        <Input
                          prefix="¥"
                          inputMode="decimal"
                          maxLength={13}
                          placeholder="如 2.90"
                        />
                      </Form.Item>
                      <Form.Item name={[name, 'retailUnit']} label="单位" rules={required}>
                        <AutoComplete aria-label="建议售价单位" options={unitOptions}>
                          <Input maxLength={24} placeholder="如 份" />
                        </AutoComplete>
                      </Form.Item>
                    </div>
                    <div className="supplier-price-group" role="group" aria-label="起订量及单位">
                      <Form.Item
                        name={[name, 'minimum']}
                        label="起订量"
                        rules={[
                          ...required,
                          {
                            validator: (_, value: string | undefined) =>
                              value && SUPPLIER_MINIMUM_PATTERN.test(value) && /[1-9]/.test(value)
                                ? Promise.resolve()
                                : Promise.reject(new Error('请输入大于 0 的数量，最多三位小数')),
                          },
                        ]}
                      >
                        <Input inputMode="decimal" maxLength={13} placeholder="如 4" />
                      </Form.Item>
                      <Form.Item name={[name, 'minimumUnit']} label="单位" rules={required}>
                        <AutoComplete aria-label="起订量单位" options={unitOptions}>
                          <Input maxLength={24} placeholder="如 箱" />
                        </AutoComplete>
                      </Form.Item>
                    </div>
                  </div>
                  <Form.Item
                    label="产品图片"
                    name={[name, 'photos']}
                    rules={[
                      {
                        required: true,
                        type: 'array',
                        min: 1,
                        max: SUPPLIER_MAX_IMAGES,
                        message: '请上传 1–3 张产品图',
                      },
                    ]}
                    extra="1–3 张，JPG、PNG 或 WebP，每张最多 4 MB。第一款产品的首图用作列表封面。"
                  >
                    <PhotoInput productNumber={name + 1} disabled={saving} />
                  </Form.Item>
                  {fields.length > 1 && (
                    <Button danger onClick={() => remove(name)}>
                      移除产品 {name + 1}
                    </Button>
                  )}
                </fieldset>
              ))}
              <Button
                type="dashed"
                disabled={fields.length >= SUPPLIER_MAX_PRODUCTS}
                onClick={() => add({ ...emptyProduct })}
              >
                添加产品（{fields.length}/{SUPPLIER_MAX_PRODUCTS}）
              </Button>
            </>
          )}
        </Form.List>
      </Form>
    </WorkDrawer>
  );
}
