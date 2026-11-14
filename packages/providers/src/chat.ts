import { z } from 'zod';

const token = z.number().int().min(0);
export const chatChunkSchema = z.object({
  id: z.string().max(200).optional(),
  choices: z.array(
    z.object({
      index: z.number().int().optional(),
      delta: z.object({
        content: z.string().nullable().optional(),
        reasoning_content: z.string().nullable().optional(),
        reasoning: z.string().nullable().optional(),
        tool_calls: z.unknown().optional(),
      }),
      finish_reason: z.string().nullable().optional(),
    }),
  ),
  usage: z
    .object({
      prompt_tokens: token,
      completion_tokens: token,
      prompt_tokens_details: z.object({ cached_tokens: token }).optional(),
    })
    .nullable()
    .optional(),
});

export function hasChatProgress(chunk: z.infer<typeof chatChunkSchema>) {
  return chunk.choices.some(
    ({ delta, index }) =>
      (index ?? 0) === 0 &&
      Boolean(
        delta.content ||
        delta.reasoning_content ||
        delta.reasoning ||
        (Array.isArray(delta.tool_calls) &&
          delta.tool_calls.some((call: unknown) => {
            const result = z
              .object({
                id: z.string().optional(),
                function: z
                  .object({ name: z.string().optional(), arguments: z.string().optional() })
                  .optional(),
              })
              .safeParse(call);
            return (
              result.success &&
              Boolean(
                result.data.id || result.data.function?.name || result.data.function?.arguments,
              )
            );
          })),
      ),
  );
}
