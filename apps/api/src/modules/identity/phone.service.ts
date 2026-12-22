import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma, SmsSettings } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { sms } from 'tencentcloud-sdk-nodejs-sms';
import { InfrastructureService } from '../../infrastructure.service';
import {
  decryptSecret,
  keyedHash,
  randomToken,
  safeEqual,
  tokenHash,
} from '../../../../../packages/security/src';
import { recordAuthActivity } from '../../../../../packages/security/src/auth-activity';
import { SecurityService } from './security.service';

export type PhonePurpose = 'REGISTER' | 'WECHAT' | 'BIND' | 'RECOVERY' | 'TEST';
export const invalidPhoneCode = '验证码无效、已过期或尝试次数过多，请重新获取';
const isProviderCode = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^(?:FailedOperation|InvalidParameter(?:Value)?|UnauthorizedOperation|LimitExceeded|ResourceUnavailable|AuthFailure|InternalError|RequestLimitExceeded)(?:\.[A-Za-z][\w.]*)?$/.test(
    value,
  ) &&
  value.length <= 80;

export function mainlandPhone(value: string): string | undefined {
  const input = value.trim();
  return /^(?:\+86)?1[3-9]\d{9}$/.test(input) ? '+86' + input.slice(-11) : undefined;
}

export function requireMainlandPhone(value: string): string {
  const phone = mainlandPhone(value);
  if (!phone) throw new BadRequestException('请输入中国大陆手机号');
  return phone;
}

export function accountIdentifier(identifier: string): Prisma.UserWhereInput {
  const phone = mainlandPhone(identifier);
  if (phone) return { phone, phoneVerifiedAt: { not: null } };
  return identifier.includes('@') ? { email: identifier } : { username: identifier };
}

@Injectable()
export class SmsTransport {
  async send(
    config: SmsSettings,
    secret: string,
    phone: string,
    purpose: PhonePurpose,
    code: string,
  ) {
    const client = new sms.v20210111.Client({
      credential: { secretId: config.secretId, secretKey: secret },
      region: 'ap-guangzhou',
      profile: { httpProfile: { endpoint: 'sms.tencentcloudapi.com', reqTimeout: 8 } },
    });
    const template =
      purpose === 'BIND'
        ? config.bindingTemplate
        : purpose === 'RECOVERY'
          ? config.recoveryTemplate
          : config.registrationTemplate;
    const result = await client.SendSms({
      PhoneNumberSet: [phone],
      SmsSdkAppId: config.appId,
      SignName: config.signName,
      TemplateId: template,
      TemplateParamSet: [code],
    });
    if (result.SendStatusSet?.[0]?.Code !== 'Ok') {
      const reason = result.SendStatusSet?.[0]?.Code;
      throw new Error(isProviderCode(reason) ? reason : 'SMS_REJECTED');
    }
  }
}

@Injectable()
export class PhoneService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(SmsTransport) private readonly transport: SmsTransport,
  ) {}

  async settings() {
    return this.infra.database.smsSettings.findUnique({ where: { id: 'default' } });
  }

  async send(config: SmsSettings, phone: string, purpose: PhonePurpose, code: string) {
    try {
      const secret = decryptSecret(
        config.encryptedSecret,
        this.infra.env.CHANNEL_ENCRYPTION_KEY,
        'sms-secret',
      );
      await this.transport.send(config, secret, phone, purpose, code);
    } catch (error) {
      const providerCode = (error as { code?: unknown } | undefined)?.code;
      const reason = isProviderCode(providerCode)
        ? providerCode
        : error instanceof Error &&
            (isProviderCode(error.message) || error.message === 'SMS_REJECTED')
          ? error.message
          : 'SMS_DELIVERY_FAILED';
      await recordAuthActivity(this.infra.database, 'SMS', purpose, phone, 'FAILED', reason);
      throw new ServiceUnavailableException('短信发送失败，请稍后重试');
    }
    await recordAuthActivity(this.infra.database, 'SMS', purpose, phone, 'ACCEPTED');
  }

  async issue(
    phone: string,
    purpose: Exclude<PhonePurpose, 'TEST'>,
    binding: string,
    ip: string,
    deliver = true,
  ) {
    const config = await this.settings();
    if (!config?.enabled || (purpose === 'RECOVERY' && !config.recoveryEnabled))
      throw new BadRequestException('此短信功能未开启');
    await this.security.limit('sms-ip', ip, 12, 3600);
    await this.security.limit('sms-hour', phone, 5, 3600);
    await this.security.limit('sms-cooldown', phone, 1, 60);
    const verificationToken = randomToken();
    const id = tokenHash(verificationToken);
    if (deliver) {
      const code = randomInt(100000, 1000000).toString();
      const db = this.infra.database;
      await db.$transaction(async (tx) => {
        await tx.phoneChallenge.deleteMany({
          where: { OR: [{ expiresAt: { lt: new Date() } }, { phone, purpose, binding }] },
        });
        await tx.phoneChallenge.create({
          data: {
            id,
            phone,
            purpose,
            binding,
            codeHash: keyedHash(
              this.infra.env.CHANNEL_ENCRYPTION_KEY,
              'phone-code',
              id + ':' + code,
            ),
            expiresAt: new Date(Date.now() + 600000),
          },
        });
      });
      try {
        await this.send(config, phone, purpose, code);
      } catch (error) {
        await db.phoneChallenge.deleteMany({ where: { id } });
        if (purpose !== 'RECOVERY') throw error;
      }
    }
    return { verificationToken, expiresIn: 600, phone };
  }

  async check(token: string, code: string, purpose: Exclude<PhonePurpose, 'TEST'>) {
    const id = tokenHash(token);
    const [row] = await this.infra.database.$queryRaw<
      {
        id: string;
        phone: string;
        binding: string;
        codeHash: string;
      }[]
    >`
      UPDATE "PhoneChallenge" SET attempts = attempts + 1
      WHERE id = ${id} AND purpose = ${purpose} AND "consumedAt" IS NULL
        AND "expiresAt" > now() AND attempts < 5
      RETURNING id, phone, binding, "codeHash"`;
    if (
      !row ||
      !safeEqual(
        row.codeHash,
        keyedHash(this.infra.env.CHANNEL_ENCRYPTION_KEY, 'phone-code', id + ':' + code),
      )
    )
      throw new BadRequestException(invalidPhoneCode);
    return row;
  }

  async consume(tx: Prisma.TransactionClient, id: string, binding: string) {
    const result = await tx.phoneChallenge.updateMany({
      where: { id, binding, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (!result.count) throw new BadRequestException(invalidPhoneCode);
  }
}
