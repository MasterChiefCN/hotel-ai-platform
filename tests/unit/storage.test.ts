import { describe, expect, it, vi } from 'vitest';
import COS from 'cos-nodejs-sdk-v5';
import type { Writable } from 'node:stream';
import { cosFieldsSchema } from '../../packages/storage/src/settings';
import {
  assetKey,
  assertObjectKey,
  CosObjectStore,
  MemoryObjectStore,
} from '../../packages/storage/src';
const env = {
  secretId: 'fake-id',
  secretKey: 'fake-secret',
  bucket: 'test-1250000000',
  region: 'ap-guangzhou',
  endpoint: 'https://test-1250000000.cos.ap-guangzhou.myqcloud.com',
  cdnDomain: null,
  prefix: 'hotel-ai',
  signedUrlTtlSeconds: 300,
};
describe('COS 存储适配边界', () => {
  it('读取参考图始终走 Endpoint，并拒绝超过上限的源文件', async () => {
    const client = new COS({ SecretId: 'fake', SecretKey: 'fake' });
    const get = vi.spyOn(client, 'getObject').mockImplementation(async (params) => {
      (params.Output as Writable).end(Buffer.from('source-image'));
      return {} as never;
    });
    const store = new CosObjectStore(
      { ...env, endpoint: 'https://cos.example.com', cdnDomain: 'https://cdn.example.com' },
      client,
    );
    const key = 'hotel-ai/users/user-a/references/image.png';
    expect(await store.get(key, 100)).toEqual(Buffer.from('source-image'));
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        Key: key,
        Domain: 'cos.example.com',
      }),
    );
    await expect(store.get(key, 5)).rejects.toThrow('素材过大');
  });
  it('素材键包含用户并拒绝路径穿越', () => {
    expect(assetKey('hotel-ai', 'user-a', 'png')).toMatch(/^hotel-ai\/users\/user-a\/.+\.png$/);
    expect(() => assetKey('hotel-ai', '../other', 'png')).toThrow();
    expect(() => assertObjectKey('hotel-ai/../secret')).toThrow();
  });
  it('内存适配器复制数据且不伪造下载地址', async () => {
    const store = new MemoryObjectStore();
    const bytes = Buffer.from('image');
    await store.put('test/a.png', bytes, 'image/png');
    bytes.fill(0);
    expect(store.readForTest('test/a.png')?.toString()).toBe('image');
    await expect(store.signedDownloadUrl('test/a.png')).rejects.toThrow('COS');
    await store.delete('test/a.png');
    expect(store.readForTest('test/a.png')).toBeUndefined();
  });
  it('以服务端桶配置上传并签发短期 HTTPS 链接', async () => {
    const client = new COS({ SecretId: 'fake-id', SecretKey: 'fake-secret' });
    const put = vi.spyOn(client, 'putObject').mockResolvedValue({} as never);
    const sign = vi.spyOn(client, 'getObjectUrl').mockImplementation((_options, callback) => {
      callback!(null as never, { Url: 'https://test.example/signed' } as never);
      return '' as never;
    });
    const store = new CosObjectStore(env, client);
    const key = 'hotel-ai/users/a/test.png';
    await store.put(key, Buffer.from('test'), 'image/png');
    expect(put).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'test-1250000000',
        ContentType: 'image/png',
        Key: key,
        Domain: 'test-1250000000.cos.ap-guangzhou.myqcloud.com',
      }),
    );
    await expect(store.signedDownloadUrl(key, 120)).resolves.toBe('https://test.example/signed');
    expect(sign).toHaveBeenCalledWith(
      expect.objectContaining({
        Expires: 120,
        Sign: true,
        Protocol: 'https:',
        Domain: 'test-1250000000.cos.ap-guangzhou.myqcloud.com',
      }),
      expect.any(Function),
    );
    await expect(store.signedDownloadUrl(key, 99999)).rejects.toThrow('有效期');
    await expect(store.put('other/test.png', Buffer.from('x'), 'image/png')).rejects.toThrow(
      '前缀',
    );
  });
  it('商城图片使用独立对象目录和 COS 源站', async () => {
    const client = new COS({ SecretId: 'fake', SecretKey: 'fake' });
    const put = vi.spyOn(client, 'putObject').mockResolvedValue({} as never);
    const del = vi.spyOn(client, 'deleteObject').mockResolvedValue({} as never);
    const store = new CosObjectStore({ ...env, endpoint: 'https://cos.example.com' }, client);
    const key = 'hotel-ai/promotion-products/cover.webp';
    await store.put(key, Buffer.from('thumbnail'), 'image/webp');
    await store.delete(key);
    for (const operation of [put, del])
      expect(operation).toHaveBeenCalledWith(
        expect.objectContaining({ Key: key, Domain: 'cos.example.com' }),
      );
  });
  it('配置公开 CDN 后只生成无签名下载链接，上传、删除和桶检查始终使用 Endpoint', async () => {
    const client = new COS({ SecretId: 'fake-id', SecretKey: 'fake-secret' });
    const sign = vi.spyOn(client, 'getObjectUrl');
    const key = 'hotel-ai/users/user-a/image.png';
    const store = new CosObjectStore(
      { ...env, endpoint: 'https://cos.example.com', cdnDomain: 'https://cdn.example.com' },
      client,
    );
    expect(store.publicDownloads).toBe(true);
    expect(await store.signedDownloadUrl(key)).toBe(`https://cdn.example.com/${key}`);
    expect(sign).not.toHaveBeenCalled();
    await expect(store.signedDownloadUrl('other/file.png')).rejects.toThrow('前缀');
    await expect(store.signedDownloadUrl('hotel-ai/users/a/../b')).rejects.toThrow('对象键');
    const put = vi.spyOn(client, 'putObject').mockResolvedValue({} as never);
    const remove = vi.spyOn(client, 'deleteObject').mockResolvedValue({} as never);
    await store.put(key, Buffer.from('test'), 'image/png');
    await store.delete(key);
    for (const operation of [put, remove])
      expect(operation).toHaveBeenCalledWith(
        expect.objectContaining({
          Domain: 'cos.example.com',
          Key: key,
        }),
      );
  });
  it('未配置 CDN 的真实 SDK 链接支持官方和自定义 Endpoint，保留签名和临时 Token', async () => {
    for (const endpoint of [
      'https://test-1250000000.cos.ap-guangzhou.tencentcos.cn',
      'https://cos.example.com',
    ]) {
      const store = new CosObjectStore({
        ...env,
        endpoint,
        securityToken: 'temporary-test-token',
      });
      const url = new URL(await store.signedDownloadUrl('hotel-ai/users/a/file.png', 120));
      expect(store.publicDownloads).toBe(false);
      expect(url.origin).toBe(endpoint);
      expect(url.searchParams.get('q-signature')).toMatch(/^[a-f0-9]+$/);
      expect(url.searchParams.get('q-header-list')).toBe('host');
      expect(url.searchParams.get('x-cos-security-token')).toBe('temporary-test-token');
      const times = url.searchParams.get('q-sign-time')!.split(';').map(Number);
      expect(times[1]! - times[0]!).toBe(120);
    }
  });
  it('域名归一化；Endpoint 必填且支持自定义域名；CDN 可留空，拒绝非 HTTPS/路径/凭据/内网', () => {
    expect(
      cosFieldsSchema.parse({
        ...env,
        endpoint: env.endpoint.slice(8) + '/',
        cdnDomain: ' HTTPS://CDN.Example.com/ ',
      }),
    ).toMatchObject({ endpoint: env.endpoint, cdnDomain: 'https://cdn.example.com' });
    expect(cosFieldsSchema.parse({ ...env, cdnDomain: '  ' }).cdnDomain).toBeNull();
    expect(cosFieldsSchema.safeParse({ ...env, endpoint: undefined }).success).toBe(false);
    for (const value of [
      '',
      'http://cdn.example.com',
      'https://127.0.0.1',
      'https://cdn.example.com/private',
      'https://cdn.example.com/a/..',
      'https://cdn.example.com?token=a',
      'https://cdn.example.com#hash',
      'https://user:password@cdn.example.com',
      'https://cdn.example.com:443',
      'https://cdn.example.com.evil.invalid',
      'https://cdn.local',
      'https://cdn.example.com/{Bucket}',
      'https://cdn.example.com\\path',
    ]) {
      expect(cosFieldsSchema.safeParse({ ...env, endpoint: value }).success).toBe(false);
      if (value)
        expect(cosFieldsSchema.safeParse({ ...env, cdnDomain: value }).success).toBe(false);
    }
    expect(cosFieldsSchema.parse({ ...env, endpoint: ' COS.Example.com/ ' }).endpoint).toBe(
      'https://cos.example.com',
    );
  });
  it('COS 测试验证私有 ACL 和实际字节，成功后删除临时对象', async () => {
    const client = new COS({ SecretId: 'fake-id', SecretKey: 'fake-secret' });
    const acl = vi
      .spyOn(client, 'getBucketAcl')
      .mockResolvedValue({ ACL: 'private', Grants: [] } as never);
    let uploaded = Buffer.alloc(0);
    const put = vi.spyOn(client, 'putObject').mockImplementation(async (options) => {
      uploaded = Buffer.from(options.Body as Buffer);
      return {} as never;
    });
    vi.spyOn(client, 'getObject').mockImplementation(async () => ({ Body: uploaded }) as never);
    const remove = vi.spyOn(client, 'deleteObject').mockResolvedValue({} as never);
    await new CosObjectStore(
      { ...env, endpoint: 'https://cos.example.com' },
      client,
    ).testConnection('admin-a');
    expect(acl).toHaveBeenCalledWith(expect.objectContaining({ Domain: 'cos.example.com' }));
    expect(put).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({
        Key: expect.stringMatching(/^hotel-ai\/users\/admin-a\/.+\.txt$/),
      }),
    );
    acl.mockResolvedValue({ ACL: 'public-read', Grants: [] } as never);
    await expect(new CosObjectStore(env, client).testConnection('admin-a')).rejects.toThrow('私有');
    acl.mockResolvedValue({
      ACL: 'private',
      Grants: [{ Grantee: { ID: 'qcs::cam::anyone:anyone' }, Permission: 'WRITE' }],
    } as never);
    await expect(new CosObjectStore(env, client).testConnection('admin-a')).rejects.toThrow('私有');
    expect(put).toHaveBeenCalledTimes(1);
  });
  it('COS 测试读取失败也尝试清理，清理失败不能显示测试通过', async () => {
    const client = new COS({ SecretId: 'fake-id', SecretKey: 'fake-secret' });
    vi.spyOn(client, 'getBucketAcl').mockResolvedValue({ ACL: 'private', Grants: [] } as never);
    vi.spyOn(client, 'putObject').mockResolvedValue({} as never);
    vi.spyOn(client, 'getObject').mockRejectedValue(new Error('read failed'));
    const remove = vi.spyOn(client, 'deleteObject').mockResolvedValue({} as never);
    await expect(new CosObjectStore(env, client).testConnection('admin-a')).rejects.toThrow(
      'read failed',
    );
    expect(remove).toHaveBeenCalledTimes(1);
    vi.spyOn(client, 'getObject').mockResolvedValue({ Body: Buffer.from('wrong') } as never);
    remove.mockRejectedValue(new Error('delete failed'));
    await expect(new CosObjectStore(env, client).testConnection('admin-a')).rejects.toThrow(
      'delete failed',
    );
  });
});
