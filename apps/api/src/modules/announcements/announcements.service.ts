import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { parse } from '../validation';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(100).default(''),
  status: z.enum(['all', 'draft', 'published']).default('all'),
});
const saveSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().min(1).max(5000),
    published: z.boolean(),
    pinned: z.boolean(),
    startsAt: z.iso.datetime({ offset: true }).nullable(),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();

@Injectable()
export class AnnouncementsService {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}

  async list(query: unknown, admin = false) {
    const { page, search, status } = parse(listSchema, query);
    const now = new Date();
    const where: Prisma.AnnouncementWhereInput = admin
      ? {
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
      : {
          published: true,
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
            { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
          ],
        };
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

  async save(actorId: string, id: string | null, input: unknown) {
    const value = parse(saveSchema, input);
    const startsAt = value.startsAt ? new Date(value.startsAt) : null;
    const endsAt = value.endsAt ? new Date(value.endsAt) : null;
    if (startsAt && endsAt && startsAt >= endsAt)
      throw new BadRequestException('结束时间必须晚于开始时间');
    return this.infra.database.$transaction(async (tx) => {
      const previous = id ? await tx.announcement.findUnique({ where: { id } }) : null;
      if (id && !previous) throw new NotFoundException('公告不存在');
      const data = {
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
          detail: { title: announcement.title },
        },
      });
      return { message: '公告已删除' };
    });
  }
}
