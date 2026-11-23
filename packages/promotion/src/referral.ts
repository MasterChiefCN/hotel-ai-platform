import type { Prisma } from '@prisma/client';
import { keyedHash, safeEqual } from '../../security/src';
import { currentPromotionRule } from './ledger';

export const PROMOTION_COOKIE = 'hotel_promo';
export const PROMOTION_COOKIE_MS = 7 * 86400000;
const codePattern = /^[A-Za-z0-9_-]{43}$/;

export function signPromotionCode(code: string, key: string, now = Date.now()) {
  const value = `${code}.${now}`;
  return `${value}.${keyedHash(key, 'promotion-referral', value)}`;
}

export function readPromotionCode(signed: string, key: string, now = Date.now()) {
  const [code, timestamp, signature, extra] = signed.split('.');
  if (
    !code ||
    !codePattern.test(code) ||
    !timestamp ||
    !/^\d{13}$/.test(timestamp) ||
    !signature ||
    !/^[0-9a-f]{64}$/.test(signature) ||
    extra !== undefined
  )
    return undefined;
  const age = now - Number(timestamp);
  if (age < 0 || age >= PROMOTION_COOKIE_MS) return undefined;
  return safeEqual(signature, keyedHash(key, 'promotion-referral', `${code}.${timestamp}`))
    ? code
    : undefined;
}

export function activePromotionCode(db: Prisma.TransactionClient, code: string) {
  if (!codePattern.test(code)) return null;
  return db.promotionCode.findFirst({
    where: { code, user: { status: 'ACTIVE' } },
    select: {
      userId: true,
      user: { select: { promotionReferral: { select: { directId: true } } } },
    },
  });
}

export async function bindPromotion(tx: Prisma.TransactionClient, buyerId: string, code?: string) {
  if (!code || !(await currentPromotionRule(tx)).enabled) return;
  const promoter = await activePromotionCode(tx, code);
  if (!promoter || promoter.userId === buyerId) return;
  await tx.promotionReferral.create({
    data: {
      buyerId,
      directId: promoter.userId,
      indirectId: promoter.user.promotionReferral?.directId,
    },
  });
}
