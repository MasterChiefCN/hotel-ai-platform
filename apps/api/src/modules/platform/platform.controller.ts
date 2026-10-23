import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { verifyPassword } from '../../../../../packages/security/src';
import {
  CsrfGuard,
  PlatformGuard,
  SecurityService,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { emailSchema, parse, userSelect, uuid } from '../validation';
import { MailService } from '../mail/mail.service';

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(100).default(''),
});

@Controller('admin')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class PlatformController {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}
  @Get('users') async users(@Query() query: unknown) {
    const { page, search } = parse(pageSchema, query);
    const where = { OR: [{ username: { contains: search } }, { email: { contains: search } }] };
    const [items, total] = await Promise.all([
      this.infra.database.user.findMany({
        where,
        select: { ...userSelect, _count: { select: { memberships: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 20,
        take: 20,
      }),
      this.infra.database.user.count({ where }),
    ]);
    return { items, total, page };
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
          currentPassword: z.string().min(1).max(128),
        })
        .strict()
        .refine((v) => v.status || v.platformRole, '请选择变更项'),
      input,
    );
    await this.security.limit('admin-user-change', req.identity.user.id, 30, 900);
    if (!(await verifyPassword(req.identity.user.passwordHash, data.currentPassword)))
      throw new BadRequestException('当前管理员密码错误');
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
  @Get('workspaces') async workspaces(@Query() query: unknown) {
    const { page, search } = parse(pageSchema, query);
    const where = { name: { contains: search } };
    const [items, total] = await Promise.all([
      this.infra.database.workspace.findMany({
        where,
        include: {
          _count: { select: { memberships: true, hotels: true } },
          memberships: {
            where: { role: 'OWNER' },
            select: { user: { select: { id: true, username: true } } },
          },
        },
        skip: (page - 1) * 20,
        take: 20,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.infra.database.workspace.count({ where }),
    ]);
    return { items, total, page };
  }
  @Get('smtp') smtp() {
    return this.mail.getSettings();
  }
  @Post('smtp') saveSmtp(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.mail.saveSettings(req.identity.user.id, req.identity.session.id, body);
  }
  @Post('smtp/test') async testSmtp(@Req() req: AuthRequest, @Body() body: unknown) {
    const { email } = parse(z.object({ email: emailSchema }).strict(), body);
    await this.security.limit('smtp-test', req.identity.user.id, 10, 3600);
    await this.mail.send(
      email,
      'Hotel AI SMTP 测试',
      '这是一封 Hotel AI SMTP 配置测试邮件。收到此邮件表示 SMTP 服务器已接受投递。',
      true,
    );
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
