import COS from 'cos-nodejs-sdk-v5';
import { randomUUID } from 'node:crypto';
import type { Environment } from '../../config/src';

export interface ObjectStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  signedDownloadUrl(key: string, expiresIn?: number): Promise<string>;
  delete(key: string): Promise<void>;
}

export function assertObjectKey(key: string): void {
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$/.test(key) ||
    key.split('/').some((v) => v === '..' || v === '.' || v === '')
  ) {
    throw new Error('无效对象键');
  }
}
export function assetKey(prefix: string, workspaceId: string, extension: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(workspaceId) || !/^[a-z0-9]{1,8}$/.test(extension))
    throw new Error('无效素材标识');
  const key = `${prefix}/workspaces/${workspaceId}/${randomUUID()}.${extension}`;
  assertObjectKey(key);
  return key;
}

// 仅用于无外部凭据的本地开发和测试，不提供可访问的下载链接。
export class MemoryObjectStore implements ObjectStore {
  private readonly objects = new Map<string, Buffer>();
  async put(key: string, body: Buffer, _contentType: string): Promise<void> {
    assertObjectKey(key);
    this.objects.set(key, Buffer.from(body));
  }
  async signedDownloadUrl(_key: string): Promise<string> {
    throw new Error('内存存储不支持下载链接；请切换到 COS');
  }
  async delete(key: string): Promise<void> {
    assertObjectKey(key);
    this.objects.delete(key);
  }
  readForTest(key: string): Buffer | undefined {
    const value = this.objects.get(key);
    return value && Buffer.from(value);
  }
}

export class CosObjectStore implements ObjectStore {
  private readonly client: COS;
  constructor(
    private readonly env: Environment,
    client?: COS,
  ) {
    this.client =
      client ??
      new COS({
        SecretId: env.COS_SECRET_ID,
        SecretKey: env.COS_SECRET_KEY,
        ...(env.COS_SECURITY_TOKEN ? { SecurityToken: env.COS_SECURITY_TOKEN } : {}),
      });
  }
  private location(key: string) {
    assertObjectKey(key);
    if (!key.startsWith(`${this.env.COS_PREFIX}/workspaces/`))
      throw new Error('对象键不属于当前应用前缀');
    return { Bucket: this.env.COS_BUCKET, Region: this.env.COS_REGION, Key: key };
  }
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.putObject({ ...this.location(key), Body: body, ContentType: contentType });
  }
  async signedDownloadUrl(
    key: string,
    expiresIn = this.env.COS_SIGNED_URL_TTL_SECONDS,
  ): Promise<string> {
    if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600)
      throw new Error('签名有效期必须为 1–3600 秒');
    return new Promise((resolve, reject) => {
      this.client.getObjectUrl(
        { ...this.location(key), Sign: true, Protocol: 'https:', Expires: expiresIn },
        (error, data) => {
          if (error) reject(error);
          else resolve(data.Url);
        },
      );
    });
  }
  async delete(key: string): Promise<void> {
    await this.client.deleteObject(this.location(key));
  }
}

export function createObjectStore(env: Environment): ObjectStore {
  return env.STORAGE_DRIVER === 'cos' ? new CosObjectStore(env) : new MemoryObjectStore();
}
