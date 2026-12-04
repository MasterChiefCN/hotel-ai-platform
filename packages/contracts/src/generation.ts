import type { CurrentCreditRates, ModelKind } from './channels';
export type GenerationPhase = 'waiting' | 'thinking' | 'generating';
export const generationPhaseLabel: Record<GenerationPhase, string> = {
  waiting: '正在等待模型响应…',
  thinking: '模型正在思考，请稍候…',
  generating: '正在生成内容…',
};
export interface GenerationModel {
  id: string;
  name: string;
  kind: ModelKind;
  rates: CurrentCreditRates;
  maxReferenceImages: number;
  imageSizes: string[];
  defaultImageSize: string;
}
// Public business capabilities contain no model identity or selectable catalog.
export type GenerationCapabilities = Pick<
  GenerationModel,
  'kind' | 'rates' | 'maxReferenceImages' | 'imageSizes' | 'defaultImageSize'
>;
export interface GlobalGenerationSettings {
  revision: number;
  limits: import('./generation-limits').GenerationLimits;
  textModelId: string | null;
  imageModelId: string | null;
  videoModelId?: string | null;
  videoModels?: import('./video-tools').GlobalVideoModel[];
  models: GenerationModel[];
}
export interface GenerationInput {
  kind: ModelKind;
  prompt: string;
  maxOutputTokens?: number | null;
  size: string;
  quality: string;
  referenceIds?: string[];
  materialIds?: string[];
}
export interface AssetDownloadView {
  url: string;
  // 公开 CDN 链接没有应用签名有效期。
  expiresIn: number | null;
}
export interface GenerationView {
  id: string;
  modelName: string;
  kind: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';
  errorCode: string | null;
  createdAt: string;
  completedAt: string | null;
  reserved: string;
  charged: string;
  text: string | null;
  assets: { id: string; contentType: string; sizeBytes: string; available?: boolean }[];
  references: import('./references').ReferenceView[];
  usage: {
    inputTokens: string | null;
    cachedInputTokens: string | null;
    outputTokens: string | null;
    imageCount: number | null;
    costAmount: string | null;
    costCurrency: string | null;
  } | null;
}
export const generationStatus: Record<GenerationView['status'], string> = {
  PENDING: '等待处理',
  RUNNING: '生成中',
  SUCCEEDED: '已完成',
  FAILED: '失败',
  UNKNOWN: '等待核对',
};
export function generationFailureMessage(code: string | null) {
  const cause = code?.includes('TIMEOUT')
    ? '请求超时'
    : code === 'NETWORK_ERROR'
      ? '网络连接异常'
      : code === 'OUTPUT_LIMIT_REACHED'
        ? '已达到生成长度上限'
        : '生成失败';
  return cause + '，本次失败调用不收积分，可以重试。';
}
export interface GenerationReconciliationItem {
  id: string;
  username: string;
  modelName: string;
  createdAt: string;
  billingMode: 'RESERVED' | 'POSTPAID';
  reserved: string;
  errorCode: string | null;
  upstreamRequestId: string | null;
}
export interface GenerationReconciliationPage {
  page: number;
  total: number;
  items: GenerationReconciliationItem[];
}
