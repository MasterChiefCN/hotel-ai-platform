import { z } from 'zod';
import type { CreditRates } from '../../contracts/src/channels';
import { BillingError } from '../../billing/src/calendar';
export const generationInput = z
  .object({
    modelId: z.uuid(),
    prompt: z.string().trim().min(1).max(8000),
    maxOutputTokens: z.number().int().min(1).max(4096).default(1024),
    size: z.enum(['auto', '1024x1024', '1024x1536', '1536x1024']).default('1024x1024'),
    quality: z.enum(['auto', 'low', 'medium', 'high']).default('low'),
  })
  .strict();
export type Input = z.infer<typeof generationInput>;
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
export function budget(rates: CreditRates, input: Input) {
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
        input: BigInt(new TextEncoder().encode(input.prompt).length + 128),
        cached: 0n,
        output: BigInt(input.maxOutputTokens),
      },
    );
  } else {
    const rate = rates.images.find((r) => r.size === input.size && r.quality === input.quality);
    if (!rate) throw new BillingError(400, '该尺寸与质量尚未配置价格');
    amount = BigInt(rate.credits);
  }
  if (amount > 9223372036854775807n) throw new BillingError(400, '模型预算超出支持范围');
  return amount > 0n ? amount : 1n;
}
