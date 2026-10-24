import { z } from 'zod';
import type { StorageSettings } from '@prisma/client';
import { decryptSecret } from '../../security/src';
import type { CosConfig } from './index';
import { isCosEndpoint, normalizeStorageDomain } from './domains';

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
const domain = z
  .string()
  .max(270)
  .transform((value, ctx) => {
    try {
      return normalizeStorageDomain(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: '填写 HTTPS 根域名，不含路径、端口或参数' });
      return z.NEVER;
    }
  });
export const cosFieldsSchema = z
  .object({
    bucket: z
      .string()
      .max(100)
      .regex(/^[a-z0-9][a-z0-9-]{0,61}-[0-9]+$/, '桶名称须包含 APPID 后缀'),
    region: z
      .string()
      .max(60)
      .regex(/^[a-z]{2}(-[a-z0-9]+)+$/, '填写地域标识，例如 ap-guangzhou'),
    endpoint: domain,
    cdnDomain: z.preprocess(
      (value) => (typeof value === 'string' && !value.trim() ? null : value),
      domain.nullish().transform((value) => value ?? null),
    ),
    prefix: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
    signedUrlTtlSeconds: z.number().int().min(1).max(3600),
  })
  .refine((value) => isCosEndpoint(value.endpoint, value.bucket, value.region), {
    path: ['endpoint'],
    message: 'Endpoint 须为与桶和地域匹配的腾讯云 COS 源站域名',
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
