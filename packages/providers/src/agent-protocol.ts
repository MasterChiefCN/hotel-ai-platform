import { z } from 'zod';
import { UpstreamError } from './transport';
import { agentTools, agentFrameworkTools } from '../../contracts/src/agent';
import { exceeds } from '../../contracts/src/generation-limits';

export const toolCallSchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().regex(/^[a-zA-Z0-9_]{1,64}$/),
    arguments: z.record(z.string(), z.json()),
  })
  .strict();
export const conversationSchema = z
  .object({
    messages: z
      .array(
        z
          .object({
            role: z.enum(['system', 'user', 'assistant', 'tool']),
            content: z.string(),
            reasoning_content: z.string().optional(),
            reasoning: z.string().optional(),
            tool_call_id: z.string().max(200).optional(),
            tool_calls: z
              .array(
                z.object({
                  id: z.string().max(200),
                  type: z.literal('function'),
                  function: z.object({
                    name: z.string().max(64),
                    arguments: z.string(),
                  }),
                }),
              )
              .max(16)
              .optional(),
          })
          .strict(),
      )
      .min(1),
    tools: z
      .array(
        z
          .object({
            type: z.literal('function'),
            function: z
              .object({
                name: z.string().regex(/^[a-zA-Z0-9_]{1,64}$/),
                description: z.string().max(1000),
                parameters: z.record(z.string(), z.unknown()),
              })
              .strict(),
          })
          .strict(),
      )
      .max(agentTools.length + agentFrameworkTools.length + 1)
      .refine(
        (tools) => new Set(tools.map((t) => t.function.name)).size === tools.length,
        '工具名称不能重复',
      ),
  })
  .strict();
export type AgentConversation = z.infer<typeof conversationSchema>;
export const agentResponseSchema = z
  .object({
    content: z.string(),
    toolCalls: z.array(toolCallSchema).max(16),
    reasoningContent: z.string().optional(),
    reasoning: z.string().optional(),
  })
  .strict();

// Tool argument fragments can cross network chunks and UTF-8 boundaries.
export class ToolCallCollector {
  private readonly calls = new Map<number, { id: string; name: string; arguments: string }>();
  constructor(private readonly argumentChars: number | null = 16000) {}
  add(value: unknown) {
    const parts = z
      .array(
        z.object({
          index: z.number().int().min(0).max(15),
          id: z.string().max(200).optional(),
          type: z.literal('function').optional(),
          function: z
            .object({
              name: z.string().max(64).optional(),
              arguments: z.string().optional(),
            })
            .optional(),
        }),
      )
      .max(16)
      .parse(value);
    for (const p of parts) {
      const c = this.calls.get(p.index) ?? { id: '', name: '', arguments: '' };
      c.id += p.id ?? '';
      c.name += p.function?.name ?? '';
      c.arguments += p.function?.arguments ?? '';
      if (
        c.id.length > 200 ||
        c.name.length > 64 ||
        exceeds(c.arguments.length, this.argumentChars)
      )
        throw new UpstreamError('INVALID_TOOL_CALL');
      this.calls.set(p.index, c);
    }
  }
  finish() {
    const result = [...this.calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => toolCallSchema.parse({ ...c, arguments: JSON.parse(c.arguments || '{}') }));
    if (new Set(result.map((c) => c.id)).size !== result.length)
      throw new UpstreamError('INVALID_TOOL_CALL');
    return result;
  }
}
