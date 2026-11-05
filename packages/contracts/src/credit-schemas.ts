import { z } from 'zod';
import { CREDIT_PATTERN, creditsString, parseCredits } from './credits';

export const creditAmountSchema = z
  .string()
  .trim()
  .regex(CREDIT_PATTERN, '请输入非负积分，最多两位小数')
  .refine((value) => {
    try {
      return parseCredits(value) >= 0n;
    } catch {
      return false;
    }
  }, '积分超出支持范围')
  .transform((value) => creditsString(parseCredits(value)));

export const positiveCreditsSchema = creditAmountSchema.refine(
  (value) => parseCredits(value) > 0n,
  '套餐积分必须大于零',
);
