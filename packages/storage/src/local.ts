import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { keyedHash, safeEqual } from '../../security/src';
import { assertObjectKey, type ObjectStore } from './index';

export class InvalidVideoRange extends Error {
  constructor(readonly size: number) {
    super('无效视频范围');
  }
}

function videoRange(value: string, size: number) {
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(value);
  if (!match || (!match[1] && !match[2]) || size === 0) throw new InvalidVideoRange(size);
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start > end) throw new InvalidVideoRange(size);
  return { start, end };
}

// 单文件封装元数据和内容，通过同目录 rename 原子替换；从不暴露静态文件目录。
export class LocalObjectStore implements ObjectStore {
  constructor(
    private readonly directory: string,
    private readonly signingKey: string,
  ) {}
  private async file(key: string, create = false) {
    assertObjectKey(key);
    if (create) await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const root = await realpath(this.directory);
    let parent = root;
    const parts = key.split('/');
    for (const part of parts.slice(0, -1)) {
      parent = join(parent, part);
      let stat;
      try {
        stat = await lstat(parent);
      } catch (error) {
        if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        try {
          await mkdir(parent, { mode: 0o700 });
        } catch (failure) {
          if ((failure as NodeJS.ErrnoException).code !== 'EEXIST') throw failure;
        }
        stat = await lstat(parent);
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('无效存储路径');
    }
    const file = join(parent, `${parts.at(-1)}.object`);
    try {
      if ((await lstat(file)).isSymbolicLink()) throw new Error('无效存储路径');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return file;
  }
  async put(key: string, body: Buffer, contentType: string) {
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(contentType)) throw new Error('无效内容类型');
    const file = await this.file(key, true);
    const temporary = `${file}.${randomUUID()}.tmp`;
    const metadata = Buffer.from(JSON.stringify({ contentType }));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(metadata.length);
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(Buffer.concat([length, metadata, body]));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  async signedDownloadUrl(key: string, expiresIn = 300) {
    assertObjectKey(key);
    if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600)
      throw new Error('签名有效期必须为 1–3600 秒');
    const expires = String(Math.floor(Date.now() / 1000) + expiresIn);
    const signature = keyedHash(this.signingKey, 'local-download:v1', `${key}\0${expires}`);
    return `/api/v1/storage/local-download?${new URLSearchParams({ key, expires, signature })}`;
  }
  verifyDownload(key: string, expires: string, signature: string) {
    try {
      assertObjectKey(key);
      const remaining = Number(expires) - Math.floor(Date.now() / 1000);
      return (
        /^\d{10,12}$/.test(expires) &&
        remaining > 0 &&
        remaining <= 3600 &&
        safeEqual(signature, keyedHash(this.signingKey, 'local-download:v1', `${key}\0${expires}`))
      );
    } catch {
      return false;
    }
  }
  async read(key: string, range?: string) {
    const handle = await open(await this.file(key), 'r');
    try {
      const length = Buffer.alloc(4);
      if ((await handle.read(length, 0, 4, 0)).bytesRead !== 4) throw new Error('无效素材');
      const size = length.readUInt32BE();
      if (size < 1 || size > 4096) throw new Error('无效素材');
      const metadata = Buffer.alloc(size);
      if ((await handle.read(metadata, 0, size, 4)).bytesRead !== size) throw new Error('无效素材');
      const { contentType } = JSON.parse(metadata.toString()) as { contentType: string };
      if (!/^[\w.+-]+\/[\w.+-]+$/.test(contentType)) throw new Error('无效素材');
      const sizeBytes = (await handle.stat()).size - 4 - size;
      if (sizeBytes < 0) throw new Error('无效素材');
      const selected = range && contentType === 'video/mp4' ? videoRange(range, sizeBytes) : null;
      const stream = handle.createReadStream(
        selected
          ? { start: 4 + size + selected.start, end: 4 + size + selected.end }
          : { start: 4 + size },
      );
      return { contentType, sizeBytes, stream, range: selected };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
  async delete(key: string) {
    try {
      await rm(await this.file(key), { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  async get(key: string, maximum: number) {
    const result = await this.read(key);
    if (result.sizeBytes > maximum) {
      result.stream.destroy();
      throw new Error('素材过大');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of result.stream) {
      const bytes = Buffer.from(chunk as Buffer);
      size += bytes.length;
      if (size > maximum) {
        result.stream.destroy();
        throw new Error('素材过大');
      }
      chunks.push(bytes);
    }
    return Buffer.concat(chunks);
  }
}
