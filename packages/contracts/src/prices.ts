import { z } from 'zod';
const credits = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,23})$/, '积分必须为不超过 24 位的非负整数字符串');
const textRatesSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('text'),
    inputPerMillion: credits,
    cachedInputPerMillion: credits,
    outputPerMillion: credits,
  })
  .strict();
const legacyImageRatesSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('image-generation'),
    images: z
      .array(
        z
          .object({
            size: z.enum(['auto', '1024x1024', '1024x1536', '1536x1024']),
            quality: z.enum(['auto', 'low', 'medium', 'high']),
            credits,
            editCredits: credits.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(16)
      .refine(
        (v) => new Set(v.map((x) => `${x.size}:${x.quality}`)).size === v.length,
        '尺寸/质量重复',
      ),
  })
  .strict();
export const currentCreditRatesSchema = z.union([
  textRatesSchema,
  z
    .object({
      schemaVersion: z.literal(2),
      kind: z.literal('image-generation'),
      creditsPerImage: credits,
    })
    .strict(),
]);
// 旧价格仅用于读取历史和完成已锁价的排队任务，不能再通过后台新增。
export const creditRatesSchema = z.union([currentCreditRatesSchema, legacyImageRatesSchema]);
