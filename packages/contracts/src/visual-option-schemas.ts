import { z } from 'zod';
import { maxVisualOptions } from './visual-factory';

export const visualOptionsSchema = z
  .array(
    z.strictObject({
      id: z.uuid(),
      label: z.string().trim().min(1).max(60),
      prompt: z.string().trim().min(1).max(2000),
    }),
  )
  .max(maxVisualOptions)
  .refine((options) => new Set(options.map(({ id }) => id)).size === options.length);

export const visualOptionIdsSchema = z
  .array(z.uuid())
  .max(maxVisualOptions)
  .refine((ids) => new Set(ids).size === ids.length);
