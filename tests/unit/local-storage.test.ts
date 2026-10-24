import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalObjectStore } from '../../packages/storage/src';

describe('本地私有持久化存储', () => {
  const directories: string[] = [];
  async function directory() {
    const path = await mkdtemp(join(tmpdir(), 'hotel-local-'));
    directories.push(path);
    return path;
  }
  const key = 'hotel-ai/users/user-a/image.png';
  afterEach(async () => {
    for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true });
  });
  it('实例重建后仍能读取原始字节与类型，替换写入不残留临时文件', async () => {
    const root = await directory();
    const store = new LocalObjectStore(root, '1'.repeat(64));
    await store.put(key, Buffer.from('before'), 'image/png');
    await store.put(key, Buffer.from('after'), 'image/webp');
    const restarted = new LocalObjectStore(root, '1'.repeat(64));
    const value = await restarted.read(key);
    const chunks: Buffer[] = [];
    for await (const chunk of value.stream) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe('after');
    expect(value).toMatchObject({ contentType: 'image/webp', sizeBytes: 5 });
    expect(await restarted.get(key, 5)).toEqual(Buffer.from('after'));
    await expect(restarted.get(key, 4)).rejects.toThrow('素材过大');
    await restarted.delete(key);
    await expect(restarted.read(key)).rejects.toThrow();
  });
  it('下载链接绑定对象、时间和密钥，不接受篡改、越界有效期或过期', async () => {
    const store = new LocalObjectStore(await directory(), '1'.repeat(64));
    const url = new URL(await store.signedDownloadUrl(key, 120), 'http://test.local');
    const expires = url.searchParams.get('expires')!;
    const signature = url.searchParams.get('signature')!;
    expect(store.verifyDownload(key, expires, signature)).toBe(true);
    expect(store.verifyDownload(key.replace('user-a', 'user-b'), expires, signature)).toBe(false);
    expect(store.verifyDownload(key, expires + '0', signature)).toBe(false);
    expect(store.verifyDownload(key, '1000000000', signature)).toBe(false);
    expect(new LocalObjectStore('.', '2'.repeat(64)).verifyDownload(key, expires, signature)).toBe(
      false,
    );
    await expect(store.signedDownloadUrl(key, 3601)).rejects.toThrow('有效期');
    await expect(store.signedDownloadUrl(key, 0)).rejects.toThrow('有效期');
  });
  it('拒绝路径穿越、控制字符和危险内容类型', async () => {
    const store = new LocalObjectStore(await directory(), '1'.repeat(64));
    for (const invalid of ['../secret', '/etc/passwd', 'a/../../secret', 'a\\secret', 'a//b']) {
      await expect(store.put(invalid, Buffer.from('x'), 'text/plain')).rejects.toThrow();
      await expect(store.delete(invalid)).rejects.toThrow();
    }
    await expect(store.put(key, Buffer.from('x'), 'text/plain\r\nX-Header: yes')).rejects.toThrow();
  });
  it('目录符号链接不能跳出存储根目录', async () => {
    const root = await directory();
    const outside = await directory();
    await symlink(outside, join(root, 'escape'), 'junction');
    const store = new LocalObjectStore(root, '1'.repeat(64));
    await expect(
      store.put('escape/file.txt', Buffer.from('private'), 'text/plain'),
    ).rejects.toThrow('路径');
    await expect(store.read('escape/file.txt')).rejects.toThrow('路径');
  });
});
