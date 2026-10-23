import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { decryptSecret, encryptSecret } from '../../../../../packages/security/src';
import { emailSchema, parse } from '../validation';

const smtpSchema = z
  .object({
    host: z
      .string()
      .trim()
      .max(253)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/),
    port: z.number().int().min(1).max(65535),
    security: z.enum(['TLS', 'STARTTLS', 'NONE']),
    username: z.string().trim().max(254),
    password: z.string().max(1000).optional(),
    clearPassword: z.boolean().optional().default(false),
    fromEmail: emailSchema,
    fromName: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => !/[\r\n]/.test(v)),
    enabled: z.boolean(),
  })
  .strict();

@Injectable()
export class MailService {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}
  async getSettings() {
    const settings = await this.infra.database.smtpSettings.findUnique({
      where: { id: 'default' },
    });
    if (!settings) return { configured: false, enabled: false };
    return {
      configured: true,
      host: settings.host,
      port: settings.port,
      security: settings.security,
      username: settings.username,
      fromEmail: settings.fromEmail,
      fromName: settings.fromName,
      enabled: settings.enabled,
      hasPassword: Boolean(settings.encryptedPassword),
    };
  }
  async saveSettings(actorId: string, sessionId: string, input: unknown) {
    const data = parse(smtpSchema, input);
    if (data.security === 'NONE' && this.infra.env.NODE_ENV === 'production')
      throw new BadRequestException('生产环境必须使用 TLS 或 STARTTLS');
    await this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
      const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId } });
      if (actor.platformRole !== 'ADMIN' || actor.status !== 'ACTIVE')
        throw new BadRequestException('管理员状态已变化');
      const old = await tx.smtpSettings.findUnique({ where: { id: 'default' } });
      if (data.enabled && !actor.emailVerifiedAt)
        throw new BadRequestException(
          '请先保存未启用的 SMTP 配置，并在账号安全中验证管理员邮箱，再开启邮箱验证',
        );
      const encryptedPassword = data.clearPassword
        ? null
        : data.password
          ? encryptSecret(data.password, this.infra.env.CHANNEL_ENCRYPTION_KEY, 'smtp-password')
          : (old?.encryptedPassword ?? null);
      if (Boolean(data.username) !== Boolean(encryptedPassword))
        throw new BadRequestException('SMTP 用户名和密码须同时填写或同时清空');
      const fields = {
        host: data.host,
        port: data.port,
        security: data.security,
        username: data.username,
        fromEmail: data.fromEmail,
        fromName: data.fromName,
        enabled: data.enabled,
      };
      await tx.smtpSettings.upsert({
        where: { id: 'default' },
        create: { ...fields, encryptedPassword },
        update: { ...fields, encryptedPassword },
      });
      if (Boolean(old?.enabled) !== data.enabled) {
        const policy = await tx.platformSettings.update({
          where: { id: 'default' },
          data: { authPolicyVersion: { increment: 1 } },
        });
        await tx.session.updateMany({
          where: { revokedAt: null, id: { not: sessionId } },
          data: { revokedAt: new Date() },
        });
        await tx.session.update({
          where: { id: sessionId },
          data: { authPolicyVersion: policy.authPolicyVersion, emailMfaVerified: data.enabled },
        });
        await tx.emailVerification.deleteMany({});
      }
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'smtp.update',
          targetType: 'SmtpSettings',
          targetId: 'default',
          detail: {
            enabled: data.enabled,
            security: data.security,
            credentialChanged: Boolean(data.password || data.clearPassword),
          },
        },
      });
    });
    return this.getSettings();
  }
  async send(to: string, subject: string, text: string, allowDisabled = false) {
    const config = await this.infra.database.smtpSettings.findUnique({ where: { id: 'default' } });
    if (!config || (!config.enabled && !allowDisabled))
      throw new ServiceUnavailableException('邮件服务尚未配置或未启用');
    try {
      const password = config.encryptedPassword
        ? decryptSecret(
            config.encryptedPassword,
            this.infra.env.CHANNEL_ENCRYPTION_KEY,
            'smtp-password',
          )
        : '';
      const transport = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.security === 'TLS',
        requireTLS: config.security === 'STARTTLS',
        ignoreTLS: config.security === 'NONE',
        auth: config.username ? { user: config.username, pass: password } : undefined,
        tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
        disableFileAccess: true,
        disableUrlAccess: true,
        logger: false,
        debug: false,
      });
      const result = await transport.sendMail({
        from: { name: config.fromName, address: config.fromEmail },
        to,
        subject,
        text,
      });
      if (!result.accepted?.length || result.rejected?.length) throw new Error('delivery rejected');
    } catch {
      // 不透出上游响应：其中可能包含账号、凭据或邮件正文。
      throw new ServiceUnavailableException('邮件投递失败，请联系管理员检查 SMTP 配置');
    }
  }
}
