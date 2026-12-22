import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { encryptSecret } from '../../../../../packages/security/src';
import { InfrastructureService } from '../../infrastructure.service';
import { parse } from '../validation';
import { PhoneService, requireMainlandPhone } from './phone.service';
import { registrationPolicy, registrationRules } from './registration-policy';
import { CsrfGuard, PlatformGuard, SessionGuard, type AuthRequest } from './security.service';

const loginMethodsSelect = {
  loginMethodsRevision: true,
  phoneLoginEnabled: true,
  emailLoginEnabled: true,
} as const;
const loginMethodsSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    phoneLoginEnabled: z.boolean(),
    emailLoginEnabled: z.boolean(),
  })
  .strict();

const policySchema = z
  .object({
    revision: z.number().int().nonnegative(),
    enabled: z.boolean(),
    phoneEnabled: z.boolean(),
    emailEnabled: z.boolean(),
    wechatEnabled: z.boolean(),
    requireBoth: z.boolean(),
    requireEmail: z.boolean(),
    wechatVerification: z.enum(['PHONE', 'EMAIL', 'LEGACY']),
    emailDomains: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .max(253)
          .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/),
      )
      .max(100),
  })
  .strict();
const smsSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    enabled: z.boolean(),
    recoveryEnabled: z.boolean(),
    secretId: z.string().trim().min(1).max(100),
    secret: z.string().trim().max(200).optional(),
    appId: z.string().regex(/^\d{1,24}$/),
    signName: z.string().trim().min(1).max(60),
    registrationTemplate: z.string().regex(/^\d{1,24}$/),
    bindingTemplate: z.string().regex(/^\d{1,24}$/),
    recoveryTemplate: z.string().regex(/^\d{1,24}$/),
  })
  .strict();

@Controller('admin/auth')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminAuthController {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(PhoneService) private readonly phone: PhoneService,
  ) {}

  @Get('registration')
  async registration() {
    return registrationPolicy(this.infra.database);
  }

  @Get('login-methods')
  async loginMethods() {
    const { loginMethodsRevision, ...methods } =
      await this.infra.database.platformSettings.findUniqueOrThrow({
        where: { id: 'default' },
        select: loginMethodsSelect,
      });
    return { revision: loginMethodsRevision, ...methods };
  }

  @Put('login-methods')
  async saveLoginMethods(@Req() req: AuthRequest, @Body() input: unknown) {
    const { revision, ...methods } = parse(loginMethodsSchema, input);
    return this.infra.database.$transaction(async (tx) => {
      const result = await tx.platformSettings.updateMany({
        where: { id: 'default', loginMethodsRevision: revision },
        data: { ...methods, loginMethodsRevision: { increment: 1 } },
      });
      if (!result.count) throw new ConflictException('配置已变化，请刷新后重试');
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'login-methods.update',
          targetType: 'PlatformSettings',
          targetId: 'default',
          detail: methods,
        },
      });
      return { revision: revision + 1, ...methods };
    });
  }

  @Put('registration')
  async saveRegistration(@Req() req: AuthRequest, @Body() input: unknown) {
    const { revision, ...values } = parse(policySchema, input);
    return this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
      const previous = await registrationPolicy(tx);
      if (previous.revision !== revision) throw new ConflictException('配置已变化，请刷新后重试');
      const [sms, smtp] = await Promise.all([
        tx.smsSettings.findUnique({ where: { id: 'default' } }),
        tx.smtpSettings.findUnique({ where: { id: 'default' } }),
      ]);
      const data = {
        ...values,
        emailDomains: [...new Set(values.emailDomains)],
        revision: revision + 1,
      };
      for (const method of ['PHONE', 'EMAIL', 'WECHAT'] as const) {
        if (
          !data.enabled ||
          !(method === 'PHONE'
            ? data.phoneEnabled
            : method === 'EMAIL'
              ? data.emailEnabled
              : data.wechatEnabled)
        )
          continue;
        const rules = registrationRules({ ...data, id: 'default' }, method, Boolean(smtp?.enabled));
        if (rules.phone && !sms?.enabled) throw new BadRequestException('请先开启短信服务');
        if ((rules.email || method === 'EMAIL') && !smtp?.enabled)
          throw new BadRequestException('请先开启邮件服务');
      }
      const result = await tx.registrationPolicy.upsert({
        where: { id: 'default' },
        update: data,
        create: data,
      });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'registration.update',
          targetType: 'RegistrationPolicy',
          targetId: 'default',
          detail: { revision: result.revision },
        },
      });
      return result;
    });
  }

  @Get('sms')
  async sms() {
    const row = await this.phone.settings();
    if (!row) return { revision: 0, enabled: false, recoveryEnabled: false, hasSecret: false };
    const { encryptedSecret, ...view } = row;
    return { ...view, hasSecret: Boolean(encryptedSecret) };
  }

  @Put('sms')
  async saveSms(@Req() req: AuthRequest, @Body() input: unknown) {
    const { secret, revision, ...values } = parse(smsSchema, input);
    await this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
      const prior = await tx.smsSettings.findUnique({ where: { id: 'default' } });
      if ((prior?.revision ?? 0) !== revision)
        throw new ConflictException('配置已变化，请刷新后重试');
      if (!secret && !prior) throw new BadRequestException('请填写腾讯云 SecretKey');
      const encryptedSecret = secret
        ? encryptSecret(secret, this.infra.env.CHANNEL_ENCRYPTION_KEY, 'sms-secret')
        : prior!.encryptedSecret;
      const data = { ...values, encryptedSecret, revision: revision + 1 };
      await tx.smsSettings.upsert({ where: { id: 'default' }, create: data, update: data });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'sms.update',
          targetType: 'SmsSettings',
          targetId: 'default',
          detail: { enabled: data.enabled, recoveryEnabled: data.recoveryEnabled },
        },
      });
    });
    return this.sms();
  }

  @Post('sms/test')
  @HttpCode(200)
  async testSms(@Body() input: unknown) {
    const { phone } = parse(z.object({ phone: z.string().max(20) }).strict(), input);
    const settings = await this.phone.settings();
    if (!settings) throw new BadRequestException('请先保存短信配置');
    await this.phone.send(
      settings,
      requireMainlandPhone(phone),
      'TEST',
      randomInt(100000, 1000000).toString(),
    );
    return { message: '服务商已受理测试短信' };
  }

  @Get('activity')
  async activity(@Query() input: unknown) {
    const { category, page, outcome, purpose, from, through } = parse(
      z
        .object({
          category: z.enum(['LOGIN', 'SMS', 'EMAIL']),
          page: z.coerce.number().int().min(1).max(10000).default(1),
          outcome: z.enum(['SUCCEEDED', 'ACCEPTED', 'FAILED']).optional(),
          purpose: z.string().max(32).optional(),
          from: z.iso.date().optional(),
          through: z.iso.date().optional(),
        })
        .strict()
        .refine((value) => !value.from || !value.through || value.from <= value.through, {
          message: '起始日期不能晚于结束日期',
        }),
      input,
    );
    const day = (value: string) => Date.parse(value + 'T00:00:00+08:00');
    const where = {
      category,
      outcome,
      purpose,
      createdAt: {
        gte: from ? new Date(day(from)) : undefined,
        lt: through ? new Date(day(through) + 86400000) : undefined,
      },
    };
    const db = this.infra.database;
    const [items, total] = await db.$transaction([
      db.authActivity.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 25,
        take: 25,
      }),
      db.authActivity.count({ where }),
    ]);
    return { items, total, page, pageSize: 25 };
  }
}
