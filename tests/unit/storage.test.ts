import { describe, expect, it, vi } from 'vitest';
import COS from 'cos-nodejs-sdk-v5';
import {
  assetKey,
  assertObjectKey,
  CosObjectStore,
  MemoryObjectStore,
} from '../../packages/storage/src';
import { loadEnvironment } from '../../packages/config/src';
const env = loadEnvironment({
  DATABASE_URL: 'postgresql://test:test@localhost/test',
  REDIS_URL: 'redis://localhost',
  CHANNEL_ENCRYPTION_KEY: '1'.repeat(64),
  STORAGE_DRIVER: 'cos',
  COS_SECRET_ID: 'fake-id',
  COS_SECRET_KEY: 'fake-secret',
  COS_BUCKET: 'test-1250000000',
});
describe('COS 存储适配边界', () => {
  it('素材键包含工作空间并拒绝路径穿越', () => {
    expect(assetKey('hotel-ai', 'workspace-a', 'png')).toMatch(
      /^hotel-ai\/workspaces\/workspace-a\/.+\.png$/,
    );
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
    const key = 'hotel-ai/workspaces/a/test.png';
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
});
