import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { parse } from '../validation';
import {
  announcementChannelSchema,
  announcementFilterSchema,
  otaInformationPlatformSchema,
  type AnnouncementChannel,
  type AnnouncementPageSize,
  announcementBodySchema,
  announcementText,
  announcementImages,
  announcementFromText,
} from '../../../../../packages/contracts/src/announcements';
import { GenerationService } from '../generation/generation.service';
import { prepareUpload } from '../../../../../packages/materials/src/images';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((v): v is AnnouncementPageSize => v === 10 || v === 20, '每页条数仅支持 10 或 20')
    .default(10),
  search: z.string().trim().max(100).default(''),
  status: z.enum(['all', 'draft', 'published']).default('all'),
  filter: announcementFilterSchema.default('all'),
  channel: announcementChannelSchema.default('SYSTEM'),
  platform: otaInformationPlatformSchema.optional(),
});
const fieldsSchema = z
  .object({
    channel: announcementChannelSchema,
    platform: otaInformationPlatformSchema.nullable(),
    sourceName: z.string().trim().min(1).max(100).nullable(),
    sourceUrl: z
      .url()
      .max(2048)
      .refine((value) => /^https?:\/\//.test(value), '来源链接仅支持HTTP或HTTPS')
      .nullable(),
    title: z.string().trim().min(1).max(120),
    content: z
      .string()
      .trim()
      .min(1)
      .max(10000)
      .refine((value) => Array.from(value).length <= 5000, '正文文字最多5000字'),
    body: announcementBodySchema.nullable(),
    published: z.boolean(),
    pinned: z.boolean(),
    startsAt: z.iso.datetime({ offset: true }).nullable(),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();
const saveSchema = fieldsSchema.extend({
  channel: announcementChannelSchema.default('SYSTEM'),
  platform: otaInformationPlatformSchema.nullable().default(null),
  sourceName: fieldsSchema.shape.sourceName.default(null),
  sourceUrl: fieldsSchema.shape.sourceUrl.default(null),
  body: fieldsSchema.shape.body.default(null),
});
const visibleWhere = (channel: AnnouncementChannel, now: Date): Prisma.AnnouncementWhereInput => ({
  channel,
  published: true,
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
  ],
});

@Injectable()
export class AnnouncementsService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(GenerationService) private readonly generation: GenerationService,
  ) {}

  async list(query: unknown, admin = false) {
    const { page, pageSize, search, status, filter, channel, platform } = parse(listSchema, query);
    const now = new Date();
    if (admin) {
      const where: Prisma.AnnouncementWhereInput = {
        channel,
        ...(status === 'all' ? {} : { published: status === 'published' }),
        ...(search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                { content: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const take = 20;
      const [items, total] = await Promise.all([
        this.infra.database.announcement.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * take,
          take,
        }),
        this.infra.database.announcement.count({ where }),
      ]);
      return { items, total, page };
    }

    const visible = visibleWhere(channel, now);
    const extraFilters: Prisma.AnnouncementWhereInput[] = [];
    if (channel === 'OTA' && platform) {
      extraFilters.push({ platform });
    }
    if (search) {
      extraFilters.push({
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { content: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    const baseWhere: Prisma.AnnouncementWhereInput = extraFilters.length
      ? { AND: [visible, ...extraFilters] }
      : visible;
    const where: Prisma.AnnouncementWhereInput =
      filter === 'pinned'
        ? { AND: [baseWhere, { pinned: true }] }
        : filter === 'images'
          ? { AND: [baseWhere, { imageReferences: { some: {} } }] }
          : baseWhere;
    const [items, total, totalAll, pinnedCount, withImagesCount] = await Promise.all([
      this.infra.database.announcement.findMany({
        where,
        orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.infra.database.announcement.count({ where }),
      filter === 'all'
        ? Promise.resolve(0)
        : this.infra.database.announcement.count({ where: baseWhere }),
      this.infra.database.announcement.count({ where: { AND: [baseWhere, { pinned: true }] } }),
      this.infra.database.announcement.count({
        where: { AND: [baseWhere, { imageReferences: { some: {} } }] },
      }),
    ]);
    return {
      items,
      total,
      page,
      pageSize,
      totalAll: filter === 'all' ? total : totalAll,
      pinnedCount,
      withImagesCount,
    };
  }

  async detail(id: string, query: unknown) {
    const { channel } = parse(listSchema.pick({ channel: true }).strict(), query);
    const now = new Date();
    const visible = visibleWhere(channel, now);
    const announcement = await this.infra.database.announcement.findFirst({
      where: { id, ...visible },
    });
    if (!announcement) throw new NotFoundException('公告不存在或已撤下');

    if (!announcement.publishedAt) {
      return { ...announcement, adjacent: { prev: null, next: null } };
    }

    const publishedAt = announcement.publishedAt;
    const prevWhere: Prisma.AnnouncementWhereInput = announcement.pinned
      ? {
          AND: [
            visible,
            { pinned: true },
            { OR: [{ publishedAt: { gt: publishedAt } }, { publishedAt, id: { gt: id } }] },
          ],
        }
      : {
          AND: [
            visible,
            {
              OR: [
                { pinned: true },
                { pinned: false, publishedAt: { gt: publishedAt } },
                { pinned: false, publishedAt, id: { gt: id } },
              ],
            },
          ],
        };
    const nextWhere: Prisma.AnnouncementWhereInput = announcement.pinned
      ? {
          AND: [
            visible,
            {
              OR: [
                { pinned: false },
                { pinned: true, publishedAt: { lt: publishedAt } },
                { pinned: true, publishedAt, id: { lt: id } },
              ],
            },
          ],
        }
      : {
          AND: [
            visible,
            { pinned: false },
            { OR: [{ publishedAt: { lt: publishedAt } }, { publishedAt, id: { lt: id } }] },
          ],
        };
    const adjacentSelect = {
      id: true,
      title: true,
      pinned: true,
      publishedAt: true,
      createdAt: true,
    } as const;
    const [prev, next] = await Promise.all([
      this.infra.database.announcement.findFirst({
        where: prevWhere,
        orderBy: [{ pinned: 'asc' }, { publishedAt: 'asc' }, { id: 'asc' }],
        select: adjacentSelect,
      }),
      this.infra.database.announcement.findFirst({
        where: nextWhere,
        orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
        select: adjacentSelect,
      }),
    ]);
    return { ...announcement, adjacent: { prev, next } };
  }

  async save(actorId: string, sessionId: string, id: string | null, input: unknown) {
    const payload = parse(id ? fieldsSchema.partial() : saveSchema, input);
    return this.infra.database.$transaction(async (tx) => {
      await this.generation.engine.authorize(tx, actorId, sessionId, true);
      if (id) await tx.$queryRaw`SELECT id FROM "Announcement" WHERE id=${id}::uuid FOR UPDATE`;
      const previous = id ? await tx.announcement.findUnique({ where: { id } }) : null;
      if (id && !previous) throw new NotFoundException('公告不存在');
      const value = parse(saveSchema, {
        ...(previous
          ? {
              channel: previous.channel,
              platform: previous.platform,
              sourceName: previous.sourceName,
              sourceUrl: previous.sourceUrl,
              title: previous.title,
              content: previous.content,
              body: previous.body,
              published: previous.published,
              pinned: previous.pinned,
              startsAt: previous.startsAt?.toISOString() ?? null,
              endsAt: previous.endsAt?.toISOString() ?? null,
            }
          : {}),
        ...payload,
      });
      if (previous && value.channel !== previous.channel)
        throw new BadRequestException('不能更换公告栏目，请在对应栏目新建内容');
      const plainTextEdit =
        previous &&
        payload.body === undefined &&
        payload.content !== undefined &&
        payload.content !== previous.content;
      const document = plainTextEdit
        ? announcementFromText(value.content)
        : (value.body ?? announcementFromText(value.content));
      const assetIds = [
        ...new Set(announcementImages(document).map((image) => image.assetId)),
      ].sort();
      for (const assetId of assetIds) {
        await tx.$queryRaw`SELECT id FROM "AnnouncementAsset" WHERE id=${assetId}::uuid FOR SHARE`;
        if (!(await tx.announcementAsset.count({ where: { id: assetId, state: 'READY' } })))
          throw new BadRequestException('正文图片不存在或尚未上传完成');
      }
      if (
        value.channel === 'OTA'
          ? !value.platform
          : value.platform || value.sourceName || value.sourceUrl
      )
        throw new BadRequestException(
          value.channel === 'OTA' ? '请选择所属OTA平台' : '系统公告不能设置OTA平台或来源',
        );
      const startsAt = value.startsAt ? new Date(value.startsAt) : null;
      const endsAt = value.endsAt ? new Date(value.endsAt) : null;
      if (startsAt && endsAt && startsAt >= endsAt)
        throw new BadRequestException('结束时间必须晚于开始时间');
      const data = {
        channel: value.channel,
        platform: value.platform,
        sourceName: value.sourceName,
        sourceUrl: value.sourceUrl,
        title: value.title,
        content: value.body && !plainTextEdit ? announcementText(document) : value.content,
        body: document as unknown as Prisma.InputJsonValue,
        published: value.published,
        pinned: value.pinned,
        startsAt,
        endsAt,
        publishedAt: value.published ? (previous?.publishedAt ?? new Date()) : null,
      };
      const announcement = id
        ? await tx.announcement.update({ where: { id }, data })
        : await tx.announcement.create({ data });
      await tx.announcementImage.deleteMany({ where: { announcementId: announcement.id } });
      if (assetIds.length)
        await tx.announcementImage.createMany({
          data: assetIds.map((assetId) => ({ announcementId: announcement.id, assetId })),
        });
      await tx.auditLog.create({
        data: {
          actorId,
          action: id ? 'announcement.update' : 'announcement.create',
          targetType: 'Announcement',
          targetId: announcement.id,
          detail: {
            title: announcement.title,
            published: announcement.published,
            pinned: announcement.pinned,
            channel: announcement.channel,
          },
        },
      });
      return announcement;
    });
  }

  async remove(actorId: string, sessionId: string, id: string) {
    return this.infra.database.$transaction(async (tx) => {
      await this.generation.engine.authorize(tx, actorId, sessionId, true);
      const announcement = await tx.announcement.findUnique({ where: { id } });
      if (!announcement) throw new NotFoundException('公告不存在');
      await tx.announcement.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'announcement.delete',
          targetType: 'Announcement',
          targetId: id,
          detail: { title: announcement.title, channel: announcement.channel },
        },
      });
      return { message: '公告已删除' };
    });
  }

  async upload(actorId: string, sessionId: string, bytes: Buffer) {
    const image = await prepareUpload(bytes);
    const location = await this.infra.storage.forWrite();
    const id = randomUUID();
    // 公告 API 会返回图片 ID，COS 对象键使用独立随机值。
    const objectId = location.driver === 'cos' ? randomUUID() : id;
    const objectKey = `${location.prefix}/announcements/${objectId}.${image.extension}`;
    await this.infra.database.$transaction(async (tx) => {
      await this.generation.engine.authorize(tx, actorId, sessionId, true);
      await tx.announcementAsset.create({
        data: {
          id,
          objectKey,
          storageDriver: location.driver,
          bucket: location.bucket,
          region: location.region,
          contentType: image.contentType,
          sizeBytes: BigInt(image.bytes.length),
        },
      });
    });
    try {
      await location.store.put(objectKey, image.bytes, image.contentType);
      await this.infra.database.$transaction(async (tx) => {
        await this.generation.engine.authorize(tx, actorId, sessionId, true);
        await tx.announcementAsset.update({ where: { id }, data: { state: 'READY' } });
        await tx.auditLog.create({
          data: {
            actorId,
            action: 'announcement.asset.upload',
            targetType: 'AnnouncementAsset',
            targetId: id,
            detail: { sizeBytes: image.bytes.length },
          },
        });
      });
    } catch {
      await this.infra.database.announcementAsset.update({
        where: { id },
        data: { state: 'FAILED' },
      });
      throw new BadRequestException('图片上传未完成，请重试');
    }
    // 未保存、移除引用或删除文章留下的图片，24小时后由后续上传顺带清理。
    await this.cleanupUnused();
    return { id };
  }

  private async cleanupUnused() {
    const stale = await this.infra.database.announcementAsset.findMany({
      where: { createdAt: { lt: new Date(Date.now() - 86400000) }, references: { none: {} } },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    for (const asset of stale) {
      try {
        const claimed = await this.infra.database.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "AnnouncementAsset" WHERE id=${asset.id}::uuid FOR UPDATE`;
          const current = await tx.announcementAsset.findUnique({
            where: { id: asset.id },
            include: { _count: { select: { references: true } } },
          });
          if (!current || current._count.references) return false;
          await tx.announcementAsset.update({
            where: { id: asset.id },
            data: { state: 'DELETING' },
          });
          return true;
        });
        if (!claimed) continue;
        const store = await this.infra.storage.forAsset(asset);
        await store.delete(asset.objectKey);
        await this.infra.database.announcementAsset.delete({ where: { id: asset.id } });
      } catch {
        // 删除失败保留位置和状态，下次继续；不影响本次已完成的上传。
      }
    }
  }

  async image(assetId: string, announcementId?: string) {
    const visible = async () =>
      !announcementId ||
      (await this.infra.database.announcementImage.count({
        where: {
          announcementId,
          assetId,
          announcement: {
            OR: [visibleWhere('OTA', new Date()), visibleWhere('SYSTEM', new Date())],
          },
        },
      }));
    if (!(await visible())) throw new NotFoundException('图片不存在或信息已撤下');
    const asset = await this.infra.database.announcementAsset.findFirst({
      where: { id: assetId, state: 'READY' },
    });
    if (!asset) throw new NotFoundException('图片不存在');
    try {
      const store = await this.infra.storage.forAsset(asset);
      if (!store.get) throw new Error('storage read unavailable');
      const bytes = await store.get(asset.objectKey, 16777216);
      if (!(await visible())) throw new Error('information no longer visible');
      return { bytes, contentType: asset.contentType };
    } catch {
      throw new NotFoundException('图片不存在或无法读取');
    }
  }
}
