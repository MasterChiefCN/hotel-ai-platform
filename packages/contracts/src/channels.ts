export type ModelProtocol = 'unconfigured' | 'chat_completions' | 'images_generations';
export type ModelKind = 'text' | 'image-generation';
export interface ChannelView {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  timeoutMs: number;
  configurationVersion: number;
  hasApiKey: boolean;
  encryptionKeyVersion: number;
  lastSyncedAt: string | null;
  archivedAt: string | null;
  modelCount: number;
}
export interface UpstreamModelView {
  id: string;
  providerId: string;
  upstreamId: string;
  protocol: ModelProtocol;
  capabilities: ModelKind[];
  imageInput: import('./references').ImageInput;
  maxReferenceImages: number;
  imageSizes: string[];
  defaultImageSize: string;
  enabled: boolean;
  available: boolean;
  source: 'manual' | 'sync';
  lastSeenAt: string | null;
}
export interface ChannelDetail extends ChannelView {
  models: UpstreamModelView[];
  syncPreview: null | {
    configurationVersion: number;
    fetchedAt: string;
    models: string[];
    added: string[];
    missing: string[];
    restored: string[];
    unchanged: number;
  };
}
export type CreditRates =
  | {
      schemaVersion: 1;
      kind: 'text';
      inputPerMillion: string;
      cachedInputPerMillion: string;
      outputPerMillion: string;
    }
  | {
      schemaVersion: 1;
      kind: 'image-generation';
      images: { size: string; quality: string; credits: string; editCredits?: string }[];
    }
  | {
      schemaVersion: 2;
      kind: 'image-generation';
      creditsPerImage: string;
    };
export type CurrentCreditRates = Exclude<
  CreditRates,
  { kind: 'image-generation'; schemaVersion: 1 }
>;
export interface PlatformModelView {
  id: string;
  slug: string;
  name: string;
  kind: ModelKind;
  enabled: boolean;
  routes: {
    id: string;
    providerModelId: string;
    priority: number;
    enabled: boolean;
    providerName: string;
    upstreamId: string;
    usable: boolean;
  }[];
  prices: { id: string; version: number; creditRates: CreditRates; effectiveAt: string }[];
}
export interface ConnectionTestResult {
  success: boolean;
  code: string;
  message: string;
  elapsedMs: number;
  mayHaveIncurredCost: true;
}
