import { BadRequestException, HttpException, Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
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

const invalidCode = '验证码无效、已过期或尝试次数过多，请重新获取';
@Injectable()
export class RecoveryService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(VerificationService) private readonly verification: VerificationService,
  ) {}

  async request(input: unknown, ip: string) {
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
          subject: '智宿AI 找回密码验证码',
          verificationId: id,
          text: `你的智宿AI找回密码验证码：${code}\n验证码 10 分钟内有效，最多尝试 5 次，仅用于重置密码。若非本人操作，请忽略此邮件。`,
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
        })
        .strict()
        .refine((value) => value.newPassword === value.confirmPassword, {
          message: '两次输入的密码不一致',
          path: ['confirmPassword'],
        }),
      input,
    );
    await this.security.limit('recovery-verify-ip', ip, 50, 900);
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
          detail: {},
        },
      });
      await queueRecoveryMail(tx, this.infra.env.CHANNEL_ENCRYPTION_KEY, {
        to: proof.email,
        subject: '智宿AI 密码重置成功',
        text: '你的智宿AI账号密码已重置，所有设备已退出登录。请使用新密码重新登录。若非本人操作，请立即联系平台管理员。',
      });
    });
    return { message: '密码已重置，所有设备已退出，请使用新密码重新登录。' };
  }
}
