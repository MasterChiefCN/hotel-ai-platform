import { z } from 'zod';
import type { SearchConfig } from '../../contracts/src/agent';

export const searchConfigSchema = z
  .object({
    enabled: z.boolean(),
    creditsPerSearch: z.string().regex(/^[1-9]\d{0,8}$/),
    maxSearches: z.number().int().min(1).max(10),
    maxPages: z.number().int().min(0).max(5),
  })
  .strict();
export const defaultSearchConfig: SearchConfig = {
  enabled: false,
  creditsPerSearch: '1',
  maxSearches: 3,
  maxPages: 3,
};
export const searchSettingsSchema = z
  .object({
    revision: z.number().int().min(0),
    config: searchConfigSchema,
    apiKey: z
      .string()
      .trim()
      .max(500)
      .regex(/^[\x21-\x7e]*$/)
      .optional(),
    clearApiKey: z.boolean().default(false),
  })
  .strict();
