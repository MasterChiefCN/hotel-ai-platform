import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { parse } from '../validation';
import {
  announcementChannelSchema,
  otaInformationPlatformSchema,
  type AnnouncementChannel,
} from '../../../../../packages/contracts/src/announcements';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(100).default(''),
  status: z.enum(['all', 'draft', 'published']).default('all'),
  channel: announcementChannelSchema.default('SYSTEM'),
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
    content: z.string().trim().min(1).max(5000),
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
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}

  async list(query: unknown, admin = false) {
    const { page, search, status, channel } = parse(listSchema, query);
    const now = new Date();
    const where: Prisma.AnnouncementWhereInput = admin
      ? {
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
        }
      : visibleWhere(channel, now);
    const take = admin ? 20 : 10;
    const [items, total] = await Promise.all([
      this.infra.database.announcement.findMany({
        where,
        orderBy: admin
          ? [{ updatedAt: 'desc' }, { id: 'desc' }]
          : [{ pinned: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * take,
        take,
      }),
      this.infra.database.announcement.count({ where }),
    ]);
    return { items, total, page };
  }

  async detail(id: string, query: unknown) {
    const { channel } = parse(listSchema.pick({ channel: true }).strict(), query);
    const announcement = await this.infra.database.announcement.findFirst({
      where: { id, ...visibleWhere(channel, new Date()) },
    });
    if (!announcement) throw new NotFoundException('公告不存在或已撤下');
    return announcement;
  }

  async save(actorId: string, id: string | null, input: unknown) {
    const payload = parse(id ? fieldsSchema.partial() : saveSchema, input);
    return this.infra.database.$transaction(async (tx) => {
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
        content: value.content,
        published: value.published,
        pinned: value.pinned,
        startsAt,
        endsAt,
        publishedAt: value.published ? (previous?.publishedAt ?? new Date()) : null,
      };
      const announcement = id
        ? await tx.announcement.update({ where: { id }, data })
        : await tx.announcement.create({ data });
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

  async remove(actorId: string, id: string) {
    return this.infra.database.$transaction(async (tx) => {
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
}
