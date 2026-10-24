export const QUEUES = { maintenance: 'hotel-maintenance', generation: 'hotel-generation' } as const;
export type MaintenanceJob = { kind: 'heartbeat' | 'billing' };

// 保持业务入口稳定；具体适配器在渠道模块阶段实现。
export type ModelCapability = 'text' | 'image-generation' | 'image-edit';
export interface TokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  source: 'upstream' | 'estimated';
}
export interface TextModelPort {
  generate(input: {
    model: string;
    prompt: string;
    maxOutputTokens: number;
    requestId: string;
  }): Promise<{ text: string; usage: TokenUsage | null; upstreamRequestId?: string }>;
}
export interface ImageModelPort {
  generate(input: { model: string; prompt: string; count: number; requestId: string }): Promise<{
    images: Array<{ bytes: Buffer; contentType: string }>;
    upstreamRequestId?: string;
  }>;
}
