import { z } from 'zod';
import { parseCredits } from '../../contracts/src/credits';
import type { CreditRates } from '../../contracts/src/channels';
import { BillingError } from '../../billing/src/calendar';
import { imageSizeSchema } from '../../contracts/src/image-schemas';
import { REFERENCE_MAX_FILES } from '../../contracts/src/references';
export const generationInput = z
  .object({
    modelId: z.uuid(),
    prompt: z.string().trim().min(1),
    // Compatibility input only; new requests always lock the administrator's value.
    maxOutputTokens: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .default(1024),
    size: z.union([z.literal('auto'), imageSizeSchema]).default('auto'),
    quality: z.enum(['auto', 'low', 'medium', 'high']).default('auto'),
    referenceIds: z
      .array(z.uuid())
      .max(REFERENCE_MAX_FILES)
      .default([])
      .refine((ids) => new Set(ids).size === ids.length),
  })
  .strict();
export type Input = Omit<z.infer<typeof generationInput>, 'referenceIds'> & {
  referenceIds?: string[];
};
export interface Usage {
  input: bigint;
  cached: bigint;
  output: bigint;
}
const million = 1000000n;
// Determine eligibility from the locked rates, never from a later price version.
export function isFree(rates: CreditRates, input: Input): boolean {
  return rates.kind === 'text'
    ? [rates.inputPerMillion, rates.cachedInputPerMillion, rates.outputPerMillion].every(
        (value) => parseCredits(value) === 0n,
      )
    : imageCharge(rates, input) === 0n;
}
export function textCharge(rates: Extract<CreditRates, { kind: 'text' }>, usage: Usage) {
  if (usage.cached > usage.input || [usage.input, usage.cached, usage.output].some((v) => v < 0n))
    throw new BillingError(400, '用量无效');
  const numerator =
    (usage.input - usage.cached) * parseCredits(rates.inputPerMillion) +
    usage.cached * parseCredits(rates.cachedInputPerMillion) +
    usage.output * parseCredits(rates.outputPerMillion);
  return (numerator + million - 1n) / million;
}
export function imageCharge(
  rates: Extract<CreditRates, { kind: 'image-generation' }>,
  input: Input,
  imageCount = 1,
) {
  if (!Number.isSafeInteger(imageCount) || imageCount < 1)
    throw new BillingError(400, '图片张数无效');
  if (rates.schemaVersion === 2) return parseCredits(rates.creditsPerImage) * BigInt(imageCount);
  // 兼容已锁定的旧价格任务，不改写旧价格或将其猜测转换为新单价。
  const rate = rates.images.find((r) => r.size === input.size && r.quality === input.quality);
  if (!rate) throw new BillingError(400, '该尺寸与质量尚未配置价格');
  const credits = input.referenceIds?.length ? rate.editCredits : rate.credits;
  if (credits === undefined) throw new BillingError(400, '该尺寸与质量尚未配置参考图生成价格');
  return parseCredits(credits) * BigInt(imageCount);
}
