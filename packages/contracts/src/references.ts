export const REFERENCE_MAX_BYTES = 10 * 1024 * 1024;
export const REFERENCE_MAX_FILES = 30;
export const REFERENCE_UPLOAD_PATH = '/api/v1/generations/references';
export const REFERENCE_UPLOAD_BODY_LIMIT = REFERENCE_MAX_BYTES + 65536;
export type ImageInput = 'none' | 'auto' | 'base64' | 'multipart';
export interface ReferenceView {
  id: string;
  contentType: string;
  sizeBytes: string;
  width: number;
  height: number;
  expiresAt: string | null;
  available: boolean;
  cleanupError: string | null;
}
