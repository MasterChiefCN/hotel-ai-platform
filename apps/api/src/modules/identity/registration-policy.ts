import { BadRequestException } from '@nestjs/common';
import type { Prisma, RegistrationPolicy } from '@prisma/client';

export type RegistrationMethod = 'PHONE' | 'EMAIL' | 'WECHAT';

export const legacyRegistration: RegistrationPolicy = {
  id: 'default',
  revision: 0,
  enabled: true,
  phoneEnabled: false,
  emailEnabled: true,
  wechatEnabled: true,
  requireBoth: false,
  requireEmail: false,
  emailDomains: [],
  wechatVerification: 'LEGACY',
};

export async function registrationPolicy(db: Pick<Prisma.TransactionClient, 'registrationPolicy'>) {
  return (
    (await db.registrationPolicy.findUnique({ where: { id: 'default' } })) ?? legacyRegistration
  );
}

export function registrationRules(
  policy: RegistrationPolicy,
  method: RegistrationMethod,
  smtp: boolean,
) {
  const enabled =
    policy.enabled &&
    (method === 'PHONE'
      ? policy.phoneEnabled
      : method === 'EMAIL'
        ? policy.emailEnabled && (smtp || policy.revision === 0)
        : policy.wechatEnabled);
  return {
    enabled,
    phone:
      policy.requireBoth ||
      method === 'PHONE' ||
      (method === 'WECHAT' && policy.wechatVerification === 'PHONE'),
    email:
      policy.requireBoth ||
      policy.requireEmail ||
      (method === 'EMAIL' && smtp) ||
      (method === 'WECHAT' &&
        (policy.wechatVerification === 'EMAIL' ||
          (policy.wechatVerification === 'LEGACY' && smtp))),
  };
}

export function checkRegistrationEmail(policy: RegistrationPolicy, email: string) {
  const domain = email.split('@').at(-1)?.toLowerCase();
  if (policy.emailDomains.length && !policy.emailDomains.some((entry) => entry === domain))
    throw new BadRequestException('该邮箱域名未开放注册');
}
