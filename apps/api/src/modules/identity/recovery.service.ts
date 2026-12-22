import { BadRequestException, HttpException, Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Prisma, User } from '@prisma/client';
import { InfrastructureService } from '../../infrastructure.service';
import {
  hashPassword,
  keyedHash,
  randomToken,
  tokenHash,
} from '../../../../../packages/security/src';
import { queueRecoveryMail } from '../../../../../packages/mail/src/recovery';
import { emailSchema, parse, passwordSchema } from '../validation';
import { SecurityService } from './security.service';
import { VerificationService } from './verification.service';
import { PhoneService, requireMainlandPhone } from './phone.service';

const invalidCode = '验证码无效、已过期或尝试次数过多，请重新获取';
@Injectable()
export class RecoveryService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(VerificationService) private readonly verification: VerificationService,
    @Inject(PhoneService) private readonly phone: PhoneService,
  ) {}

  async request(input: unknown, ip: string) {
    if (input && typeof input === 'object' && 'phone' in input) {
      const data = parse(z.object({ phone: z.string().max(20) }).strict(), input);
      const phone = requireMainlandPhone(data.phone);
      const [policy, user] = await Promise.all([
        this.infra.database.platformSettings.findUnique({ where: { id: 'default' } }),
        this.infra.database.user.findUnique({ where: { phone } }),
      ]);
      if (!policy?.initializedAt) throw new BadRequestException('平台尚未完成初始化');
      const active = user?.status === 'ACTIVE' && Boolean(user.phoneVerifiedAt);
      const challenge = await this.phone.issue(
        phone,
        'RECOVERY',
        active ? this.phoneBinding(user!, policy.authPolicyVersion) : '',
        ip,
        active,
      );
      return { ...challenge, message: '如该手机号已绑定并验证，系统将发送重置验证码。' };
    }
    const { email } = parse(z.object({ email: emailSchema }).strict(), input);
    await this.security.limit('recovery-code-ip', ip, 30, 3600);
    await this.security.limit('mail-cooldown', `RESET_PASSWORD:${email}`, 1, 60);
    await this.security.limit('mail-hour', email, 8, 3600);
    const token = randomToken();
    const id = tokenHash(token);
    const code = randomInt(100000, 1000000).toString();
    await this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
      const policy = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
      const smtp = await tx.smtpSettings.findUnique({ where: { id: 'default' } });
      if (!policy.initializedAt || !smtp)
        throw new BadRequestException('平台尚未配置邮件找回，请联系管理员');
      const user = await tx.user.findUnique({ where: { email } });
      if (user?.status === 'ACTIVE' && user.emailVerifiedAt) {
        await tx.emailVerification.deleteMany({ where: { email, purpose: 'RESET_PASSWORD' } });
        await tx.emailVerification.create({
          data: {
            id,
            email,
            purpose: 'RESET_PASSWORD',
            userId: user.id,
            credentialHash: tokenHash(user.passwordHash),
            policyVersion: policy.authPolicyVersion,
            codeHash: keyedHash(
              this.infra.env.CHANNEL_ENCRYPTION_KEY,
              'email-code',
              `${id}:${code}`,
            ),
            expiresAt: new Date(Date.now() + 600000),
          },
        });
        await queueRecoveryMail(tx, this.infra.env.CHANNEL_ENCRYPTION_KEY, {
          to: email,
          verificationId: id,
          message: { template: 'RESET_PASSWORD_CODE', code },
        });
      }
    });
    // 不存在、未验证或停用账号得到相同格式的随机凭据，不发送邮件、不改变账号。
    return {
      verificationToken: token,
      expiresIn: 600,
      email,
      message:
        '如该邮箱已绑定并验证，系统将发送重置验证码。请检查收件箱，未收到可稍后重试或联系管理员。',
    };
  }

  async reset(input: unknown, ip: string) {
    const data = parse(
      z
        .object({
          verificationToken: z.string().length(43),
          code: z.string().regex(/^\d{6}$/),
          newPassword: passwordSchema,
          confirmPassword: passwordSchema,
          method: z.enum(['EMAIL', 'SMS']).optional(),
        })
        .strict()
        .refine((value) => value.newPassword === value.confirmPassword, {
          message: '两次输入的密码不一致',
          path: ['confirmPassword'],
        }),
      input,
    );
    await this.security.limit('recovery-verify-ip', ip, 50, 900);
    if (data.method === 'SMS') {
      const proof = await this.phone.check(data.verificationToken, data.code, 'RECOVERY');
      const passwordHash = await hashPassword(data.newPassword);
      await this.infra.database.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
        const [policy, user, sms] = await Promise.all([
          tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } }),
          tx.user.findUnique({ where: { phone: proof.phone } }),
          tx.smsSettings.findUnique({ where: { id: 'default' } }),
        ]);
        if (
          !policy.initializedAt ||
          !sms?.enabled ||
          !sms.recoveryEnabled ||
          !user?.phoneVerifiedAt ||
          user.status !== 'ACTIVE'
        )
          throw new BadRequestException(invalidCode);
        await this.phone.consume(tx, proof.id, this.phoneBinding(user, policy.authPolicyVersion));
        await this.finishReset(tx, user, passwordHash, 'SMS');
      });
      return { message: '密码已重置，所有设备已退出，请使用新密码重新登录。' };
    }
    const proof = await this.verification
      .check(data.verificationToken, data.code, 'RESET_PASSWORD')
      .catch((error: unknown) => {
        if (error instanceof HttpException && [400, 429].includes(error.getStatus()))
          throw new BadRequestException(invalidCode);
        throw error;
      });
    const passwordHash = await hashPassword(data.newPassword);
    await this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
      const policy = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
      const user = proof.userId ? await tx.user.findUnique({ where: { id: proof.userId } }) : null;
      if (
        !policy.initializedAt ||
        !user ||
        user.status !== 'ACTIVE' ||
        !user.emailVerifiedAt ||
        user.email !== proof.email ||
        proof.credentialHash !== tokenHash(user.passwordHash) ||
        proof.policyVersion !== policy.authPolicyVersion
      )
        throw new BadRequestException(invalidCode);
      await this.verification.consume(tx, proof.id, policy.authPolicyVersion);
      await this.finishReset(tx, user, passwordHash, 'EMAIL');
    });
    return { message: '密码已重置，所有设备已退出，请使用新密码重新登录。' };
  }

  private phoneBinding(user: User, policyVersion: number) {
    return tokenHash(JSON.stringify([user.id, user.passwordHash, user.phone, policyVersion]));
  }

  private async finishReset(
    tx: Prisma.TransactionClient,
    user: User,
    passwordHash: string,
    method: 'EMAIL' | 'SMS',
  ) {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.emailVerification.deleteMany({ where: { userId: user.id } });
    await tx.auditLog.create({
      data: {
        actorId: user.id,
        action: 'user.reset-password',
        targetType: 'User',
        targetId: user.id,
        detail: { method },
      },
    });
    if (
      user.email &&
      user.emailVerifiedAt &&
      (await tx.smtpSettings.findUnique({ where: { id: 'default' } }))
    )
      await queueRecoveryMail(tx, this.infra.env.CHANNEL_ENCRYPTION_KEY, {
        to: user.email,
        message: { template: 'PASSWORD_RESET', occurredAt: new Date().toISOString() },
      });
  }
}
