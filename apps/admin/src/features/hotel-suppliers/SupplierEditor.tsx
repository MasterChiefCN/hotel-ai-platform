import { useEffect, useRef, useState } from 'react';
import { Alert, AutoComplete, Button, Form, Input, Radio, Select, Space } from 'antd';
import { getCsrfToken, messageOf } from '../../../../../packages/client/src';
import {
  SUPPLIER_IMAGE_MAX_BYTES,
  SUPPLIER_MAX_IMAGES,
  SUPPLIER_MINIMUM_PATTERN,
  SUPPLIER_PHONE_PATTERN,
  SUPPLIER_PRICE_PATTERN,
  SUPPLIER_TERMS,
  SUPPLIER_UNITS,
  SUPPLIER_UPLOAD_MAX_IMAGES,
  SUPPLIER_WORKBOOK_MAX_BYTES,
  SUPPLY_CATEGORIES,
  findSupplyCategory,
  supplyCategoryCoverUrl,
  supplierImageUrl,
  type AdminSupplierDetail,
  type SupplierProductFields,
  type SupplierProductPricing,
  type SupplierSave,
  type SupplierWorkbookImport,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { MediaDropzone } from '../../design-system/components/MediaDropzone';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';

type Photo = { id: string } | { file: File };
type ProductFields = SupplierProductFields &
  SupplierProductPricing & { photos: Photo[]; id?: string };
type EditorValues = Omit<SupplierSave, 'id' | 'revision' | 'products' | 'categoryCovers'> & {
  published: boolean;
  products: ProductFields[];
};

const options = (values: readonly string[]) => values.map((value) => ({ value }));
const unitOptions = options(SUPPLIER_UNITS);
const categoryOptions = [...new Set(SUPPLY_CATEGORIES.map(({ group }) => group))].map((group) => ({
  label: group,
  options: SUPPLY_CATEGORIES.filter((category) => category.group === group).map(
    ({ key, name }) => ({
      value: key,
      label: name,
    }),
  ),
}));
const required = [{ required: true, whitespace: true, message: '请填写此项' }];
const priceRules = [
  ...required,
  { pattern: SUPPLIER_PRICE_PATTERN, message: '请输入最多两位小数的价格' },
];
const emptyProduct: ProductFields = {
  category: null,
  series: '',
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

function PhotoThumbnail({ photo, alt, cover }: { photo: Photo; alt: string; cover: boolean }) {
  const [localUrl, setLocalUrl] = useState('');
  useEffect(() => {
    if (!('file' in photo)) return;
    const url = URL.createObjectURL(photo.file);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  const src =
    'id' in photo
      ? cover
        ? supplyCategoryCoverUrl(photo.id, 'admin')
        : supplierImageUrl(photo.id, 'admin')
      : localUrl;
  return src ? <img src={src} alt={alt} /> : null;
}

function PhotoInput({
  id,
  value = [],
  onChange,
  label,
  cover = false,
  disabled,
}: {
  id?: string;
  value?: Photo[];
  onChange?: (value: Photo[]) => void;
  label: string;
  cover?: boolean;
  disabled: boolean;
}) {
  const [error, setError] = useState('');
  const maxImages = cover ? 1 : SUPPLIER_MAX_IMAGES;
  const imageLabel = cover ? label : `${label} `;

  function addPhotos(files: File[]) {
    if (files.length + value.length > maxImages) {
      setError(cover ? '品类封面只能上传 1 张图' : `每款产品最多上传 ${maxImages} 张图`);
      return;
    }
    if (files.some((file) => file.size > SUPPLIER_IMAGE_MAX_BYTES)) {
      setError('每张图须小于或等于 4 MB');
      return;
    }
    setError('');
    onChange?.([...value, ...files.map((file) => ({ file }))]);
  }

  return (
    <div className="supplier-photo-input">
      {value.length > 0 && (
        <div className="supplier-photo-thumbnails">
          {value.map((photo, index) => (
            <div key={'id' in photo ? photo.id : photo.file.name + index}>
              <PhotoThumbnail photo={photo} alt={`${imageLabel}图片 ${index + 1}`} cover={cover} />
              <Button
                size="small"
                danger
                disabled={disabled}
                aria-label={`移除${imageLabel}图片 ${index + 1}`}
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
      <MediaDropzone
        id={id}
        {...(cover
          ? { onFile: (file: File) => addPhotos([file]) }
          : { multiple: true as const, onFiles: addPhotos })}
        disabled={disabled || value.length >= maxImages}
        ariaLabel={`${imageLabel}上传图片`}
        title={cover ? '上传品类封面' : '上传产品图片'}
      />
      {error && (
        <p className="supplier-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function productKey({ category, series, name, spec }: SupplierProductFields) {
  return JSON.stringify([category ?? '', series?.trim() || '', name.trim(), spec.trim()]);
}

async function uploadForm<T>(path: 'import' | 'save', body: FormData, failure: string): Promise<T> {
  const response = await fetch(`/api/v1/admin/hotel-suppliers/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-csrf-token': await getCsrfToken() },
    body,
  });
  const data = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!response.ok || data === null) throw new Error(data?.message ?? failure);
  return data;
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
  const products = Form.useWatch('products', form) ?? supplier?.products ?? [];
  const activeCategories = SUPPLY_CATEGORIES.filter(({ key }) =>
    products.some(({ category }) => category === key),
  );
  const [covers, setCovers] = useState<Record<string, Photo[]>>(() =>
    Object.fromEntries(
      (supplier?.categoryCovers ?? []).map(({ category, id }) => [category, [{ id }]]),
    ),
  );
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
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const uploadInput = useRef<HTMLInputElement>(null);

  async function importWorkbook(file: File) {
    setError('');
    setImportMessage('');
    setImporting(true);
    try {
      if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > SUPPLIER_WORKBOOK_MAX_BYTES)
        throw new Error('请选择不超过 16 MB 的 .xlsx 文件');
      const body = new FormData();
      body.set('file', file);
      const workbook = await uploadForm<SupplierWorkbookImport>(
        'import',
        body,
        '无法读取 Excel 文件',
      );
      const nextProducts = ((form.getFieldValue('products') ?? []) as ProductFields[]).filter(
        (product) =>
          product.id ||
          product.photos.length ||
          Object.entries(product).some(([name, value]) => name !== 'photos' && Boolean(value)),
      );
      const rows = new Map(nextProducts.map((product, index) => [productKey(product), index]));
      for (const { photos, ...product } of workbook.products) {
        const key = productKey(product);
        const index = rows.get(key);
        const current = index === undefined ? undefined : nextProducts[index];
        const files = photos.map(({ filename, data }) => ({
          file: new File([Uint8Array.from(atob(data), (byte) => byte.charCodeAt(0))], filename, {
            type: filename.endsWith('.png') ? 'image/png' : 'image/jpeg',
          }),
        }));
        const imported = {
          ...product,
          id: current?.id,
          photos: files.length ? files : (current?.photos ?? []),
        };
        if (index !== undefined) nextProducts[index] = imported;
        else {
          rows.set(key, nextProducts.length);
          nextProducts.push(imported);
        }
      }
      const categories: string[] =
        workbook.supplier.categories ?? form.getFieldValue('categories') ?? [];
      const productCategories = nextProducts.flatMap(({ category }) => {
        const label = category && findSupplyCategory(category)?.name;
        return label ? [label] : [];
      });
      form.setFieldsValue({
        ...workbook.supplier,
        categories: [...new Set([...categories, ...productCategories])].slice(0, 20),
        products: nextProducts.length ? nextProducts : [emptyProduct],
      });
      setImportMessage(
        `已回填${workbook.products.length ? ` ${workbook.products.length} 款产品` : '供应商资料'}，请检查后保存。`,
      );
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setImporting(false);
    }
  }

  async function save({ products, ...fields }: EditorValues) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const files: File[] = [];
      const reference = (photo: Photo) => ('id' in photo ? photo.id : files.push(photo.file) - 1);
      const data: SupplierSave = {
        ...fields,
        categories: fields.categories.length
          ? fields.categories
          : activeCategories.map(({ name }) => name),
        ...(supplier && { id: supplier.id }),
        revision: supplier?.revision ?? 0,
        categoryCovers: activeCategories.flatMap(({ key }) => {
          const cover = covers[key]?.[0];
          return cover ? [{ category: key, image: reference(cover) }] : [];
        }),
        products: products.map(({ photos, ...product }) => ({
          ...product,
          images: photos.map(reference),
        })),
      };
      if (files.length > SUPPLIER_UPLOAD_MAX_IMAGES)
        throw new Error(`一次保存最多上传 ${SUPPLIER_UPLOAD_MAX_IMAGES} 张新图片，请分批保存`);
      const body = new FormData();
      body.set('data', JSON.stringify(data));
      for (const file of files) body.append('files', file);
      await uploadForm('save', body, '保存失败，请重试');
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
      busy={saving || importing}
      onClose={onClose}
      footer={
        <Space>
          <Button onClick={onClose} disabled={saving || importing}>
            取消
          </Button>
          <Button
            type="primary"
            loading={saving}
            disabled={importing}
            onClick={() => form.submit()}
          >
            {saveLabel}
          </Button>
        </Space>
      }
    >
      {error && <Alert type="error" showIcon message={error} />}
      <div className="supplier-workbook-controls">
        <Space wrap>
          <Button href="/api/v1/admin/hotel-suppliers/template" download>
            下载 Excel 模板
          </Button>
          <Button
            disabled={saving}
            loading={importing}
            onClick={() => uploadInput.current?.click()}
          >
            上传 Excel 回填
          </Button>
        </Space>
        <input
          ref={uploadInput}
          type="file"
          accept=".xlsx"
          aria-label="选择供应商 Excel 文件"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importWorkbook(file);
          }}
        />
        {importMessage && <Alert type="success" showIcon message={importMessage} />}
      </div>
      <Form
        form={form}
        layout="vertical"
        initialValues={createInitial(supplier)}
        disabled={saving || importing}
        onFinish={save}
      >
        <Form.Item
          className="supplier-publish-settings"
          name="published"
          label="前台展示状态"
          extra={
            published
              ? '保存后，已分类的商品会在用户端「酒店供应链」展示。'
              : '保存后，资料仅在后台可见。'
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
        <Form.Item name="categories" label="主营品类" extra="留空时根据商品的展示品类自动填写。">
          <Select
            mode="tags"
            maxCount={20}
            options={options(SUPPLY_CATEGORIES.map(({ name }) => name))}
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
        {activeCategories.length > 0 && (
          <div className="supplier-editor-product">
            <h4>品类封面</h4>
            <p>每个品类可上传一张专用封面，显示在酒店供应链首页。</p>
            <div className="supplier-admin-grid">
              {activeCategories.map(({ key, name }) => (
                <Form.Item key={key} label={name}>
                  <PhotoInput
                    label={name + '封面'}
                    cover
                    value={covers[key]}
                    onChange={(photos) => setCovers((current) => ({ ...current, [key]: photos }))}
                    disabled={saving || importing}
                  />
                </Form.Item>
              ))}
            </div>
          </div>
        )}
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
                    <Form.Item
                      name={[name, 'category']}
                      label="展示品类"
                      rules={[
                        {
                          required: !form.getFieldValue(['products', name, 'id']),
                          message: '请选择商品品类',
                        },
                      ]}
                    >
                      <Select options={categoryOptions} placeholder="选择商品所属品类" />
                    </Form.Item>
                    <Form.Item name={[name, 'series']} label="系列名称（选填）">
                      <Input maxLength={120} placeholder="同品类下的同名系列会一起展示" />
                    </Form.Item>
                  </div>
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
                    extra="1–3 张，JPG、PNG 或 WebP，每张最多 4 MB。"
                  >
                    <PhotoInput label={`产品 ${name + 1}`} disabled={saving || importing} />
                  </Form.Item>
                  {fields.length > 1 && (
                    <Button danger onClick={() => remove(name)}>
                      移除产品 {name + 1}
                    </Button>
                  )}
                </fieldset>
              ))}
              <Button type="dashed" onClick={() => add({ ...emptyProduct })}>
                添加产品（{fields.length}）
              </Button>
            </>
          )}
        </Form.List>
      </Form>
    </WorkDrawer>
  );
}
