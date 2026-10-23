import { z } from 'zod';
import type { StorageSettings } from '@prisma/client';
import { decryptSecret } from '../../security/src';
import type { CosConfig } from './index';

const credential = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[\x21-\x7e]+$/);
export const cosCredentialsSchema = z
  .object({
    secretId: credential,
    secretKey: credential,
    securityToken: credential.optional(),
  })
  .strict();
export const cosFieldsSchema = z.object({
  bucket: z
    .string()
    .max(100)
    .regex(/^[a-z0-9][a-z0-9-]{0,61}-[0-9]+$/, '桶名称须包含 APPID 后缀'),
  region: z
    .string()
    .max(60)
    .regex(/^[a-z]{2}(-[a-z0-9]+)+$/, '填写地域标识，例如 ap-guangzhou'),
  prefix: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
  signedUrlTtlSeconds: z.number().int().min(1).max(3600),
});
export function cosConfiguration(settings: StorageSettings, encryptionKey: string): CosConfig {
  if (!settings.encryptedCredentials) throw new Error('COS 凭据尚未配置');
  return {
    ...cosFieldsSchema.parse(settings),
    ...cosCredentialsSchema.parse(
      JSON.parse(
        decryptSecret(
          settings.encryptedCredentials,
          encryptionKey,
          `storage:cos:credentials:v${settings.encryptionKeyVersion}`,
        ),
      ),
    ),
  };
}
