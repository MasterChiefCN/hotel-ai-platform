export interface StorageView {
  enabled: boolean;
  activeDriver: 'local' | 'cos';
  revision: number;
  bucket: string;
  region: string;
  endpoint: string;
  cdnDomain: string | null;
  prefix: string;
  signedUrlTtlSeconds: number;
  hasCredentials: boolean;
  hasSecurityToken: boolean;
  testedAt: string | null;
}
