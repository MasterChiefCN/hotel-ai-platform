import { isVideoProtocol, type VideoProfile, type VideoProtocol } from './video-tools';
export type ModelProtocol =
  'unconfigured' | 'chat_completions' | 'images_generations' | VideoProtocol;
export type ModelKind = 'text' | 'image-generation';
export type PlatformModelKind = ModelKind | 'video-generation';
export function matchesModelProtocol(kind: string, protocol: string) {
  if (kind === 'video-generation') return isVideoProtocol(protocol);
  if (kind === 'text') return protocol === 'chat_completions';
  return kind === 'image-generation' && protocol === 'images_generations';
}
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
  capabilities: PlatformModelKind[];
  imageInput: import('./references').ImageInput;
  maxReferenceImages: number;
  imageSizes: string[];
  defaultImageSize: string;
  videoProfiles?: VideoProfile[];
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
  kind: PlatformModelKind;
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
  creditRates: CreditRates | null;
}
export interface ConnectionTestResult {
  success: boolean;
  code: string;
  message: string;
  elapsedMs: number;
  mayHaveIncurredCost: true;
}
