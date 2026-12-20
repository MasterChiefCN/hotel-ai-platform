export const SUPPLY_CATEGORIES = [
  { key: 'disposables', name: '一次性耗品', group: '客房用品' },
  { key: 'daily-essentials', name: '日用品', group: '客房用品' },
  { key: 'food-drink', name: '食品饮料', group: '客房用品' },
  { key: 'bedding', name: '床上用品', group: '布草床垫' },
  { key: 'towels-mats', name: '巾垫类', group: '布草床垫' },
  { key: 'decorative-linens', name: '装饰布草', group: '布草床垫' },
  { key: 'mattresses', name: '床垫', group: '布草床垫' },
  { key: 'uniforms', name: '服装制服', group: '布草床垫' },
  { key: 'appliances', name: '电器设备', group: '酒店设施' },
  { key: 'cleaning', name: '保洁用品', group: '酒店设施' },
  { key: 'public-facilities', name: '公区设施', group: '酒店设施' },
  { key: 'renovation', name: '装修装饰', group: '酒店设施' },
  { key: 'hardware-sanitary', name: '五金卫浴', group: '酒店设施' },
  { key: 'kitchen-dining', name: '餐厨用品', group: '酒店设施' },
  { key: 'photo-video', name: '影像拍摄', group: '视觉设计' },
  { key: 'new-media', name: '新媒体营销', group: '视觉设计' },
  { key: 'graphic-design', name: '图文设计', group: '视觉设计' },
] as const;

export type SupplyCategory = (typeof SUPPLY_CATEGORIES)[number];

export function findSupplyCategory(key: string) {
  return SUPPLY_CATEGORIES.find((category) => category.key === key);
}

export const SUPPLIER_TERMS = [
  '价格含普票',
  '价格含非偏远地区运费',
  '付款后 3 个工作日内发货',
  '支持直发酒店',
  '可寄样',
  '支持混批',
  '支持定制',
  '偏远地区运费另议',
] as const;

export const SUPPLIER_UNITS = [
  '份',
  '个',
  '条',
  '块',
  '支',
  '包',
  '盒',
  '瓶',
  '箱',
  '套',
  '卷',
  '袋',
  '件',
] as const;

export const SUPPLIER_MAX_IMAGES = 3;
export const SUPPLIER_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const SUPPLIER_UPLOAD_MAX_IMAGES = 96;
export const SUPPLIER_WORKBOOK_MAX_BYTES = 16 * 1024 * 1024;
export const SUPPLIER_PAGE_SIZE = 12;
export const SUPPLIER_PRICE_PATTERN = /^\d{1,10}(?:\.\d{1,2})?$/;
export const SUPPLIER_MINIMUM_PATTERN = /^\d{1,9}(?:\.\d{1,3})?$/;
export const SUPPLIER_PHONE_PATTERN = /^\+?[\d()（） -]{6,32}(?:\s*(?:转|#)\s*\d{1,6})?$/;

export interface SupplierPage<T> {
  items: T[];
  total: number;
}

export interface PublicSupplyProduct {
  id: string;
  supplierId: string;
  name: string;
  retailUnit: string;
  coverImageId: string | null;
}

export interface SupplyCategoryCard {
  key: SupplyCategory['key'];
  supplierName: string;
  coverImageId: string | null;
}

export interface SupplyCategoryDetail {
  supplierId: string;
  supplierName: string;
  products: (PublicSupplyProduct & {
    series: string;
    retailPrice?: string;
  })[];
}

export interface AdminSupplierListItem {
  id: string;
  name: string;
  categories: string[];
  productCount: number;
  published: boolean;
  revision: number;
}

export interface SupplierProductFields {
  category?: string | null;
  series?: string;
  name: string;
  spec: string;
  retailPrice: string;
  retailUnit: string;
  minimum: string;
  minimumUnit: string;
}

export interface SupplierWorkbookImport {
  supplier: Partial<SupplierFields & { contactName: string; contactPhone: string }>;
  products: (SupplierProductFields &
    SupplierProductPricing & {
      photos: { filename: string; data: string }[];
    })[];
}

export interface SupplierProduct extends SupplierProductFields {
  id: string;
  imageIds: string[];
}

export interface SupplierProductPricing {
  supplyPrice: string;
  supplyUnit: string;
}

export interface SupplierFields {
  name: string;
  categories: string[];
  terms: string[];
  partners: string;
  notes: string;
}

export interface SupplierDetail extends SupplierFields {
  id: string;
  contactName: string;
  contactPhone: string;
  products: (SupplierProduct & SupplierProductPricing)[];
}

export interface AdminSupplierDetail extends SupplierDetail {
  published: boolean;
  revision: number;
  categoryCovers: { category: string; id: string }[];
}

export interface SupplierSave extends SupplierFields {
  id?: string;
  revision: number;
  published?: boolean;
  contactName: string;
  contactPhone: string;
  categoryCovers?: { category: string; image: string | number }[];
  products: (SupplierProductFields &
    SupplierProductPricing & {
      id?: string;
      images: (string | number)[];
    })[];
}

export function supplierImageUrl(id: string, access: 'cover' | 'detail' | 'admin') {
  const prefix = access === 'cover' ? 'public/' : access === 'admin' ? 'admin/' : '';
  return `/api/v1/${prefix}hotel-suppliers/images/${id}`;
}

export function supplyCategoryCoverUrl(id: string, access: 'public' | 'admin') {
  return `/api/v1/${access}/hotel-suppliers/category-covers/${id}`;
}
