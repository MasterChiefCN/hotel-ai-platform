export const MATERIAL_UPLOAD_PATH = '/api/v1/materials';
export const MATERIAL_IMAGE_MAX_BYTES = 16 * 1024 * 1024;
export const MATERIAL_THUMB_MAX_BYTES = 256 * 1024;
export const MATERIAL_GENERATION_RESERVE = MATERIAL_IMAGE_MAX_BYTES + MATERIAL_THUMB_MAX_BYTES;
export const MATERIAL_PAGE_SIZES = [20, 40, 60] as const;
export const MATERIAL_NAME_MAX = 255;
export const MATERIAL_FOLDER_NAME_MAX = 60;
export const UNFILED_MATERIALS = 'unfiled';
export const BYTES_PER_GIB = 1024 ** 3;
export const MAX_MATERIAL_QUOTA_GIB = 1024;
export interface MaterialFolderView {
  id: string;
  name: string;
}
export type MaterialPageSize = (typeof MATERIAL_PAGE_SIZES)[number];
export type MaterialSortField = 'createdAt' | 'size';
export interface MaterialSourceCounts {
  all: number;
  UPLOAD: number;
  AIGC: number;
  OTA_RENDER: number;
}
export interface MaterialView {
  id: string;
  name: string;
  folderId: string | null;
  source: 'UPLOAD' | 'AIGC' | 'OTA_RENDER';
  state: string;
  width: number | null;
  height: number | null;
  contentType: string;
  sizeBytes: string;
  totalBytes: string;
  createdAt: string;
  requestId: string | null;
  thumbnailUrl: string | null;
  thumbnailPending?: boolean;
  cleanupError: string | null;
}
export interface MaterialSummary {
  quotaBytes: string;
  quotaSource: 'PLAN' | 'PERSONAL' | 'PLATFORM_DEFAULT';
  usedBytes: string;
  reservedBytes: string;
  availableBytes: string;
  uploadBytes: string;
  generatedBytes: string;
  count: number;
  revision: number;
  quotaOverride: string | null;
  countsBySource?: MaterialSourceCounts;
}
export const materialQuotaSourceLabels: Record<MaterialSummary['quotaSource'], string> = {
  PLAN: '套餐',
  PERSONAL: '个人设置',
  PLATFORM_DEFAULT: '平台默认',
};
export interface MaterialPage {
  items: MaterialView[];
  page: number;
  total: number;
  pageSize?: number;
}
export interface MaterialSettingsView {
  defaultQuotaBytes: string;
  revision: number;
}
export interface MaterialUsagePage {
  items: (MaterialSummary & { userId: string; username: string; email: string | null })[];
  total: number;
  page: number;
  totals: { usedBytes: string; count: number; fullUsers: number; pending: number; failed: number };
}
export function storageSize(value: string | number | bigint) {
  const bytes = Number(value);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < BYTES_PER_GIB) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / BYTES_PER_GIB).toFixed(2)} GB`;
}

export function planMaterialQuotaLabel(bytes: string | null) {
  if (bytes === null) return '素材库容量 · 继承平台默认';
  return `${Number(bytes) / BYTES_PER_GIB} GB 素材库容量`;
}
