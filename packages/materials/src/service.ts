import { randomUUID } from 'node:crypto';
import { Prisma, type Material, type MaterialFile, type PrismaClient } from '@prisma/client';
import { BillingError } from '../../billing/src/calendar';
import { StorageManager } from '../../storage/src/manager';
import {
  MATERIAL_GENERATION_RESERVE,
  MATERIAL_IMAGE_MAX_BYTES,
  MATERIAL_NAME_MAX,
  UNFILED_MATERIALS,
  type MaterialFolderView,
  type MaterialPage,
  type MaterialPageSize,
  type MaterialSortField,
  type MaterialSummary,
  type MaterialView,
} from '../../contracts/src/materials';
import {
  REFERENCE_MAX_BYTES,
  type ImageInput,
  type ReferenceView,
} from '../../contracts/src/references';
import { digest, inspectImage, prepareUpload, referenceRendition } from './images';
import { materialQuotaJoin } from './quota';
import { VIDEO_RESULT_MAX_BYTES } from '../../contracts/src/video-tools';
import { extractVideoCover, validateVideo } from './video';

type Tx = Prisma.TransactionClient;
type WithFiles = Material & { files: MaterialFile[] };
type Authorize = (tx: Tx, userId: string, sessionId: string, admin?: boolean) => Promise<void>;
// UNKNOWN 的上游是否仍在读取 URL 尚未确认，核对结束后才解除输入保护。
const active = {
  status: { in: ['PENDING', 'RUNNING', 'UNKNOWN'] as ('PENDING' | 'RUNNING' | 'UNKNOWN')[] },
};
const filesInclude = { files: true } as const;
const defaultFolders = ['客房', '餐饮', 'OTA差评'];
const VIDEO_COVER_MAX_ATTEMPTS = 3;
// Multer may read a multipart filename parameter's UTF-8 bytes as Latin-1.
function multipartFilename(filename?: string) {
  if (!filename) return filename;
  const bytes = Buffer.from(filename, 'latin1');
  if (bytes.toString('latin1') !== filename) return filename;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return filename;
  }
}

function uploadName(name?: string) {
  const filename = name
    ?.split(/[\\/]/u)
    .at(-1)
    ?.replace(/\p{Cc}/gu, '')
    .trim();
  if (!filename || filename === 'blob') return `上传图片 ${new Date().toISOString().slice(0, 10)}`;
  return Array.from(filename).slice(0, MATERIAL_NAME_MAX).join('');
}
const error = (message: string, status = 400): never => {
  throw new BillingError(status, message);
};
export const materialReferenceView = (m: WithFiles): ReferenceView => {
  const file =
    m.files.find((f) => f.role === 'REFERENCE' && f.state === 'READY') ??
    m.files.find((f) => f.role === 'ORIGINAL')!;
  return {
    id: m.id,
    width: m.width ?? 0,
    height: m.height ?? 0,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes.toString(),
    expiresAt: null,
    available: m.state === 'READY',
    cleanupError: m.cleanupError,
  };
};

// 素材、配额与对象生命周期的唯一实现，供 API / Worker / 生成网关共用。
export class Materials {
  constructor(
    readonly db: PrismaClient,
    readonly storage: StorageManager,
    readonly authorize: Authorize,
  ) {}
  async lock(tx: Tx, userId: string) {
    await tx.$queryRaw`SELECT id FROM "MaterialSettings" WHERE id = 'default' FOR SHARE`;
    await tx.$executeRaw`INSERT INTO "StorageAccount" ("userId") VALUES (${userId}::uuid) ON CONFLICT ("userId") DO NOTHING`;
    await tx.$queryRaw`SELECT "userId" FROM "StorageAccount" WHERE "userId" = ${userId}::uuid FOR UPDATE`;
    return tx.storageAccount.findUniqueOrThrow({ where: { userId } });
  }
  private async accountQuota(tx: Tx, userId: string, now: Date) {
    const [account] = await tx.$queryRaw<
      {
        usedBytes: bigint;
        reservedBytes: bigint;
        quotaOverride: bigint | null;
        revision: number;
        quota: bigint;
        quotaSource: MaterialSummary['quotaSource'];
      }[]
    >(
      Prisma.sql`SELECT a."usedBytes", a."reservedBytes", a."quotaOverride", a.revision,
          material_quota.bytes AS quota, material_quota.source AS "quotaSource"
        FROM "StorageAccount" a
        ${materialQuotaJoin(Prisma.sql`a."userId"`, now)}
        WHERE a."userId" = ${userId}::uuid`,
    );
    return account;
  }
  async reserve(
    tx: Tx,
    userId: string,
    operation: string,
    amount: bigint,
    links: { requestId?: string; materialId?: string } = {},
  ) {
    const account = await this.lock(tx, userId);
    const old = await tx.storageReservation.findUnique({ where: { operation } });
    if (old) {
      if (old.userId !== userId || old.amount !== amount || old.state !== 'HELD')
        error('存储预留状态不符', 409);
      return old;
    }
    const quota =
      (await this.accountQuota(tx, userId, new Date()))?.quota ??
      error('素材库容量配置不存在', 500);
    if (account.usedBytes + account.reservedBytes + amount > quota)
      error('素材库空间不足，请删除素材或联系管理员调整容量', 413);
    await tx.storageAccount.update({
      where: { userId },
      data: { reservedBytes: { increment: amount } },
    });
    return tx.storageReservation.create({ data: { userId, operation, amount, ...links } });
  }
  async resolve(tx: Tx, operation: string, used: bigint) {
    const first = await tx.storageReservation.findUnique({ where: { operation } });
    if (!first) return;
    await this.lock(tx, first.userId);
    const old = await tx.storageReservation.findUniqueOrThrow({ where: { operation } });
    if (old.state !== 'HELD') return;
    if (used < 0n || used > old.amount) error('保存图片超过预留空间', 409);
    await tx.storageReservation.update({
      where: { id: old.id },
      data: { state: used ? 'COMMITTED' : 'RELEASED' },
    });
    await tx.storageAccount.update({
      where: { userId: old.userId },
      data: {
        reservedBytes: { decrement: old.amount },
        usedBytes: { increment: used },
      },
    });
  }
  async reserveGeneration(tx: Tx, userId: string, requestId: string, video = false) {
    return this.reserve(
      tx,
      userId,
      `generation:${requestId}`,
      BigInt(video ? VIDEO_RESULT_MAX_BYTES : MATERIAL_GENERATION_RESERVE),
      { requestId },
    );
  }
  async finishGeneration(tx: Tx, requestId: string, materialId?: string, onlyEmpty = false) {
    const hold = await tx.storageReservation.findUnique({ where: { requestId } });
    if (!hold) return;
    await this.lock(tx, hold.userId);
    if (materialId) {
      const material = await tx.material.findUniqueOrThrow({
        where: { id: materialId },
        include: filesInclude,
      });
      if (material.state === 'READY') return;
      await this.publish(tx, material, hold.operation);
    } else {
      const staged = await tx.material.findFirst({ where: { requestId } });
      if (staged && staged.state !== 'DELETED') {
        if (onlyEmpty) return;
        if (staged.state === 'UPLOADING')
          await tx.material.update({
            where: { id: staged.id },
            data: {
              state: 'DELETING',
              leaseUntil:
                staged.leaseUntil && staged.leaseUntil > new Date() ? staged.leaseUntil : null,
            },
          });
        // 已进入删除流程的文件仍占空间，必须等待物理删除完成。
        return;
      }
      await this.resolve(tx, hold.operation, 0n);
    }
  }
  private async publish(tx: Tx, material: WithFiles, operation: string) {
    const total = material.files
      .filter((f) => f.state === 'PENDING')
      .reduce((n, f) => n + f.sizeBytes, 0n);
    await this.resolve(tx, operation, total);
    await tx.materialFile.updateMany({
      where: { materialId: material.id, state: 'PENDING' },
      data: { state: 'READY', accounted: true },
    });
    await tx.material.update({
      where: { id: material.id },
      data: {
        state: 'READY',
        leaseUntil: null,
        cleanupError: null,
        videoCoverNextAt: material.files.some(
          (file) => file.role === 'ORIGINAL' && file.contentType === 'video/mp4',
        )
          ? new Date()
          : null,
      },
    });
  }
  private fileData(
    userId: string,
    materialId: string,
    role: string,
    bytes: Buffer,
    contentType: string,
    location: Awaited<ReturnType<StorageManager['forWrite']>>,
    extension: string,
  ) {
    return {
      userId,
      materialId,
      role,
      storageDriver: location.driver,
      bucket: location.bucket,
      region: location.region,
      objectKey: `${location.prefix}/users/${userId}/materials/${materialId}/${role.toLowerCase()}.${extension}`,
      sizeBytes: BigInt(bytes.length),
      contentType,
      sha256: digest(bytes),
    };
  }
  async upload(
    userId: string,
    sessionId: string,
    bytes: Buffer,
    {
      name,
      originalName,
      folderId,
    }: { name?: string; originalName?: string; folderId?: string } = {},
  ) {
    const image = await prepareUpload(bytes);
    const location = await this.storage.forWrite();
    const id = randomUUID();
    const operation = `upload:${id}`;
    const original = this.fileData(
      userId,
      id,
      'ORIGINAL',
      image.bytes,
      image.contentType,
      location,
      image.extension,
    );
    const thumbnail = this.fileData(
      userId,
      id,
      'THUMBNAIL',
      image.thumbnail,
      'image/webp',
      location,
      'webp',
    );
    await this.db.$transaction(async (tx) => {
      await this.authorize(tx, userId, sessionId);
      await this.reserve(tx, userId, operation, original.sizeBytes + thumbnail.sizeBytes);
      if (folderId) await this.requireFolder(tx, userId, folderId);
      await tx.material.create({
        data: {
          id,
          userId,
          source: 'UPLOAD',
          name: uploadName(name ?? multipartFilename(originalName)),
          folderId,
          width: image.width,
          height: image.height,
          leaseUntil: new Date(Date.now() + 300000),
        },
      });
      await tx.storageReservation.update({ where: { operation }, data: { materialId: id } });
      await tx.materialFile.createMany({ data: [original, thumbnail] });
    });
    try {
      await location.store.put(original.objectKey, image.bytes, image.contentType);
      await location.store.put(thumbnail.objectKey, image.thumbnail, 'image/webp');
      await this.db.$transaction(async (tx) => {
        await this.authorize(tx, userId, sessionId);
        await this.lock(tx, userId);
        const material = await tx.material.findUniqueOrThrow({
          where: { id },
          include: filesInclude,
        });
        if (
          material.state !== 'UPLOADING' ||
          !material.leaseUntil ||
          material.leaseUntil <= new Date()
        )
          error('上传已失效', 409);
        await this.publish(tx, material, operation);
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'material.uploaded',
            targetType: 'Material',
            targetId: id,
            detail: {
              sizeBytes: original.sizeBytes.toString(),
              width: image.width,
              height: image.height,
            },
          },
        });
      });
    } catch {
      // 只标记仍未提交的记录；提交结果不明不能删除已发布素材。
      await this.db.material.updateMany({
        where: { id, state: 'UPLOADING' },
        data: {
          state: 'DELETING',
          leaseUntil: new Date(Date.now() + 60000),
          cleanupError: 'UPLOAD_FAILED',
        },
      });
      error('图片上传未完成，请重试', 502);
    }
    return this.detail(userId, id);
  }
  async stageGeneration(userId: string, requestId: string, bytes: Buffer, videoAction?: Date) {
    const media = videoAction
      ? {
          ...(await validateVideo(bytes)),
          contentType: 'video/mp4',
          extension: 'mp4',
          thumbnail: null,
        }
      : await inspectImage(bytes);
    const location = await this.storage.forWrite();
    const id = randomUUID();
    const original = this.fileData(
      userId,
      id,
      'ORIGINAL',
      bytes,
      media.contentType,
      location,
      media.extension,
    );
    const thumbnail = media.thumbnail
      ? this.fileData(userId, id, 'THUMBNAIL', media.thumbnail, 'image/webp', location, 'webp')
      : null;
    await this.db.$transaction(async (tx) => {
      await this.lock(tx, userId);
      const request = await tx.aiRequest.findFirst({
        where: {
          id: requestId,
          userId,
          status: 'RUNNING',
          ...(videoAction ? { job: { nextVideoActionAt: videoAction, videoPhase: 'saving' } } : {}),
        },
        include: { platformModel: true },
      });
      if (!request) error('请求已结束，不能再次保存结果', 409);
      const hold = await tx.storageReservation.findUnique({ where: { requestId } });
      if (!hold || hold.state !== 'HELD') error('缺少结果存储预留', 409);
      if (videoAction && hold!.materialId) error('已有暂存的视频结果', 409);
      await tx.material.create({
        data: {
          id,
          userId,
          source: 'AIGC',
          requestId,
          name: `${request!.platformModel.name.slice(0, 80)} ${new Date().toISOString().slice(0, 16)}`,
          width: media.width,
          height: media.height,
          leaseUntil: new Date(Date.now() + 300000),
        },
      });
      await tx.storageReservation.update({ where: { id: hold!.id }, data: { materialId: id } });
      await tx.materialFile.createMany({ data: thumbnail ? [original, thumbnail] : [original] });
    });
    await location.store.put(original.objectKey, bytes, media.contentType);
    if (thumbnail && media.thumbnail)
      await location.store.put(thumbnail.objectKey, media.thumbnail, 'image/webp');
    return {
      id,
      asset: {
        storageDriver: location.driver,
        bucket: location.bucket,
        region: location.region,
        objectKey: original.objectKey,
        contentType: original.contentType,
        sizeBytes: original.sizeBytes,
      },
    };
  }
  // Deterministic, server-only layout output. It has a storage hold, never an AI charge.
  async saveOtaRender(userId: string, renderId: string, token: string, bytes: Buffer) {
    const image = await inspectImage(bytes, true);
    const location = await this.storage.forWrite();
    const operation = 'ota-render:' + renderId;
    const staged = await this.db.$transaction(async (tx) => {
      await this.lock(tx, userId);
      const task = await tx.otaRender.findFirst({
        where: { id: renderId, userId, token, status: 'RUNNING' },
      });
      if (!task || !task.leaseUntil || task.leaseUntil <= new Date())
        error('排版任务租约已变化', 409);
      const old = await tx.material.findUnique({ where: { id: renderId }, include: filesInclude });
      if (old) {
        if (
          old.userId !== userId ||
          old.source !== 'OTA_RENDER' ||
          !['UPLOADING', 'READY'].includes(old.state)
        )
          error('排版成品状态不符', 409);
        return old;
      }
      const hold = await tx.storageReservation.findUniqueOrThrow({ where: { operation } });
      if (hold.state !== 'HELD') error('排版存储预留已释放', 409);
      const files = [
        this.fileData(
          userId,
          renderId,
          'ORIGINAL',
          bytes,
          image.contentType,
          location,
          image.extension,
        ),
        this.fileData(
          userId,
          renderId,
          'THUMBNAIL',
          image.thumbnail,
          'image/webp',
          location,
          'webp',
        ),
      ];
      await tx.material.create({
        data: {
          id: renderId,
          userId,
          source: 'OTA_RENDER',
          name: '酒店详情页 ' + new Date().toISOString().slice(0, 10),
          width: image.width,
          height: image.height,
          leaseUntil: new Date(Date.now() + 300000),
        },
      });
      await tx.materialFile.createMany({ data: files });
      const material = await tx.material.findUniqueOrThrow({
        where: { id: renderId },
        include: filesInclude,
      });
      await tx.storageReservation.update({ where: { operation }, data: { materialId: renderId } });
      return material;
    });
    if (staged.state === 'READY') return staged.id;
    for (const file of staged.files) {
      const data = file.role === 'ORIGINAL' ? bytes : image.thumbnail;
      if (file.sha256 !== digest(data)) error('排版恢复内容与已登记文件不一致', 409);
      await (await this.storage.forAsset(file)).put(file.objectKey, data, file.contentType);
    }
    await this.db.$transaction(async (tx) => {
      await this.lock(tx, userId);
      const task = await tx.otaRender.findFirst({
        where: { id: renderId, userId, token, status: 'RUNNING' },
      });
      if (!task) error('排版租约已变化', 409);
      const material = await tx.material.findUniqueOrThrow({
        where: { id: renderId },
        include: filesInclude,
      });
      if (material.state === 'READY') return;
      if (material.state !== 'UPLOADING') error('排版素材不可用', 409);
      await this.publish(tx, material, operation);
    });
    return staged.id;
  }
  // Recover only registered bytes; never call the model again or invent a missing result.
  async recoverGeneration(userId: string, requestId: string) {
    const material = await this.db.material.findFirst({
      where: { userId, requestId, state: { in: ['UPLOADING', 'READY'] } },
      include: filesInclude,
    });
    if (!material) return null;
    const original = material.files.find((f) => f.role === 'ORIGINAL')!;
    const store = await this.storage.forAsset(original);
    if (!store.get) return null;
    const isVideo = original.contentType === 'video/mp4';
    const bytes = await store.get(
      original.objectKey,
      isVideo ? VIDEO_RESULT_MAX_BYTES : MATERIAL_IMAGE_MAX_BYTES,
    );
    if (BigInt(bytes.length) !== original.sizeBytes || original.sha256 !== digest(bytes))
      return null;
    if (isVideo) await validateVideo(bytes);
    else {
      const image = await inspectImage(bytes);
      for (const file of material.files.filter(
        (f) => f.role === 'THUMBNAIL' && f.state === 'PENDING',
      )) {
        if (file.sha256 !== digest(image.thumbnail)) return null;
        await (
          await this.storage.forAsset(file)
        ).put(file.objectKey, image.thumbnail, 'image/webp');
      }
    }
    return {
      id: material.id,
      asset: {
        storageDriver: original.storageDriver,
        bucket: original.bucket,
        region: original.region,
        objectKey: original.objectKey,
        contentType: original.contentType,
        sizeBytes: original.sizeBytes,
      },
    };
  }
  async tickVideoCovers(now = new Date()) {
    const due = {
      state: 'READY',
      videoCoverNextAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    };
    const material = await this.db.material.findFirst({
      where: due,
      orderBy: [{ videoCoverNextAt: 'asc' }, { id: 'asc' }],
      include: filesInclude,
    });
    if (!material) return;

    const exhausted = material.videoCoverAttempts >= VIDEO_COVER_MAX_ATTEMPTS;
    const lease = new Date(now.getTime() + 300000);
    const claimed = await this.db.$transaction(async (tx) => {
      await this.lock(tx, material.userId);
      return tx.material.updateMany({
        where: { id: material.id, ...due, videoCoverNextAt: material.videoCoverNextAt },
        data: {
          leaseUntil: lease,
          videoCoverNextAt: lease,
          ...(exhausted ? {} : { videoCoverAttempts: { increment: 1 } }),
        },
      });
    });
    if (!claimed.count) return;

    const owned = {
      id: material.id,
      state: 'READY',
      leaseUntil: lease,
      videoCoverNextAt: lease,
    };
    const operation = `video-cover:${material.id}`;
    const staged = material.files.find((file) => file.role === 'THUMBNAIL');

    const settleCover = async (file: MaterialFile | undefined, delivered: boolean) => {
      await this.db.$transaction(async (tx) => {
        await this.lock(tx, material.userId);
        const changed = await tx.material.updateMany({
          where: owned,
          data: { leaseUntil: null, videoCoverNextAt: null },
        });
        if (!changed.count || !file || file.state !== 'PENDING') return;
        await this.resolve(tx, operation, delivered ? file.sizeBytes : 0n);
        await tx.materialFile.update({
          where: { id: file.id },
          data: { state: delivered ? 'READY' : 'DELETED', accounted: delivered },
        });
      });
    };

    try {
      if (exhausted || staged?.state === 'READY') {
        if (staged?.state === 'PENDING')
          await (await this.storage.forAsset(staged)).delete(staged.objectKey);
        await settleCover(staged, false);
        return;
      }

      const original = material.files.find(
        (file) => file.role === 'ORIGINAL' && file.contentType === 'video/mp4',
      );
      if (!original) throw new Error('视频原件不可用');
      const source = await this.storage.forAsset(original);
      if (!source.get) throw new Error('存储不支持读取视频');
      const bytes = await source.get(original.objectKey, VIDEO_RESULT_MAX_BYTES);
      if (BigInt(bytes.length) !== original.sizeBytes || digest(bytes) !== original.sha256)
        throw new Error('视频原件校验失败');
      const cover = await extractVideoCover(bytes);

      let file = staged;
      if (!file) {
        const location = await this.storage.forWrite();
        const input = this.fileData(
          material.userId,
          material.id,
          'THUMBNAIL',
          cover,
          'image/webp',
          location,
          'webp',
        );
        file = await this.db.$transaction(async (tx) => {
          await this.lock(tx, material.userId);
          if (!(await tx.material.count({ where: owned }))) return undefined;
          await this.reserve(tx, material.userId, operation, input.sizeBytes, {
            materialId: material.id,
          });
          return tx.materialFile.create({ data: input });
        });
      }
      if (!file) return;
      if (file.state !== 'PENDING' || file.sha256 !== digest(cover))
        throw new Error('视频封面与已登记文件不一致');
      await (await this.storage.forAsset(file)).put(file.objectKey, cover, file.contentType);
      await settleCover(file, true);
    } catch {
      await this.db.material.updateMany({
        where: owned,
        data: { leaseUntil: null, videoCoverNextAt: new Date(now.getTime() + 15000) },
      });
      return { retry: true };
    }
  }
  async check(tx: Tx | PrismaClient, userId: string, ids: string[]) {
    const items = await tx.material.findMany({
      where: { userId, id: { in: ids } },
      include: filesInclude,
    });
    if (items.length !== ids.length || items.some((m) => m.state !== 'READY'))
      error('素材不存在、已删除或不属于当前账号', 400);
    if (
      items.some((m) =>
        m.files.some((file) => file.role === 'ORIGINAL' && file.contentType === 'video/mp4'),
      )
    )
      error('参考素材需要图片，请重新选择', 400);
    return ids.map((id) => items.find((m) => m.id === id)!);
  }
  async bind(tx: Tx, userId: string, requestId: string, ids: string[]) {
    await this.lock(tx, userId);
    for (const [position, m] of (await this.check(tx, userId, ids)).entries())
      await tx.requestMaterial.create({ data: { requestId, materialId: m.id, userId, position } });
  }
  async prepareReferences(userId: string, sessionId: string, ids: string[]) {
    for (const m of await this.check(this.db, userId, ids)) {
      const original = m.files.find((f) => f.role === 'ORIGINAL')!;
      if (
        (original.sizeBytes <= BigInt(REFERENCE_MAX_BYTES) && (m.height ?? 0) <= 8192) ||
        m.files.some((f) => f.role === 'REFERENCE' && f.state === 'READY')
      )
        continue;
      const store = await this.storage.forAsset(original);
      if (!store.get) error('存储不支持读取图片', 409);
      const image = await referenceRendition(
        await store.get!(
          original.objectKey,
          m.source === 'OTA_RENDER' ? 20000000 : MATERIAL_IMAGE_MAX_BYTES,
        ),
      );
      const location = await this.storage.forWrite();
      const operation = `reference:${m.id}`;
      const file = this.fileData(
        userId,
        m.id,
        'REFERENCE',
        image.bytes,
        image.contentType,
        location,
        image.extension,
      );
      const staged = await this.db.$transaction(async (tx) => {
        await this.authorize(tx, userId, sessionId);
        await this.lock(tx, userId);
        const [current] = await this.check(tx, userId, [m.id]);
        const old = current!.files.find((f) => f.role === 'REFERENCE');
        if (old?.state === 'READY') return null;
        if (current!.leaseUntil && current!.leaseUntil > new Date())
          error('图片正在处理，请稍后重试', 409);
        await this.reserve(tx, userId, operation, file.sizeBytes, { materialId: m.id });
        await tx.material.update({
          where: { id: m.id },
          data: { leaseUntil: new Date(Date.now() + 300000) },
        });
        return old ?? tx.materialFile.create({ data: file });
      });
      if (!staged) continue;
      // 重试使用已保存的同一路径，且派生内容必须完全一致。
      if (staged.sha256 !== digest(image.bytes)) error('图片派生内容已变化，请稍后重试', 409);
      const target = await this.storage.forAsset(staged);
      try {
        await target.put(staged.objectKey, image.bytes, staged.contentType);
        await this.db.$transaction(async (tx) => {
          await this.authorize(tx, userId, sessionId);
          await this.lock(tx, userId);
          await this.check(tx, userId, [m.id]);
          await this.resolve(tx, operation, staged.sizeBytes);
          await tx.materialFile.update({
            where: { id: staged.id },
            data: { state: 'READY', accounted: true },
          });
          await tx.material.update({ where: { id: m.id }, data: { leaseUntil: null } });
        });
      } catch {
        await this.db.material.updateMany({
          where: {
            id: m.id,
            state: 'READY',
            files: { some: { role: 'REFERENCE', state: 'PENDING' } },
          },
          data: { cleanupError: 'REFERENCE_RETRY', leaseUntil: new Date(Date.now() + 60000) },
        });
        error('参考图片处理未完成，请稍后重试', 502);
      }
    }
  }
  async inputs(requestId: string, userId: string, mode: ImageInput) {
    const links = await this.db.requestMaterial.findMany({
      where: { requestId, userId },
      include: { material: { include: filesInclude } },
      orderBy: { position: 'asc' },
    });
    const result: { url?: string; bytes?: Buffer; contentType: string; name: string }[] = [];
    for (const { material: m } of links) {
      if (m.state !== 'READY') error('参考素材已不可用', 409);
      const file =
        m.files.find((f) => f.role === 'REFERENCE' && f.state === 'READY') ??
        m.files.find((f) => f.role === 'ORIGINAL')!;
      if (file.sizeBytes > BigInt(REFERENCE_MAX_BYTES))
        error('参考素材需先完成图片处理，请重新提交', 409);
      const store = await this.storage.forAsset(file);
      if (mode === 'auto' && store.publicDownloads) {
        result.push({
          url: await store.signedDownloadUrl(file.objectKey, 300),
          contentType: file.contentType,
          name: file.objectKey.split('/').at(-1)!,
        });
      } else {
        if (!store.get) error('存储不支持读取参考图', 409);
        const bytes = await store.get!(file.objectKey, REFERENCE_MAX_BYTES);
        if (
          BigInt(bytes.length) !== file.sizeBytes ||
          (file.sha256 && digest(bytes) !== file.sha256)
        )
          error('素材内容已变化', 409);
        result.push({
          ...(mode === 'multipart'
            ? { bytes }
            : { url: `data:${file.contentType};base64,${bytes.toString('base64')}` }),
          contentType: file.contentType,
          name: file.objectKey.split('/').at(-1)!,
        });
      }
    }
    return result;
  }
  async download(userId: string, id: string, thumbnail = false) {
    const material = await this.db.$transaction(async (tx) => {
      await this.lock(tx, userId);
      const m = await tx.material.findFirst({ where: { id, userId }, include: filesInclude });
      if (!m) error('素材不存在', 404);
      if (m!.state !== 'READY') error('素材已删除或不可用', 410);
      return m!;
    });
    const file =
      material.files.find((f) => thumbnail && f.role === 'THUMBNAIL' && f.state === 'READY') ??
      material.files.find((f) => f.role === 'ORIGINAL')!;
    const store = await this.storage.forAsset(file);
    return {
      url: await store.signedDownloadUrl(file.objectKey, 300),
      expiresIn: store.publicDownloads ? null : 300,
    };
  }
  private async view(m: WithFiles): Promise<MaterialView> {
    const file = m.files.find((f) => f.role === 'ORIGINAL')!;
    const thumb = m.files.find((f) => f.role === 'THUMBNAIL' && f.state === 'READY');
    let thumbnailUrl: string | null = null;
    if (m.state === 'READY' && thumb) {
      const store = await this.storage.forAsset(thumb);
      thumbnailUrl = await store.signedDownloadUrl(thumb.objectKey, 300);
    }
    return {
      id: m.id,
      name: m.name,
      folderId: m.folderId,
      source: m.source as MaterialView['source'],
      state: m.state,
      width: m.width,
      height: m.height,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes.toString(),
      totalBytes: m.files
        .filter((f) => f.state !== 'DELETED')
        .reduce((n, f) => n + f.sizeBytes, 0n)
        .toString(),
      createdAt: m.createdAt.toISOString(),
      requestId: m.requestId,
      thumbnailUrl,
      ...(!thumb &&
      m.state === 'READY' &&
      m.videoCoverNextAt &&
      (m.videoCoverAttempts < VIDEO_COVER_MAX_ATTEMPTS || m.leaseUntil)
        ? { thumbnailPending: true }
        : {}),
      cleanupError: m.cleanupError,
    };
  }
  async detail(userId: string, id: string) {
    const m = await this.db.material.findFirst({ where: { id, userId }, include: filesInclude });
    if (!m) error('素材不存在', 404);
    return this.view(m!);
  }
  async previews(
    userId: string,
    ids: string[],
  ): Promise<
    Map<
      string,
      {
        id: string;
        name: string;
        width: number;
        height: number;
        available: boolean;
        thumbnailUrl: string | null;
      }
    >
  > {
    const unique = [...new Set(ids)];
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        width: number;
        height: number;
        available: boolean;
        thumbnailUrl: string | null;
      }
    >();
    if (!unique.length) return map;
    const rows = await this.db.material.findMany({
      where: { userId, id: { in: unique } },
      include: filesInclude,
    });
    await Promise.all(
      rows.map(async (m) => {
        const available = m.state === 'READY';
        const thumb = available
          ? (m.files.find((f) => f.role === 'THUMBNAIL' && f.state === 'READY') ??
            m.files.find((f) => f.role === 'ORIGINAL' && f.state === 'READY'))
          : undefined;
        let thumbnailUrl: string | null = null;
        if (available && thumb) {
          const store = await this.storage.forAsset(thumb);
          thumbnailUrl = await store.signedDownloadUrl(thumb.objectKey, 300);
        }
        map.set(m.id, {
          id: m.id,
          name: m.name,
          width: m.width ?? 0,
          height: m.height ?? 0,
          available: available && !!thumbnailUrl,
          thumbnailUrl,
        });
      }),
    );
    return map;
  }
  async list(
    userId: string,
    page = 1,
    source?: string,
    search = '',
    order: 'asc' | 'desc' = 'desc',
    sort: MaterialSortField = 'createdAt',
    pageSize: MaterialPageSize = 20,
    folder?: string,
    imagesOnly = false,
  ): Promise<MaterialPage> {
    const folderId = folder === UNFILED_MATERIALS ? null : folder;
    const escapedSearch = search.replace(/[\\%_]/g, '\\$&');
    const where: Prisma.MaterialWhereInput = {
      userId,
      state: { in: ['READY', 'DELETING', 'MISSING'] },
      ...(source ? { source } : {}),
      ...(folderId !== undefined ? { folderId } : {}),
      ...(search ? { name: { contains: escapedSearch, mode: 'insensitive' } } : {}),
      ...(imagesOnly
        ? { files: { some: { role: 'ORIGINAL', contentType: { startsWith: 'image/' } } } }
        : {}),
    };
    if (sort === 'size') {
      const direction = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
      const sourceFilter = source ? Prisma.sql`AND m.source = ${source}` : Prisma.empty;
      const folderFilter =
        folderId === null
          ? Prisma.sql`AND m."folderId" IS NULL`
          : folderId
            ? Prisma.sql`AND m."folderId" = ${folderId}::uuid`
            : Prisma.empty;
      const searchFilter = search
        ? Prisma.sql`AND m.name ILIKE ${`%${escapedSearch}%`}`
        : Prisma.empty;
      const imageFilter = imagesOnly
        ? Prisma.sql`AND f."contentType" LIKE 'image/%'`
        : Prisma.empty;
      const offset = (page - 1) * pageSize;
      const [idRows, total] = await Promise.all([
        this.db.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT m.id
          FROM "Material" m
          LEFT JOIN "MaterialFile" f
            ON f."materialId" = m.id AND f."userId" = m."userId" AND f.role = 'ORIGINAL'
          WHERE m."userId" = ${userId}::uuid
            AND m.state IN ('READY', 'DELETING', 'MISSING')
            ${sourceFilter}
            ${folderFilter}
            ${searchFilter}
            ${imageFilter}
          ORDER BY COALESCE(f."sizeBytes", 0) ${direction}, m."createdAt" DESC, m.id DESC
          LIMIT ${pageSize} OFFSET ${offset}
        `),
        this.db.material.count({ where }),
      ]);
      const ids = idRows.map((row) => row.id);
      if (!ids.length) return { items: [], total, page, pageSize };
      const rows = await this.db.material.findMany({
        where: { ...where, id: { in: ids } },
        include: filesInclude,
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      const ordered = ids.map((id) => byId.get(id)).filter((row): row is WithFiles => Boolean(row));
      return { items: await Promise.all(ordered.map((m) => this.view(m))), total, page, pageSize };
    }
    const [items, total] = await Promise.all([
      this.db.material.findMany({
        where,
        include: filesInclude,
        orderBy: [{ createdAt: order === 'asc' ? 'asc' : 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.material.count({ where }),
    ]);
    return { items: await Promise.all(items.map((m) => this.view(m))), total, page, pageSize };
  }
  private async initializeFolders(tx: Tx, userId: string, initialized: boolean) {
    if (initialized) return;
    await tx.materialFolder.createMany({
      data: defaultFolders.map((name, position) => ({ userId, name, position })),
      skipDuplicates: true,
    });
    await tx.storageAccount.update({ where: { userId }, data: { defaultFoldersCreated: true } });
  }
  async listFolders(userId: string): Promise<MaterialFolderView[]> {
    const account = await this.db.storageAccount.findUnique({
      where: { userId },
      select: { defaultFoldersCreated: true },
    });
    if (!account?.defaultFoldersCreated) {
      await this.db.$transaction(async (tx) => {
        const locked = await this.lock(tx, userId);
        await this.initializeFolders(tx, userId, locked.defaultFoldersCreated);
      });
    }
    return this.db.materialFolder.findMany({
      where: { userId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
  }
  private async requireFolder(tx: Tx, userId: string, id: string) {
    const folder = await tx.materialFolder.findUnique({ where: { id_userId: { id, userId } } });
    if (!folder) error('文件夹不存在', 404);
  }
  async createFolder(userId: string, sessionId: string, name: string): Promise<MaterialFolderView> {
    return this.db.$transaction(async (tx) => {
      await this.authorize(tx, userId, sessionId);
      const account = await this.lock(tx, userId);
      await this.initializeFolders(tx, userId, account.defaultFoldersCreated);
      const duplicate = await tx.materialFolder.findFirst({
        where: { userId, name: { equals: name, mode: 'insensitive' } },
        select: { id: true },
      });
      if (duplicate) error('已存在同名文件夹', 409);
      return tx.materialFolder.create({
        data: { userId, name },
        select: { id: true, name: true },
      });
    });
  }
  async deleteFolder(userId: string, sessionId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      await this.authorize(tx, userId, sessionId);
      await this.lock(tx, userId);
      await this.requireFolder(tx, userId, id);
      await tx.material.updateMany({ where: { userId, folderId: id }, data: { folderId: null } });
      await tx.materialFolder.delete({ where: { id_userId: { id, userId } } });
    });
    return { id };
  }
  async moveToFolder(
    userId: string,
    sessionId: string,
    ids: string[],
    folderId: string | null,
    expectedFolderIds?: Record<string, string | null>,
  ) {
    await this.db.$transaction(async (tx) => {
      await this.authorize(tx, userId, sessionId);
      await this.lock(tx, userId);
      if (folderId) await this.requireFolder(tx, userId, folderId);
      const where = { userId, id: { in: ids }, state: 'READY' as const };
      if (expectedFolderIds) {
        const expected = new Map(
          Object.entries(expectedFolderIds).map(([id, source]) => [
            id.toLowerCase(),
            source?.toLowerCase() ?? null,
          ]),
        );
        const items = await tx.material.findMany({ where, select: { id: true, folderId: true } });
        if (items.length !== ids.length) error('有素材不存在或不可移动', 404);
        if (items.some((item) => expected.get(item.id) !== item.folderId)) {
          error('图片所在文件夹已变化，请重新确认移动预览', 409);
        }
      }
      const { count } = await tx.material.updateMany({ where, data: { folderId } });
      if (count !== ids.length) error('有素材不存在或不可移动', 404);
    });
    return { ids, folderId };
  }
  async summary(userId: string, now = new Date()): Promise<MaterialSummary> {
    // 统计只读已提交数据，不争用上传、清理或配额配置的写锁。
    let account = await this.accountQuota(this.db, userId, now);
    if (!account) {
      await this.db.storageAccount.createMany({ data: [{ userId }], skipDuplicates: true });
      account =
        (await this.accountQuota(this.db, userId, now)) ?? error('素材库容量配置不存在', 500);
    }
    const files = await this.db.materialFile.groupBy({
      by: ['materialId'],
      where: { userId, accounted: true },
      _sum: { sizeBytes: true },
    });
    const items = await this.db.material.findMany({
      where: { userId, state: { not: 'DELETED' } },
      select: { id: true, source: true, state: true },
    });
    const uploaded = new Set(items.filter((m) => m.source === 'UPLOAD').map((m) => m.id));
    let uploadBytes = 0n,
      generatedBytes = 0n;
    for (const file of files)
      if (uploaded.has(file.materialId)) uploadBytes += file._sum.sizeBytes ?? 0n;
      else generatedBytes += file._sum.sizeBytes ?? 0n;
    const visible = items.filter((m) => m.state !== 'UPLOADING');
    const countsBySource = {
      all: visible.length,
      UPLOAD: visible.filter((m) => m.source === 'UPLOAD').length,
      AIGC: visible.filter((m) => m.source === 'AIGC').length,
      OTA_RENDER: visible.filter((m) => m.source === 'OTA_RENDER').length,
    };
    const available = account.quota - account.usedBytes - account.reservedBytes;
    return {
      quotaBytes: account.quota.toString(),
      quotaSource: account.quotaSource,
      usedBytes: account.usedBytes.toString(),
      reservedBytes: account.reservedBytes.toString(),
      availableBytes: (available > 0n ? available : 0n).toString(),
      count: items.length,
      uploadBytes: uploadBytes.toString(),
      generatedBytes: generatedBytes.toString(),
      revision: account.revision,
      quotaOverride: account.quotaOverride?.toString() ?? null,
      countsBySource,
    };
  }
  async rename(userId: string, sessionId: string, id: string, name: string) {
    await this.db.$transaction(async (tx) => {
      await this.authorize(tx, userId, sessionId);
      await this.lock(tx, userId);
      await this.check(tx, userId, [id]);
      await tx.material.update({ where: { id }, data: { name } });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'material.renamed',
          targetType: 'Material',
          targetId: id,
          detail: {},
        },
      });
    });
    return this.detail(userId, id);
  }
  async remove(userId: string, id: string, sessionId?: string) {
    return this.db.$transaction(async (tx) => {
      if (sessionId) await this.authorize(tx, userId, sessionId);
      await this.lock(tx, userId);
      const m = await tx.material.findFirst({ where: { id, userId } });
      if (!m) error('素材不存在', 404);
      if (m!.state === 'DELETED' || m!.state === 'DELETING')
        return { message: '素材已删除或正在删除' };
      if (
        (m!.leaseUntil && m!.leaseUntil > new Date()) ||
        (await tx.requestMaterial.count({ where: { materialId: id, request: active } })) ||
        (await tx.visualBatchItem.count({
          where: { materialId: id, creationId: null, error: null },
        })) ||
        (await tx.visualBatch.count({
          where: { tablewareMaterialId: id, items: { some: { creationId: null, error: null } } },
        })) ||
        (await tx.otaRenderInput.count({
          where: { materialId: id, render: { status: { in: ['PENDING', 'RUNNING'] } } },
        }))
      )
        error('素材正在使用，完成后可以删除', 409);
      await tx.material.update({ where: { id }, data: { state: 'DELETING', leaseUntil: null } });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'material.removed',
          targetType: 'Material',
          targetId: id,
          detail: {},
        },
      });
      return { message: '素材已停止使用，源文件删除完成后释放容量；CDN 缓存自然过期' };
    });
  }
  async cleanup(now = new Date()) {
    const candidates = await this.db.material.findMany({
      where: { state: 'DELETING', OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
      take: 20,
    });
    let deleted = 0,
      failed = 0;
    for (const item of candidates) {
      const token = randomUUID();
      const m = await this.db.$transaction(async (tx) => {
        await this.lock(tx, item.userId);
        const current = await tx.material.findUniqueOrThrow({ where: { id: item.id } });
        if (
          current.state !== 'DELETING' ||
          (current.leaseUntil && current.leaseUntil > now) ||
          (await tx.requestMaterial.count({ where: { materialId: item.id, request: active } })) ||
          (await tx.otaRenderInput.count({
            where: { materialId: item.id, render: { status: { in: ['PENDING', 'RUNNING'] } } },
          }))
        )
          return null;
        return tx.material.update({
          where: { id: item.id },
          data: { cleanupToken: token, leaseUntil: new Date(now.getTime() + 300000) },
          include: filesInclude,
        });
      });
      if (!m) continue;
      try {
        for (const file of m.files.filter((f) => f.state !== 'DELETED')) {
          await (await this.storage.forAsset(file)).delete(file.objectKey);
          await this.db.$transaction(async (tx) => {
            await this.lock(tx, m.userId);
            const current = await tx.material.findUniqueOrThrow({ where: { id: m.id } });
            if (current.cleanupToken !== token) return;
            const changed = await tx.materialFile.updateMany({
              where: { id: file.id, state: file.state },
              data: { state: 'DELETED', accounted: false },
            });
            if (changed.count && file.accounted)
              await tx.storageAccount.update({
                where: { userId: m.userId },
                data: { usedBytes: { decrement: file.sizeBytes } },
              });
          });
        }
        await this.db.$transaction(async (tx) => {
          await this.lock(tx, m.userId);
          const current = await tx.material.findUniqueOrThrow({ where: { id: m.id } });
          if (current.cleanupToken !== token) return;
          for (const hold of await tx.storageReservation.findMany({
            where: { materialId: m.id, state: 'HELD' },
          }))
            await this.resolve(tx, hold.operation, 0n);
          await tx.material.update({
            where: { id: m.id },
            data: { state: 'DELETED', deletedAt: now, leaseUntil: null, cleanupError: null },
          });
          deleted++;
        });
      } catch {
        failed++;
        await this.db.material.updateMany({
          where: { id: m.id, cleanupToken: token },
          data: { cleanupError: 'DELETE_RETRY', leaseUntil: new Date(now.getTime() + 60000) },
        });
      }
    }
    return { deleted, failed };
  }
  async maintain(now = new Date()) {
    // 只核对旧素材/失败暂存，不为正常素材设置任何到期时间。
    const staged = await this.db.material.findMany({
      where: {
        OR: [
          {
            indexed: false,
            state: 'READY',
            OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
          },
          { state: 'UPLOADING', leaseUntil: { lte: now } },
        ],
      },
      include: filesInclude,
      take: 20,
    });
    for (const m of staged) {
      if (m.state === 'UPLOADING') {
        const token = randomUUID();
        const claim = await this.db.$transaction(async (tx) => {
          await this.lock(tx, m.userId);
          return tx.material.updateMany({
            where: { id: m.id, state: 'UPLOADING', leaseUntil: { lte: now } },
            data: { cleanupToken: token, leaseUntil: new Date(now.getTime() + 300000) },
          });
        });
        if (!claim.count) continue;
        if (
          m.source === 'OTA_RENDER' &&
          (await this.db.otaRender.count({
            where: { id: m.id, userId: m.userId, status: { in: ['PENDING', 'RUNNING'] } },
          }))
        )
          continue;
        const request =
          m.requestId && (await this.db.aiRequest.findUnique({ where: { id: m.requestId } }));
        if (request && ['PENDING', 'RUNNING'].includes(request.status)) continue;
        if (!request || request.status === 'FAILED') {
          await this.db.material.updateMany({
            where: { id: m.id, state: 'UPLOADING', cleanupToken: token },
            data: { state: 'DELETING', leaseUntil: null },
          });
          continue;
        }
        try {
          const original = m.files.find((f) => f.role === 'ORIGINAL')!;
          const store = await this.storage.forAsset(original);
          const bytes = await store.get!(original.objectKey, MATERIAL_IMAGE_MAX_BYTES);
          if (original.sha256 !== digest(bytes)) throw new Error();
          const image = await inspectImage(bytes);
          for (const file of m.files.filter((f) => f.role === 'THUMBNAIL')) {
            if (file.sha256 !== digest(image.thumbnail)) throw new Error();
            await (
              await this.storage.forAsset(file)
            ).put(file.objectKey, image.thumbnail, 'image/webp');
          }
          await this.db.$transaction(async (tx) => {
            await this.lock(tx, m.userId);
            const current = await tx.material.findUniqueOrThrow({
              where: { id: m.id },
              include: filesInclude,
            });
            if (current.state !== 'UPLOADING' || current.cleanupToken !== token) return;
            const hold = await tx.storageReservation.findUniqueOrThrow({
              where: { requestId: m.requestId! },
            });
            await this.publish(tx, current, hold.operation);
          });
        } catch {
          await this.db.material.updateMany({
            where: { id: m.id, state: 'UPLOADING', cleanupToken: token },
            data: {
              cleanupError: 'RESULT_CHECK_REQUIRED',
              leaseUntil: new Date(now.getTime() + 300000),
            },
          });
        }
      } else await this.indexLegacy(m, now);
    }
    const result = await this.cleanup(now);
    await this.recoverReferences(now);
    await this.reconcileAccounts(now);
    return result;
  }
  private async recoverReferences(now: Date) {
    const candidates = await this.db.material.findMany({
      where: {
        state: 'READY',
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
        files: { some: { role: 'REFERENCE', state: 'PENDING' } },
      },
      include: filesInclude,
      take: 20,
    });
    for (const m of candidates) {
      const token = randomUUID();
      const claim = await this.db.$transaction(async (tx) => {
        await this.lock(tx, m.userId);
        return tx.material.updateMany({
          where: {
            id: m.id,
            state: 'READY',
            OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
          },
          data: { cleanupToken: token, leaseUntil: new Date(now.getTime() + 300000) },
        });
      });
      if (!claim.count) continue;
      try {
        const original = m.files.find((f) => f.role === 'ORIGINAL')!;
        const file = m.files.find((f) => f.role === 'REFERENCE' && f.state === 'PENDING')!;
        const store = await this.storage.forAsset(original);
        const bytes = await store.get!(
          original.objectKey,
          m.source === 'OTA_RENDER' ? 20000000 : MATERIAL_IMAGE_MAX_BYTES,
        );
        if (original.sha256 && digest(bytes) !== original.sha256) throw new Error();
        const image = await referenceRendition(bytes);
        if (digest(image.bytes) !== file.sha256) throw new Error();
        await (
          await this.storage.forAsset(file)
        ).put(file.objectKey, image.bytes, file.contentType);
        await this.db.$transaction(async (tx) => {
          await this.lock(tx, m.userId);
          const current = await tx.material.findUniqueOrThrow({ where: { id: m.id } });
          if (current.cleanupToken !== token || current.state !== 'READY') return;
          await this.resolve(tx, `reference:${m.id}`, file.sizeBytes);
          await tx.materialFile.update({
            where: { id: file.id },
            data: { state: 'READY', accounted: true },
          });
          await tx.material.update({
            where: { id: m.id },
            data: { leaseUntil: null, cleanupError: null },
          });
        });
      } catch {
        await this.db.material.updateMany({
          where: { id: m.id, cleanupToken: token, state: 'READY' },
          data: { cleanupError: 'REFERENCE_RETRY', leaseUntil: new Date(now.getTime() + 60000) },
        });
      }
    }
  }
  private async reconcileAccounts(now: Date) {
    const accounts = await this.db.storageAccount.findMany({
      orderBy: [{ checkedAt: 'asc' }, { userId: 'asc' }],
      take: 20,
    });
    for (const item of accounts)
      await this.db.$transaction(async (tx) => {
        const account = await this.lock(tx, item.userId);
        const used =
          (
            await tx.materialFile.aggregate({
              where: { userId: item.userId, accounted: true },
              _sum: { sizeBytes: true },
            })
          )._sum.sizeBytes ?? 0n;
        const reserved =
          (
            await tx.storageReservation.aggregate({
              where: { userId: item.userId, state: 'HELD' },
              _sum: { amount: true },
            })
          )._sum.amount ?? 0n;
        if (used !== account.usedBytes || reserved !== account.reservedBytes)
          await tx.auditLog.create({
            data: {
              action: 'materials.capacity-reconciled',
              targetType: 'StorageAccount',
              targetId: item.userId,
              detail: { usedBytes: used.toString(), reservedBytes: reserved.toString() },
            },
          });
        await tx.storageAccount.update({
          where: { userId: item.userId },
          data: { usedBytes: used, reservedBytes: reserved, checkedAt: now },
        });
      });
  }
  private async indexLegacy(m: WithFiles, now: Date) {
    const original = m.files.find((f) => f.role === 'ORIGINAL')!;
    const token = randomUUID();
    const claim = await this.db.$transaction(async (tx) => {
      await this.lock(tx, m.userId);
      return tx.material.updateMany({
        where: {
          id: m.id,
          state: 'READY',
          indexed: false,
          OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
        },
        data: { cleanupToken: token, leaseUntil: new Date(now.getTime() + 300000) },
      });
    });
    if (!claim.count) return;
    try {
      const store = await this.storage.forAsset(original);
      const bytes = await store.get!(original.objectKey, MATERIAL_IMAGE_MAX_BYTES);
      if (
        BigInt(bytes.length) !== original.sizeBytes ||
        (original.sha256 && original.sha256 !== digest(bytes))
      )
        throw new Error();
      const image = await inspectImage(bytes);
      const location = await this.storage.forWrite();
      const thumb = this.fileData(
        m.userId,
        m.id,
        'THUMBNAIL',
        image.thumbnail,
        'image/webp',
        location,
        'webp',
      );
      await this.db.$transaction(async (tx) => {
        await this.lock(tx, m.userId);
        // 历史文件的缩略图属于迁移补齐，允许迁移账户略超配额，但照实记账。
        const old = await tx.materialFile.findUnique({
          where: { materialId_role: { materialId: m.id, role: 'THUMBNAIL' } },
        });
        if (!old) {
          await tx.materialFile.create({ data: { ...thumb, accounted: true } });
          await tx.storageAccount.update({
            where: { userId: m.userId },
            data: { usedBytes: { increment: thumb.sizeBytes } },
          });
        }
      });
      const thumbnail = await this.db.materialFile.findUniqueOrThrow({
        where: { materialId_role: { materialId: m.id, role: 'THUMBNAIL' } },
      });
      await (
        await this.storage.forAsset(thumbnail)
      ).put(thumbnail.objectKey, image.thumbnail, 'image/webp');
      await this.db.$transaction(async (tx) => {
        await this.lock(tx, m.userId);
        const current = await tx.material.findUniqueOrThrow({ where: { id: m.id } });
        if (current.cleanupToken !== token || current.state !== 'READY') return;
        await tx.materialFile.update({
          where: { id: original.id },
          data: { sha256: digest(bytes) },
        });
        await tx.materialFile.update({ where: { id: thumbnail.id }, data: { state: 'READY' } });
        await tx.material.update({
          where: { id: m.id },
          data: {
            width: image.width,
            height: image.height,
            indexed: true,
            leaseUntil: null,
            cleanupError: null,
          },
        });
      });
    } catch (e) {
      // 读取失败可能只是云端暂不可用；不猜测丢失，不删原图，也不释放占用。
      const missing =
        e &&
        typeof e === 'object' &&
        'code' in e &&
        ['ENOENT', 'NoSuchKey'].includes(String(e.code));
      await this.db.material.updateMany({
        where: { id: m.id, cleanupToken: token, state: 'READY' },
        data: missing
          ? { state: 'MISSING', indexed: true, cleanupError: 'FILE_MISSING', leaseUntil: null }
          : { cleanupError: 'INDEX_RETRY', leaseUntil: new Date(now.getTime() + 300000) },
      });
    }
  }
}
