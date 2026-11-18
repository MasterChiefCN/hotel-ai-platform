import type { Prisma, PrismaClient } from '@prisma/client';
import { BillingError } from '../../billing/src/calendar';
import {
  generationLimitsSchema,
  generationPolicySchema,
  legacyGenerationLimits,
  exceeds,
  type GenerationLimits,
  type GenerationPolicy,
} from '../../contracts/src/generation-limits';
import { conversationSchema, type AgentConversation } from '../../providers/src/agent-protocol';

export async function generationPolicy(
  db: PrismaClient | Prisma.TransactionClient,
): Promise<GenerationPolicy> {
  const row = await db.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
  return {
    revision: row.generationRevision,
    limits: generationLimitsSchema.parse(row.generationLimits),
  };
}
export function runPolicy(run: { generationPolicy: unknown }): GenerationPolicy {
  return run.generationPolicy
    ? generationPolicySchema.parse(run.generationPolicy)
    : { revision: 0, limits: legacyGenerationLimits };
}
export function checkChars(value: string, maximum: number | null, label: string) {
  if (exceeds(value.length, maximum))
    throw new BillingError(400, `${label}最多 ${maximum} 字符，请精简后重试`);
}
// Apply only to explicitly selected content fields, not identifiers or enum values.
export function checkContent(value: unknown, maximum: number | null, label = '输入内容'): void {
  if (typeof value === 'string') checkChars(value, maximum, label);
  else if (Array.isArray(value)) for (const item of value) checkContent(item, maximum, label);
  else if (value && typeof value === 'object')
    for (const item of Object.values(value)) checkContent(item, maximum, label);
}

// Conservative UTF-8 text estimate including serialized tool schemas and protocol overhead.
// This is deliberately not advertised as an exact vendor tokenizer; image tokens remain upstream-owned.
export function estimatedContextTokens(conversation: AgentConversation) {
  return (
    Buffer.byteLength(JSON.stringify(conversation), 'utf8') + conversation.messages.length * 16
  );
}
export function prepareConversation(
  raw: AgentConversation,
  limits: GenerationLimits,
): AgentConversation {
  const conversation = conversationSchema.parse(raw);
  const messages = [...conversation.messages];
  // Skill tool output is server-loaded Markdown. Keep it whole while still counting it
  // against the context window. Other tool results and messages keep their character limits.
  const skillResults = new Set<(typeof messages)[number]>();
  let skillCalls = new Set<string>();
  for (const message of messages) {
    if (message.role === 'tool') {
      if (message.tool_call_id && skillCalls.delete(message.tool_call_id))
        skillResults.add(message);
    } else {
      skillCalls = new Set(
        (message.role === 'assistant' ? (message.tool_calls ?? []) : [])
          .filter((call) => call.function.name === 'load_skill')
          .map((call) => call.id),
      );
    }
  }
  const messageChars = (message: (typeof messages)[number]) =>
    (skillResults.has(message) ? 0 : message.content.length) +
    (message.reasoning_content?.length ?? 0) +
    (message.reasoning?.length ?? 0);
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  // Remove only complete earlier turns, preserving the system prompt, current user and its tool cycle.
  const trim = () => {
    const start = messages.findIndex((m) => m.role === 'user');
    if (start < 0 || messages[start] === conversation.messages[lastUser]) return false;
    const next = messages.findIndex((m, i) => i > start && m.role === 'user');
    if (next < 0) return false;
    messages.splice(start, next - start);
    return true;
  };
  const overflow = () => {
    const current = { ...conversation, messages };
    return (
      exceeds(messages.length, limits.conversationMessages) ||
      messages.some((m) => exceeds(messageChars(m), limits.conversationMessageChars)) ||
      exceeds(
        messages.reduce(
          (sum, m) =>
            sum +
            messageChars(m) +
            (m.tool_calls ?? []).reduce(
              (n, call) => n + call.function.name.length + call.function.arguments.length,
              0,
            ),
          0,
        ) + (conversation.tools.length ? JSON.stringify(conversation.tools).length : 0),
        limits.textPromptChars,
      ) ||
      (limits.textContextTokens !== null &&
        estimatedContextTokens(current) + (limits.textMaxOutputTokens ?? 0) >
          limits.textContextTokens)
    );
  };
  while (overflow()) {
    if (limits.contextOverflow !== 'trim-history' || !trim())
      throw new BillingError(400, '当前对话或资料超过服务长度上限，请精简内容或新建对话');
  }
  for (const message of messages)
    for (const call of message.tool_calls ?? [])
      checkChars(call.function.arguments, limits.toolArgumentChars, '工具参数');
  return { ...conversation, messages };
}
