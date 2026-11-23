import type { Prisma } from '@prisma/client';
import type { ImageInput } from '../../contracts/src/references';
import { Materials, materialReferenceView } from '../../materials/src/service';

// 旧参考图端点仅作兼容入口；配额、归属、下载和删除全部由素材服务负责。
export class ReferenceImages {
  constructor(readonly materials: Materials) {}
  async upload(userId: string, sessionId: string, bytes: Buffer, originalName?: string) {
    const material = await this.materials.upload(userId, sessionId, bytes, { originalName });
    return materialReferenceView(
      await this.materials.db.material.findUniqueOrThrow({
        where: { id: material.id },
        include: { files: true },
      }),
    );
  }
  check(tx: Prisma.TransactionClient, userId: string, ids: string[]) {
    return this.materials.check(tx, userId, ids);
  }
  bind(tx: Prisma.TransactionClient, userId: string, requestId: string, ids: string[]) {
    return this.materials.bind(tx, userId, requestId, ids);
  }
  download(userId: string, id: string) {
    return this.materials.download(userId, id);
  }
  inputs(requestId: string, userId: string, mode: ImageInput) {
    return this.materials.inputs(requestId, userId, mode);
  }
  remove(userId: string, id: string) {
    return this.materials.remove(userId, id);
  }
  async list(userId: string) {
    return (
      await this.materials.db.material.findMany({
        where: { userId, state: { not: 'DELETED' } },
        include: { files: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      })
    ).map(materialReferenceView);
  }
  cleanup(now = new Date()) {
    return this.materials.cleanup(now);
  }
}
