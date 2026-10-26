import { z } from 'zod';
import type { CreditRates } from '../../contracts/src/channels';
import { BillingError } from '../../billing/src/calendar';
import { imageSizeSchema } from '../../contracts/src/image-schemas';
import { REFERENCE_MAX_FILES } from '../../contracts/src/references';
export const generationInput = z
  .object({
    modelId: z.uuid(),
    prompt: z.string().trim().min(1).max(8000),
    maxOutputTokens: z.number().int().min(1).max(4096).default(1024),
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
export function textCharge(rates: Extract<CreditRates, { kind: 'text' }>, usage: Usage) {
  if (usage.cached > usage.input || [usage.input, usage.cached, usage.output].some((v) => v < 0n))
    throw new BillingError(400, '用量无效');
  const numerator =
    (usage.input - usage.cached) * BigInt(rates.inputPerMillion) +
    usage.cached * BigInt(rates.cachedInputPerMillion) +
    usage.output * BigInt(rates.outputPerMillion);
  return (numerator + million - 1n) / million;
}
export function budget(
  rates: CreditRates,
  input: Input,
  references: { width: number; height: number }[] = [],
) {
  let amount: bigint;
  if (rates.kind === 'text') {
    // UTF-8 字节数加消息封装余量，仅作保守预算；实际超预算须人工核对。
    const inputRate =
      BigInt(rates.inputPerMillion) > BigInt(rates.cachedInputPerMillion)
        ? rates.inputPerMillion
        : rates.cachedInputPerMillion;
    amount = textCharge(
      { ...rates, inputPerMillion: inputRate },
      {
        input: BigInt(
          new TextEncoder().encode(input.prompt).length +
            128 +
            // 图片元数据来自服务端完整解码；自动预估，不再要求管理员配置图片 Token。
            // 这是预留估算，实际仍按上游 usage；超出冻结继续进入核对。
            references.reduce(
              (total, ref) =>
                total + 1024 + Math.ceil(ref.width / 512) * Math.ceil(ref.height / 512) * 256,
              0,
            ),
        ),
        cached: 0n,
        output: BigInt(input.maxOutputTokens),
      },
    );
  } else {
    amount = imageCharge(rates, input);
  }
  if (amount > 9223372036854775807n) throw new BillingError(400, '模型预算超出支持范围');
  return amount > 0n ? amount : 1n;
}
export function imageCharge(
  rates: Extract<CreditRates, { kind: 'image-generation' }>,
  input: Input,
  imageCount = 1,
) {
  if (!Number.isSafeInteger(imageCount) || imageCount < 1)
    throw new BillingError(400, '图片张数无效');
  if (rates.schemaVersion === 2) return BigInt(rates.creditsPerImage) * BigInt(imageCount);
  // 兼容已锁定的旧价格任务，不改写旧价格或将其猜测转换为新单价。
  const rate = rates.images.find((r) => r.size === input.size && r.quality === input.quality);
  if (!rate) throw new BillingError(400, '该尺寸与质量尚未配置价格');
  const credits = input.referenceIds?.length ? rate.editCredits : rate.credits;
  if (credits === undefined) throw new BillingError(400, '该尺寸与质量尚未配置参考图生成价格');
  return BigInt(credits) * BigInt(imageCount);
}
