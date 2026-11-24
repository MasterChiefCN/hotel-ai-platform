import { BadRequestException, HttpException, Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { InfrastructureService } from '../../infrastructure.service';
import { keyedHash, randomToken, safeEqual, tokenHash } from '../../../../../packages/security/src';
import { MailService } from '../mail/mail.service';
import { SecurityService } from './security.service';

@Injectable()
export class VerificationService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}
  async issue(
    email: string,
    purpose: 'REGISTER' | 'BIND' | 'WECHAT',
    policyVersion: number,
    {
      userId,
      credentialHash,
      adminBinding,
    }: {
      userId?: string;
      credentialHash?: string;
      adminBinding?: boolean;
    } = {},
  ) {
    if (!adminBinding) {
      await this.security.limit('mail-cooldown', `${purpose}:${email}`, 1, 60);
      await this.security.limit('mail-hour', email, 8, 3600);
    }
    const token = randomToken();
    const id = tokenHash(token);
    const code = randomInt(100000, 1000000).toString();
    const codeHash = keyedHash(
      this.infra.env.CHANNEL_ENCRYPTION_KEY,
      'email-code',
      `${id}:${code}`,
    );
    const verification = await this.infra.database.emailVerification.create({
      data: {
        id,
        email,
        purpose,
        userId,
        credentialHash,
        policyVersion,
        codeHash,
        expiresAt: new Date(Date.now() + 600000),
      },
    });
    try {
      await this.mail.send(
        email,
        {
          template:
            purpose === 'WECHAT'
              ? 'WECHAT_REGISTER_CODE'
              : purpose === 'BIND'
                ? 'BIND_CODE'
                : 'REGISTER_CODE',
          code,
        },
        purpose === 'BIND',
      );
    } catch (error) {
      await this.infra.database.emailVerification.deleteMany({ where: { id } });
      throw error;
    }
    // 清理过期凭据，数据库不会积累无限历史验证码。
    await this.infra.database.emailVerification.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    return { verificationToken: token, expiresIn: 600, email: verification.email };
  }
  // 失败次数单独提交，不能随注册事务回滚而恢复尝试次数。
  async check(token: string, code: string, purpose: string) {
    const id = tokenHash(token);
    const rows = await this.infra.database.$queryRaw<
      {
        id: string;
        email: string;
        purpose: string;
        userId: string | null;
        credentialHash: string | null;
        policyVersion: number;
        codeHash: string;
        attempts: number;
      }[]
    >`
      UPDATE "EmailVerification" SET attempts = attempts + 1
      WHERE id = ${id} AND purpose = ${purpose} AND "consumedAt" IS NULL AND "expiresAt" > now() AND attempts < 5
      RETURNING id, email, purpose, "userId", "credentialHash", "policyVersion", "codeHash", attempts`;
    const row = rows[0];
    if (!row) throw new BadRequestException('验证码已过期、已使用或尝试次数过多');
    if (
      !safeEqual(
        row.codeHash,
        keyedHash(this.infra.env.CHANNEL_ENCRYPTION_KEY, 'email-code', `${id}:${code}`),
      )
    ) {
      if (row.attempts >= 5) throw new HttpException('验证码尝试次数过多，请重新获取', 429);
      throw new BadRequestException('验证码错误');
    }
    return row;
  }
  async consume(tx: Prisma.TransactionClient, id: string, policyVersion: number) {
    const result = await tx.emailVerification.updateMany({
      where: { id, policyVersion, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (result.count !== 1)
      throw new BadRequestException('验证码已使用或验证策略已变化，请重新获取');
  }
}
