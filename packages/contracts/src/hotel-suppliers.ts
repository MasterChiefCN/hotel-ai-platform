export const SUPPLIER_CATEGORIES = [
  '客房洗护',
  '客房一次性用品',
  '纸品',
  '清洁消毒用品',
  '餐饮一次性用品',
  '饮品与茶包',
  '清洁袋与包装耗材',
] as const;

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

export const SUPPLIER_MAX_PRODUCTS = 5;
export const SUPPLIER_MAX_IMAGES = 3;
export const SUPPLIER_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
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
  retailPrice: string;
  retailUnit: string;
  coverImageId: string | null;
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
  name: string;
  spec: string;
  retailPrice: string;
  retailUnit: string;
  minimum: string;
  minimumUnit: string;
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
}

export interface SupplierSave extends SupplierFields {
  id?: string;
  revision: number;
  published?: boolean;
  contactName: string;
  contactPhone: string;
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
