import { z } from 'zod';
const credits = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,23})$/, '积分必须为不超过 24 位的非负整数字符串');
export const creditRatesSchema = z.discriminatedUnion('kind', [
  z
    .object({
      schemaVersion: z.literal(1),
      kind: z.literal('text'),
      inputPerMillion: credits,
      cachedInputPerMillion: credits,
      outputPerMillion: credits,
    })
    .strict(),
  z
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
    .strict(),
]);
