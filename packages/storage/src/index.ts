import COS from 'cos-nodejs-sdk-v5';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
export { LocalObjectStore } from './local';

export interface CosConfig {
  secretId: string;
  secretKey: string;
  securityToken?: string;
  bucket: string;
  region: string;
  endpoint: string;
  cdnDomain: string | null;
  prefix: string;
  signedUrlTtlSeconds: number;
}

export interface ObjectStore {
  readonly publicDownloads?: boolean;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  signedDownloadUrl(key: string, expiresIn?: number): Promise<string>;
  delete(key: string): Promise<void>;
  get?(key: string, maximum: number): Promise<Buffer>;
}

export function assertObjectKey(key: string): void {
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$/.test(key) ||
    key.split('/').some((v) => v === '..' || v === '.' || v === '')
  ) {
    throw new Error('无效对象键');
  }
}
export function assetKey(prefix: string, userId: string, extension: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId) || !/^[a-z0-9]{1,8}$/.test(extension))
    throw new Error('无效素材标识');
  const key = `${prefix}/users/${userId}/${randomUUID()}.${extension}`;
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
  async get(key: string, maximum: number) {
    assertObjectKey(key);
    const bytes = this.objects.get(key);
    if (!bytes || bytes.length > maximum) throw new Error('素材无法读取或过大');
    return Buffer.from(bytes);
  }
}

export class CosObjectStore implements ObjectStore {
  get publicDownloads() {
    return Boolean(this.config.cdnDomain);
  }
  private readonly client: COS;
  constructor(
    private readonly config: CosConfig,
    client?: COS,
  ) {
    this.client =
      client ??
      new COS({
        SecretId: config.secretId,
        SecretKey: config.secretKey,
        ...(config.securityToken ? { SecurityToken: config.securityToken } : {}),
        Protocol: 'https:',
        Domain: new URL(config.endpoint).hostname,
        AutoSwitchHost: false,
        Timeout: 10000,
        FollowRedirect: false,
      });
  }
  private location(key: string) {
    assertObjectKey(key);
    const [prefix, directory, name] = key.split('/');
    const allowed =
      directory === 'users' || directory === 'announcements' || directory === 'promotion-products';
    if (prefix !== this.config.prefix || !name || !allowed)
      throw new Error('对象键不属于当前应用前缀');
    return {
      Bucket: this.config.bucket,
      Region: this.config.region,
      Key: key,
      Domain: new URL(this.config.endpoint).hostname,
    };
  }
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.putObject({ ...this.location(key), Body: body, ContentType: contentType });
  }
  async signedDownloadUrl(
    key: string,
    expiresIn = this.config.signedUrlTtlSeconds,
  ): Promise<string> {
    const location = this.location(key);
    if (this.config.cdnDomain) return `${this.config.cdnDomain}/${key}`;
    if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600)
      throw new Error('签名有效期必须为 1–3600 秒');
    return new Promise((resolve, reject) => {
      this.client.getObjectUrl(
        { ...location, Sign: true, Protocol: 'https:', Expires: expiresIn },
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
  async get(key: string, maximum: number) {
    const location = this.location(key);
    let size = 0;
    const chunks: Buffer[] = [];
    const output = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > maximum) callback(new Error('素材过大'));
        else {
          chunks.push(Buffer.from(chunk));
          callback();
        }
      },
    });
    const completed = new Promise<void>((resolve, reject) => {
      output.once('finish', resolve);
      output.once('error', reject);
    });
    await Promise.all([this.client.getObject({ ...location, Output: output }), completed]);
    return Buffer.concat(chunks);
  }
  async testConnection(userId: string) {
    const bucket = {
      Bucket: this.config.bucket,
      Region: this.config.region,
      Domain: new URL(this.config.endpoint).hostname,
    };
    const acl = await this.client.getBucketAcl(bucket);
    if (
      acl.ACL !== 'private' ||
      acl.Grants.some(
        (grant) =>
          'URI' in grant.Grantee ||
          ('ID' in grant.Grantee && grant.Grantee.ID === 'qcs::cam::anyone:anyone'),
      )
    )
      throw new Error('存储桶必须为私有');
    const key = assetKey(this.config.prefix, userId, 'txt');
    const bytes = Buffer.from(`智宿AI storage check ${randomUUID()}`);
    try {
      await this.put(key, bytes, 'text/plain');
      const read = await this.client.getObject(this.location(key));
      if (!Buffer.from(read.Body).equals(bytes)) throw new Error('测试内容不一致');
    } finally {
      await this.delete(key);
    }
  }
}
