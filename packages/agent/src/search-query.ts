import { z } from 'zod';

const rangeDays = { day: 1, week: 7, month: 30, year: 365 } as const;
export const webSearchSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .describe('搜索关键词，最多128个Unicode字符；指定timeRange时最多111个字符'),
    timeRange: z
      .enum(['day', 'week', 'month', 'year'])
      .optional()
      .describe('最近1/7/30/365天，按北京时间日期转换为after搜索条件'),
  })
  .strict()
  .superRefine((args, ctx) => {
    // " after:YYYY-MM-DD" takes 17 characters of the upstream query budget.
    if ([...args.query].length + (args.timeRange ? 17 : 0) > 128)
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: args.timeRange
          ? '指定时间范围时搜索词最多111个Unicode字符，请缩短关键词'
          : '搜索词最多128个Unicode字符，请缩短关键词',
      });
  });

export type WebSearchInput = z.infer<typeof webSearchSchema>;
export function buildSearchQuery(args: WebSearchInput, referenceDate: Date) {
  const parsed = webSearchSchema.parse(args);
  if (!parsed.timeRange) return parsed.query;
  // Anchor the date to the run, so retries/recovery never move the search window.
  const since = new Date(referenceDate.getTime() + 8 * 60 * 60 * 1000);
  since.setUTCDate(since.getUTCDate() - rangeDays[parsed.timeRange]);
  return `${parsed.query} after:${since.toISOString().slice(0, 10)}`;
}
