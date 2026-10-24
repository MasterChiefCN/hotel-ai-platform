import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient, ReferenceImage } from '@prisma/client';
import { lockAccount } from '../../billing/src/credits';
import { BillingError } from '../../billing/src/calendar';
import { normalizeReferenceImage } from '../../storage/src/reference-image';
import { StorageManager } from '../../storage/src/manager';
import {
  REFERENCE_MAX_BYTES,
  type ImageInput,
  type ReferenceView,
} from '../../contracts/src/references';

type Tx = Prisma.TransactionClient;
const day = 86400000;
const active = { status: { in: ['PENDING', 'RUNNING'] as ('PENDING' | 'RUNNING')[] } };
const available = (r: ReferenceImage, now = new Date()) => r.state === 'READY' && r.expiresAt > now;
export const referenceView = (r: ReferenceImage): ReferenceView => ({
  id: r.id,
  contentType: r.contentType,
  sizeBytes: r.sizeBytes.toString(),
  width: r.width,
  height: r.height,
  expiresAt: r.expiresAt.toISOString(),
  available: available(r),
  cleanupError: r.cleanupError,
});

export class ReferenceImages {
  constructor(
    readonly db: PrismaClient,
    readonly storage: StorageManager,
    readonly authorize: (tx: Tx, userId: string, sessionId: string) => Promise<void>,
  ) {}

  async upload(userId: string, sessionId: string, bytes: Buffer) {
    const image = await normalizeReferenceImage(bytes);
    const location = await this.storage.forWrite();
    const id = randomUUID();
    const objectKey = `${location.prefix}/users/${userId}/references/${id}.${image.extension}`;
    await this.db.$transaction(async (tx) => {
      await this.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const usage = await tx.referenceImage.aggregate({
        where: { userId, state: { not: 'DELETED' } },
        _count: true,
        _sum: { sizeBytes: true },
      });
      if (
        usage._count >= 100 ||
        (usage._sum.sizeBytes ?? 0n) + BigInt(image.bytes.length) > 500n * 1024n * 1024n
      )
        throw new BillingError(
          429,
          '参考图空间已满（最多 100 张、500 MiB），请删除不用的图片或等待清理',
        );
      const policy = await tx.storageSettings.findUniqueOrThrow({ where: { id: 'default' } });
      await tx.referenceImage.create({
        data: {
          id,
          userId,
          storageDriver: location.driver,
          bucket: location.bucket,
          region: location.region,
          objectKey,
          contentType: image.contentType,
          sizeBytes: BigInt(image.bytes.length),
          width: image.width,
          height: image.height,
          sha256: image.sha256,
          retentionDays: policy.referenceRetentionDays,
          expiresAt: new Date(Date.now() + day),
        },
      });
    });
    try {
      await location.store.put(objectKey, image.bytes, image.contentType);
      return await this.db.$transaction(async (tx) => {
        await this.authorize(tx, userId, sessionId);
        await lockAccount(tx, userId);
        const changed = await tx.referenceImage.updateMany({
          where: { id, userId, state: 'UPLOADING', expiresAt: { gt: new Date() } },
          data: { state: 'READY' },
        });
        if (!changed.count) throw new BillingError(409, '上传已失效，请重新上传');
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'reference.uploaded',
            targetType: 'ReferenceImage',
            targetId: id,
            detail: {
              contentType: image.contentType,
              sizeBytes: String(image.bytes.length),
              width: image.width,
              height: image.height,
            },
          },
        });
        return referenceView(await tx.referenceImage.findUniqueOrThrow({ where: { id } }));
      });
    } catch {
      // 即使 PUT 或提交结果不明，先保留位置再由幂等清理任务处理，不能丢失孤立文件。
      await this.db.referenceImage.updateMany({
        where: { id, state: 'UPLOADING' },
        data: { expiresAt: new Date(), cleanupError: 'UPLOAD_FAILED' },
      });
      throw new BillingError(502, '参考图上传未完成，请重试');
    }
  }
  async check(tx: Tx | PrismaClient, userId: string, ids: string[]) {
    if (!ids.length) return [];
    const refs = await tx.referenceImage.findMany({ where: { id: { in: ids }, userId } });
    if (refs.length !== ids.length || refs.some((r) => !available(r)))
      throw new BillingError(400, '参考图不存在、已过期或不属于当前账号，请重新上传');
    return ids.map((id) => refs.find((r) => r.id === id)!);
  }
  async bind(tx: Tx, userId: string, requestId: string, ids: string[]) {
    const refs = await this.check(tx, userId, ids);
    const policy = await tx.storageSettings.findUniqueOrThrow({ where: { id: 'default' } });
    for (const [position, ref] of refs.entries()) {
      await tx.requestReference.create({
        data: { requestId, referenceId: ref.id, userId, position },
      });
      await tx.referenceImage.update({
        where: { id: ref.id },
        data: {
          retentionDays: policy.referenceRetentionDays,
          expiresAt: new Date(
            Math.max(ref.expiresAt.getTime(), Date.now() + policy.referenceRetentionDays * day),
          ),
        },
      });
    }
  }
  async extend(tx: Tx, requestId: string, now = new Date()) {
    const refs = await tx.referenceImage.findMany({
      where: { state: 'READY', references: { some: { requestId } } },
    });
    for (const ref of refs)
      await tx.referenceImage.update({
        where: { id: ref.id },
        data: {
          expiresAt: new Date(
            Math.max(ref.expiresAt.getTime(), now.getTime() + ref.retentionDays * day),
          ),
        },
      });
  }
  async download(userId: string, id: string) {
    // 先锁用户再签发，清理和新绑定也取同一用户锁，防止边界时刻复用已删除文件。
    const ref = await this.db.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const refs = await this.check(tx, userId, [id]);
      return refs[0]!;
    });
    const store = await this.storage.forAsset(ref);
    const url = await store.signedDownloadUrl(ref.objectKey, 300);
    return { url, expiresIn: store.publicDownloads ? null : 300 };
  }
  async inputs(requestId: string, userId: string, mode: ImageInput) {
    const links = await this.db.requestReference.findMany({
      where: { requestId, userId },
      include: { reference: true },
      orderBy: { position: 'asc' },
    });
    const result: { url?: string; bytes?: Buffer; contentType: string; name: string }[] = [];
    for (const { reference: ref } of links) {
      if (ref.state !== 'READY') throw new BillingError(409, '参考图已不可用');
      const store = await this.storage.forAsset(ref);
      if (mode === 'auto' && store.publicDownloads) {
        const url = await store.signedDownloadUrl(ref.objectKey, 300);
        result.push({ url, contentType: ref.contentType, name: ref.objectKey.split('/').at(-1)! });
      } else {
        if (!store.get) throw new BillingError(409, '存储不支持读取参考图');
        const bytes = await store.get(ref.objectKey, REFERENCE_MAX_BYTES);
        if (
          BigInt(bytes.length) !== ref.sizeBytes ||
          createHash('sha256').update(bytes).digest('hex') !== ref.sha256
        )
          throw new BillingError(409, '参考图内容已变化，请重新上传');
        result.push({
          ...(mode === 'multipart'
            ? { bytes }
            : { url: `data:${ref.contentType};base64,${bytes.toString('base64')}` }),
          contentType: ref.contentType,
          name: ref.objectKey.split('/').at(-1)!,
        });
      }
    }
    return result;
  }
  async remove(userId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const ref = await tx.referenceImage.findFirst({ where: { id, userId } });
      if (!ref) throw new BillingError(404, '参考图不存在');
      if (await tx.requestReference.count({ where: { referenceId: id, request: active } }))
        throw new BillingError(409, '参考图正在用于生成，完成后可以删除');
      if (ref.state === 'READY')
        await tx.referenceImage.update({
          where: { id },
          data: { state: 'DELETING', expiresAt: new Date() },
        });
      if (ref.state === 'READY')
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'reference.removed',
            targetType: 'ReferenceImage',
            targetId: id,
            detail: {},
          },
        });
      return {
        message: '参考图已停止使用，将由清理任务删除源文件；CDN 缓存按云端配置的有效期自行过期',
      };
    });
  }
  async list(userId: string) {
    const refs = await this.db.referenceImage.findMany({
      where: { userId, state: { not: 'DELETED' } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return refs.map(referenceView);
  }
  async cleanup(now = new Date()) {
    const candidates = await this.db.referenceImage.findMany({
      where: {
        state: { in: ['UPLOADING', 'READY', 'DELETING'] },
        expiresAt: { lte: now },
        OR: [{ cleanupLeaseUntil: null }, { cleanupLeaseUntil: { lte: now } }],
        references: { none: { request: active } },
      },
      orderBy: { expiresAt: 'asc' },
      take: 20,
    });
    let deleted = 0,
      failed = 0;
    for (const item of candidates) {
      const token = randomUUID();
      const ref = await this.db.$transaction(async (tx) => {
        await lockAccount(tx, item.userId);
        const current = await tx.referenceImage.findUniqueOrThrow({ where: { id: item.id } });
        if (
          current.state === 'DELETED' ||
          current.expiresAt > now ||
          (current.cleanupLeaseUntil && current.cleanupLeaseUntil > now) ||
          (await tx.requestReference.count({ where: { referenceId: item.id, request: active } }))
        )
          return null;
        return tx.referenceImage.update({
          where: { id: item.id },
          data: {
            state: 'DELETING',
            cleanupToken: token,
            cleanupLeaseUntil: new Date(now.getTime() + 300000),
            cleanupError: null,
          },
        });
      });
      if (!ref) continue;
      try {
        const store = await this.storage.forAsset(ref);
        await store.delete(ref.objectKey);
        deleted += (
          await this.db.referenceImage.updateMany({
            where: { id: ref.id, cleanupToken: token },
            data: {
              state: 'DELETED',
              deletedAt: now,
              cleanupError: null,
              cleanupLeaseUntil: null,
            },
          })
        ).count;
      } catch {
        failed++;
        await this.db.referenceImage.updateMany({
          where: { id: ref.id, cleanupToken: token },
          data: {
            cleanupError: 'CLEANUP_RETRY',
            cleanupLeaseUntil: new Date(now.getTime() + 60000),
          },
        });
      }
    }
    return { deleted, failed };
  }
}
