import type { PrismaClient } from '@prisma/client';
import type { StorageManager } from '../../storage/src/manager';

const retentionMs = 24 * 60 * 60 * 1000;
const batchSize = 20;

export class AnnouncementImageCleanup {
  private afterId?: string;

  constructor(
    private readonly db: PrismaClient,
    private readonly storage: StorageManager,
  ) {}

  async maintain() {
    const cutoff = new Date(Date.now() - retentionMs);
    const candidates = await this.db.announcementAsset.findMany({
      where: {
        id: { gt: this.afterId },
        createdAt: { lt: cutoff },
        references: { none: {} },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    // 继续处理后续文件，等扫描到末尾再重试早先失败的对象。
    this.afterId = candidates.length === batchSize ? candidates.at(-1)?.id : undefined;
    const results = await Promise.allSettled(candidates.map(({ id }) => this.remove(id, cutoff)));
    return { failed: results.filter((result) => result.status === 'rejected').length };
  }

  private async remove(id: string, cutoff: Date) {
    const asset = await this.db.$transaction(async (tx) => {
      // 公告保存持有同一资产的共享锁；取得锁后再检查是否已有引用。
      await tx.$queryRaw`SELECT id FROM "AnnouncementAsset" WHERE id = ${id}::uuid FOR UPDATE`;
      const [claimed] = await tx.announcementAsset.updateManyAndReturn({
        where: { id, createdAt: { lt: cutoff }, references: { none: {} } },
        data: { state: 'DELETING' },
      });
      return claimed;
    });
    if (!asset) return;

    const store = await this.storage.forAsset(asset);
    await store.delete(asset.objectKey);
    await this.db.announcementAsset.deleteMany({ where: { id, state: 'DELETING' } });
  }
}
