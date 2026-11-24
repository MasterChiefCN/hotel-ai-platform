import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { GenerationService } from '../generation/generation.service';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { parse } from '../validation';
import { BillingError } from '../../../../../packages/billing/src/calendar';
import { materialQuotaJoin } from '../../../../../packages/materials/src/quota';
const bytes = z
  .string()
  .regex(/^[1-9][0-9]{0,12}$/)
  .refine((v) => BigInt(v) <= 1099511627776n);

@Injectable()
export class MaterialsService {
  constructor(
    @Inject(GenerationService) readonly generation: GenerationService,
    @Inject(SecurityService) readonly security: SecurityService,
  ) {}
  get materials() {
    return this.generation.engine.materials;
  }
  async settings() {
    const s = await this.materials.db.materialSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    return { defaultQuotaBytes: s.defaultQuotaBytes.toString(), revision: s.revision };
  }
  async save(req: AuthRequest, body: unknown) {
    const q = parse(
      z.object({ defaultQuotaBytes: bytes, revision: z.number().int().positive() }).strict(),
      body,
    );
    await this.security.limit('material-config', req.identity.user.id, 30, 3600);
    await this.materials.db.$transaction(async (tx) => {
      await this.generation.engine.authorize(
        tx,
        req.identity.user.id,
        req.identity.session.id,
        true,
      );
      await tx.$queryRaw`SELECT id FROM "MaterialSettings" WHERE id = 'default' FOR UPDATE`;
      const settings = await tx.materialSettings.findUniqueOrThrow({ where: { id: 'default' } });
      if (settings.revision !== q.revision) throw new BillingError(409, '容量规则已变化，请刷新');
      await tx.materialSettings.update({
        where: { id: 'default' },
        data: { defaultQuotaBytes: BigInt(q.defaultQuotaBytes), revision: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'materials.settings',
          targetType: 'MaterialSettings',
          targetId: 'default',
          detail: q,
        },
      });
    });
    return this.settings();
  }
  async quota(req: AuthRequest, userId: string, body: unknown) {
    const q = parse(
      z.object({ quotaBytes: bytes.nullable(), revision: z.number().int().positive() }).strict(),
      body,
    );
    await this.security.limit('material-config', req.identity.user.id, 30, 3600);
    await this.materials.db.$transaction(async (tx) => {
      await this.generation.engine.authorize(
        tx,
        req.identity.user.id,
        req.identity.session.id,
        true,
      );
      if (!(await tx.user.findUnique({ where: { id: userId } })))
        throw new BillingError(404, '用户不存在');
      const account = await this.materials.lock(tx, userId);
      if (account.revision !== q.revision) throw new BillingError(409, '用户配额已变化，请刷新');
      await tx.storageAccount.update({
        where: { userId },
        data: {
          quotaOverride: q.quotaBytes === null ? null : BigInt(q.quotaBytes),
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'materials.quota',
          targetType: 'User',
          targetId: userId,
          detail: q,
        },
      });
    });
    return this.materials.summary(userId);
  }
  async usage(query: unknown) {
    const q = parse(
      z
        .object({
          page: z.coerce.number().int().min(1).max(10000).default(1),
          search: z.string().trim().max(120).default(''),
          filter: z.enum(['all', 'full', 'override']).default('all'),
        })
        .strict(),
      query,
    );
    const search = `%${q.search.replace(/[\\%_]/g, '\\$&')}%`;
    const now = new Date();
    const quotaJoin = materialQuotaJoin(Prisma.sql`u.id`, now);
    const fullQuota = Prisma.sql`COALESCE(a."usedBytes",0) + COALESCE(a."reservedBytes",0) >= material_quota.bytes`;
    const where = Prisma.sql`(u.username ILIKE ${search} OR u.email ILIKE ${search}) AND
      (${q.filter} = 'all' OR ${q.filter} = 'full' AND ${fullQuota}
      OR ${q.filter} = 'override' AND a."quotaOverride" IS NOT NULL)`;
    const db = this.materials.db;
    const [rows, total, aggregate, count, full, pending, failed] = await Promise.all([
      db.$queryRaw<
        { id: string; username: string; email: string | null }[]
      >(Prisma.sql`SELECT u.id,u.username,u.email FROM "User" u
        LEFT JOIN "StorageAccount" a ON a."userId" = u.id ${quotaJoin} WHERE ${where}
        ORDER BY u."createdAt" DESC,u.id DESC LIMIT 20 OFFSET ${(q.page - 1) * 20}`),
      db.$queryRaw<{ count: bigint }[]>(
        Prisma.sql`SELECT COUNT(*) FROM "User" u LEFT JOIN "StorageAccount" a ON a."userId" = u.id
          ${quotaJoin} WHERE ${where}`,
      ),
      db.storageAccount.aggregate({ _sum: { usedBytes: true } }),
      db.material.count({ where: { state: { not: 'DELETED' } } }),
      db.$queryRaw<{ count: bigint }[]>(Prisma.sql`SELECT COUNT(*) FROM "StorageAccount" a
        ${materialQuotaJoin(Prisma.sql`a."userId"`, now)} WHERE ${fullQuota}`),
      db.material.count({ where: { state: 'DELETING' } }),
      db.material.count({ where: { state: { not: 'DELETED' }, cleanupError: { not: null } } }),
    ]);
    return {
      items: await Promise.all(
        rows.map(async (u) => ({
          userId: u.id,
          username: u.username,
          email: u.email,
          ...(await this.materials.summary(u.id, now)),
        })),
      ),
      total: Number(total[0]!.count),
      page: q.page,
      totals: {
        usedBytes: (aggregate._sum.usedBytes ?? 0n).toString(),
        count,
        fullUsers: Number(full[0]!.count),
        pending,
        failed,
      },
    };
  }
}
