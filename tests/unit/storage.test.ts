import { describe, expect, it, vi } from 'vitest';
import COS from 'cos-nodejs-sdk-v5';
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
  prefix: 'hotel-ai',
  signedUrlTtlSeconds: 300,
};
describe('COS 存储适配边界', () => {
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
      expect.objectContaining({ Bucket: 'test-1250000000', ContentType: 'image/png', Key: key }),
    );
    await expect(store.signedDownloadUrl(key, 120)).resolves.toBe('https://test.example/signed');
    expect(sign).toHaveBeenCalledWith(
      expect.objectContaining({ Expires: 120, Sign: true, Protocol: 'https:' }),
      expect.any(Function),
    );
    await expect(store.signedDownloadUrl(key, 99999)).rejects.toThrow('有效期');
    await expect(store.put('other/test.png', Buffer.from('x'), 'image/png')).rejects.toThrow(
      '前缀',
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
    await new CosObjectStore(env, client).testConnection('admin-a');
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
