import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { IdentityService } from '../identity/identity.service';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { paymentActor } from '../../../../../packages/payments/src/engine';
import {
  adminUserFilters,
  type AdminUserPage,
} from '../../../../../packages/contracts/src/identity';
import { emailSchema, parse, usernameSchema, userSelect, uuid } from '../validation';
import { MailService } from '../mail/mail.service';
import { previewMail } from '../../../../../packages/mail/src/templates';
import { mailTemplateOptions } from '../../../../../packages/contracts/src/mail';
import { AdminOverviewService } from './admin-overview.service';
import { AdminCallLogsService, adminCallLogQuery } from './admin-call-logs.service';

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(100).default(''),
});
const userPageSchema = pageSchema.extend({
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  filter: z.enum(adminUserFilters).default('ALL'),
});

@Controller('admin')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class PlatformController {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(AdminOverviewService) private readonly overviewService: AdminOverviewService,
    @Inject(AdminCallLogsService) private readonly callLogsService: AdminCallLogsService,
  ) {}
  @Get('overview') overview() {
    return this.overviewService.overview();
  }
  @Get('call-logs') callLogs(@Query() query: unknown) {
    return this.callLogsService.list(parse(adminCallLogQuery, query));
  }
  @Get('call-logs/:source/:id') callLogDetail(
    @Param('source') source: string,
    @Param('id') id: string,
  ) {
    return this.callLogsService.detail(
      parse(z.enum(['assistant', 'generation']), source),
      uuid(id),
    );
  }
  @Get('platform-settings') async platformSettings() {
    const policy = await this.infra.database.platformSettings.findUnique({
      where: { id: 'default' },
      select: { guestModeEnabled: true, guestModeRevision: true },
    });
    return {
      guestModeEnabled: Boolean(policy?.guestModeEnabled),
      revision: policy?.guestModeRevision ?? 0,
    };
  }
  @Patch('platform-settings') async savePlatformSettings(
    @Req() req: AuthRequest,
    @Body() input: unknown,
  ) {
    const { revision, guestModeEnabled } = parse(
      z.object({ revision: z.number().int().min(0), guestModeEnabled: z.boolean() }).strict(),
      input,
    );
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
      const policy = await tx.platformSettings.findUniqueOrThrow({
        where: { id: 'default' },
        select: { guestModeRevision: true },
      });
      if (policy.guestModeRevision !== revision) {
        throw new ConflictException('平台设置已更新，请刷新后重试');
      }
      const nextRevision = revision + 1;
      await tx.platformSettings.update({
        where: { id: 'default' },
        data: { guestModeEnabled, guestModeRevision: nextRevision },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'platform.guest-mode.updated',
          targetType: 'PlatformSettings',
          targetId: 'default',
          detail: { guestModeEnabled, revision: nextRevision },
        },
      });
      return { guestModeEnabled, revision: nextRevision };
    });
  }
  @Get('user-groups') async userGroups() {
    const groups = await this.infra.database.promotionUserGroup.findMany({
      orderBy: [{ builtIn: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { members: true } } },
    });
    return groups.map(({ id, name, builtIn, _count }) => ({
      id,
      name,
      builtIn,
      memberCount: _count.members,
    }));
  }
  @Post('user-groups') async createUserGroup(@Req() req: AuthRequest, @Body() input: unknown) {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }).strict(), input);
    try {
      return await this.infra.database.$transaction(async (tx) => {
        await paymentActor(tx, req.identity, true);
        const group = await tx.promotionUserGroup.create({ data: { name } });
        await tx.auditLog.create({
          data: {
            actorId: req.identity.user.id,
            action: 'platform.user-group.create',
            targetType: 'PromotionUserGroup',
            targetId: group.id,
            detail: { name },
          },
        });
        return { ...group, memberCount: 0 };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('该用户组名称已存在');
      throw error;
    }
  }
  @Get('user-groups/:id/members') async userGroupMembers(
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    const groupId = uuid(id);
    const { page, search } = parse(pageSchema, query);
    const where = { groupId, user: { username: { contains: search.toLowerCase() } } };
    const [members, total] = await this.infra.database.$transaction(
      [
        this.infra.database.promotionGroupMember.findMany({
          where,
          select: { user: { select: { id: true, username: true } } },
          orderBy: { user: { username: 'asc' } },
          skip: (page - 1) * 20,
          take: 20,
        }),
        this.infra.database.promotionGroupMember.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items: members.map(({ user }) => user), total, page };
  }
  @Patch('user-groups/:id/members') async setUserGroupMember(
    @Param('id') id: string,
    @Req() req: AuthRequest,
    @Body() input: unknown,
  ) {
    const groupId = uuid(id);
    const { username, member } = parse(
      z.object({ username: usernameSchema, member: z.boolean() }).strict(),
      input,
    );
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      if (!(await tx.promotionUserGroup.findUnique({ where: { id: groupId } })))
        throw new NotFoundException('用户组不存在');
      const [user] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE username = ${username} FOR NO KEY UPDATE`;
      if (!user) throw new NotFoundException('用户名不存在');
      const data = { groupId, userId: user.id };
      const { count } = member
        ? await tx.promotionGroupMember.createMany({ data, skipDuplicates: true })
        : await tx.promotionGroupMember.deleteMany({ where: data });
      if (count)
        await tx.auditLog.create({
          data: {
            actorId: req.identity.user.id,
            action: 'platform.user-group.membership',
            targetType: 'PromotionUserGroup',
            targetId: groupId,
            detail: { userId: user.id, member },
          },
        });
      return { id: user.id, username };
    });
  }
  @Get('users') async users(@Query() query: unknown) {
    const { page, pageSize, search, filter } = parse(userPageSchema, query);
    const matching: Prisma.UserWhereInput = search
      ? { OR: [{ username: { contains: search } }, { email: { contains: search } }] }
      : {};
    const where: Prisma.UserWhereInput = {
      ...matching,
      ...(filter === 'DISABLED'
        ? { status: 'DISABLED' }
        : filter === 'ALL'
          ? {}
          : { platformRole: filter }),
    };

    return this.infra.database.$transaction(
      async (tx) => {
        const groups = await tx.user.groupBy({
          by: ['platformRole', 'status'],
          where: matching,
          _count: { _all: true },
        });
        const counts: AdminUserPage['counts'] = { ALL: 0, ADMIN: 0, USER: 0, DISABLED: 0 };
        for (const { platformRole, status, _count } of groups) {
          counts.ALL += _count._all;
          if (platformRole === 'ADMIN' || platformRole === 'USER')
            counts[platformRole] += _count._all;
          if (status === 'DISABLED') counts.DISABLED += _count._all;
        }
        const total = counts[filter];
        const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
        const items = await tx.user.findMany({
          where,
          select: userSelect,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (currentPage - 1) * pageSize,
          take: pageSize,
        });
        return { items, total, page: currentPage, counts };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  @Patch('users/:id') async updateUser(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() input: unknown,
  ) {
    uuid(id);
    const data = parse(
      z
        .object({
          status: z.enum(['ACTIVE', 'DISABLED']).optional(),
          platformRole: z.enum(['ADMIN', 'USER']).optional(),
        })
        .strict()
        .refine((v) => v.status || v.platformRole, '请选择变更项'),
      input,
    );
    if (id === req.identity.user.id)
      throw new BadRequestException('不能在此修改自己的平台权限或状态');
    await this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
      const actor = await tx.user.findUniqueOrThrow({ where: { id: req.identity.user.id } });
      if (actor.platformRole !== 'ADMIN' || actor.status !== 'ACTIVE')
        throw new BadRequestException('管理员状态已变化');
      const target = await tx.user.findUniqueOrThrow({ where: { id } });
      if (
        target.platformRole === 'ADMIN' &&
        target.status === 'ACTIVE' &&
        (data.status === 'DISABLED' || data.platformRole === 'USER') &&
        (await tx.user.count({ where: { platformRole: 'ADMIN', status: 'ACTIVE' } })) <= 1
      )
        throw new BadRequestException('必须保留一位有效平台管理员');
      await tx.user.update({
        where: { id },
        data: { status: data.status, platformRole: data.platformRole },
      });
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.emailVerification.deleteMany({ where: { userId: id } });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'platform.user-update',
          targetType: 'User',
          targetId: id,
          detail: {
            status: data.status ?? target.status,
            platformRole: data.platformRole ?? target.platformRole,
          },
        },
      });
    });
    return { message: '账号已更新，原有会话已吊销' };
  }
  @Post('email/code') @HttpCode(200) bindEmailCode(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.identity.bindCode(req, body, true);
  }
  @Get('smtp') smtp() {
    return this.mail.getSettings();
  }
  @Get('smtp/preview') previewSmtp(@Query() query: unknown) {
    const { template } = parse(
      z
        .object({
          template: z.enum(mailTemplateOptions.map((option) => option.value)),
        })
        .strict(),
      query,
    );
    return previewMail(template, this.infra.env.WEB_ORIGIN);
  }
  @Post('smtp') saveSmtp(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.mail.saveSettings(req.identity.user.id, req.identity.session.id, body);
  }
  @Post('smtp/test') async testSmtp(@Req() req: AuthRequest, @Body() body: unknown) {
    const { email } = parse(z.object({ email: emailSchema }).strict(), body);
    await this.mail.send(email, { template: 'SMTP_TEST' }, true);
    await this.infra.database.auditLog.create({
      data: {
        actorId: req.identity.user.id,
        action: 'smtp.test',
        targetType: 'SmtpSettings',
        targetId: 'default',
        detail: {},
      },
    });
    return { message: 'SMTP 已接受测试邮件，请检查收件箱' };
  }
}
