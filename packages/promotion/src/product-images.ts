import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient, PromotionProductImage } from '@prisma/client';
import { MATERIAL_THUMB_MAX_BYTES } from '../../contracts/src/materials';
import { digest } from '../../materials/src/images';
import type { StorageManager } from '../../storage/src/manager';

const batchSize = 10;
const uploadGraceMs = 60 * 60 * 1000;
const contentType = 'image/webp';

export class PromotionProductImages {
  private migrationAfter?: string;
  private cleanupAfter?: string;

  constructor(
    private readonly db: PrismaClient,
    private readonly storage: StorageManager,
  ) {}

  async stage(bytes: Buffer, verify = false) {
    const { driver, bucket, region, prefix, store } = await this.storage.forWrite();
    const id = randomUUID();
    const objectKey = `${prefix}/promotion-products/${id}.webp`;
    const sha256 = digest(bytes);
    // 先记录对象位置，进程中断后仍可查找并清理未关联的文件。
    await this.db.promotionProductImage.create({
      data: { id, storageDriver: driver, bucket, region, objectKey, sha256 },
    });
    try {
      await store.put(objectKey, bytes, contentType);
      if (verify) {
        const written = await store.get?.(objectKey, MATERIAL_THUMB_MAX_BYTES);
        if (!written?.equals(bytes)) throw new Error('商品图片迁移校验失败');
      }
    } catch (error) {
      await this.discardPending(id);
      throw error;
    }
    return { id, sha256 };
  }

  async read(image: PromotionProductImage) {
    if (image.state !== 'READY') throw new Error('商品图片未就绪');
    const store = await this.storage.forAsset(image);
    const bytes = await store.get?.(image.objectKey, MATERIAL_THUMB_MAX_BYTES);
    if (!bytes || digest(bytes) !== image.sha256) throw new Error('商品图片读取失败');
    return bytes;
  }

  async attach(tx: Prisma.TransactionClient, id: string) {
    await tx.promotionProductImage.update({
      where: { id, state: 'PENDING' },
      data: { state: 'READY' },
    });
  }

  async retire(tx: Prisma.TransactionClient, id: string) {
    await tx.promotionProductImage.update({ where: { id }, data: { state: 'DELETING' } });
  }

  async discardPending(id: string) {
    // 事务结果不确定时只放弃仍待关联的文件，关联成功的文件由商品继续持有。
    await this.db.promotionProductImage
      .updateMany({ where: { id, state: 'PENDING' }, data: { state: 'DELETING' } })
      .catch(() => undefined);
  }

  private async migrateLegacy(id: string, image: Uint8Array | null) {
    if (!image) return;
    const staged = await this.stage(Buffer.from(image), true);
    try {
      await this.db.$transaction(async (tx) => {
        // 管理员可能已替换图片，也可能有另一 Worker 先完成迁移。
        const updated = await tx.$executeRaw`
          UPDATE "PromotionProduct" SET image = NULL, "imageFileId" = ${staged.id}::uuid
          WHERE id = ${id}::uuid AND "imageFileId" IS NULL`;
        if (updated) await this.attach(tx, staged.id);
        else await this.retire(tx, staged.id);
      });
    } catch (error) {
      await this.discardPending(staged.id);
      throw error;
    }
  }

  private async deleteUnused(image: PromotionProductImage) {
    if (image.state === 'PENDING') {
      const claimed = await this.db.promotionProductImage.updateMany({
        where: { id: image.id, state: 'PENDING' },
        data: { state: 'DELETING' },
      });
      if (!claimed.count) return;
    }
    const store = await this.storage.forAsset(image);
    await store.delete(image.objectKey);
    await this.db.promotionProductImage.deleteMany({
      where: { id: image.id, state: 'DELETING', product: { is: null } },
    });
  }

  async maintain() {
    const cutoff = new Date(Date.now() - uploadGraceMs);
    const [legacy, unused] = await Promise.all([
      this.db.promotionProduct.findMany({
        where: { imageFileId: null, id: { gt: this.migrationAfter } },
        select: { id: true, image: true },
        orderBy: { id: 'asc' },
        take: batchSize,
      }),
      this.db.promotionProductImage.findMany({
        where: {
          id: { gt: this.cleanupAfter },
          product: { is: null },
          OR: [{ state: 'DELETING' }, { state: 'PENDING', createdAt: { lt: cutoff } }],
        },
        orderBy: { id: 'asc' },
        take: batchSize,
      }),
    ]);
    this.migrationAfter = legacy.length === batchSize ? legacy.at(-1)?.id : undefined;
    this.cleanupAfter = unused.length === batchSize ? unused.at(-1)?.id : undefined;
    const results = await Promise.allSettled([
      ...legacy.map(({ id, image }) => this.migrateLegacy(id, image)),
      ...unused.map((image) => this.deleteUnused(image)),
    ]);
    return { failed: results.filter((result) => result.status === 'rejected').length };
  }
}
