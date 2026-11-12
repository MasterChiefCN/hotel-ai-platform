import { z } from 'zod';

// null explicitly means no application-level limit, never a fallback value.
const limit = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable();
export const generationLimitsSchema = z
  .object({
    textMaxOutputTokens: limit,
    textContextTokens: limit,
    textPromptChars: limit,
    textInputChars: limit,
    textResultChars: limit,
    imagePromptChars: limit,
    imageDescriptionChars: limit,
    imageInstructionChars: limit,
    systemPromptChars: limit,
    templatePromptChars: limit,
    historyTurns: limit,
    historyChars: limit,
    historyReplyChars: limit,
    conversationMessages: limit,
    conversationMessageChars: limit,
    toolResultChars: limit,
    toolArgumentChars: limit,
    contextSnippetChars: limit,
    contextOverflow: z.enum(['reject', 'trim-history']),
  })
  .strict()
  .refine(
    (v) =>
      v.textContextTokens === null ||
      v.textMaxOutputTokens === null ||
      v.textMaxOutputTokens < v.textContextTokens,
    { message: '最大输出 Token 必须小于上下文窗口', path: ['textMaxOutputTokens'] },
  );
export type GenerationLimits = z.infer<typeof generationLimitsSchema>;
export const generationPolicySchema = z
  .object({
    revision: z.number().int().nonnegative(),
    limits: generationLimitsSchema,
  })
  .strict();
export type GenerationPolicy = z.infer<typeof generationPolicySchema>;

// Only for migration and tasks created before configurable limits existed.
export const legacyGenerationLimits: GenerationLimits = {
  textMaxOutputTokens: 4096,
  textContextTokens: null,
  textPromptChars: 20000,
  textInputChars: 2500,
  textResultChars: 200000,
  imagePromptChars: 8000,
  imageDescriptionChars: 2500,
  imageInstructionChars: 1200,
  systemPromptChars: 2500,
  templatePromptChars: 3000,
  historyTurns: 6,
  historyChars: 18000,
  historyReplyChars: 4000,
  conversationMessages: 80,
  conversationMessageChars: 24000,
  toolResultChars: 10000,
  toolArgumentChars: 16000,
  contextSnippetChars: 4000,
  contextOverflow: 'reject',
};
export const limitLabels: Record<Exclude<keyof GenerationLimits, 'contextOverflow'>, string> = {
  textMaxOutputTokens: '最大输出 Token',
  textContextTokens: '上下文窗口 Token',
  textPromptChars: '文本完整提示词字符数',
  textInputChars: '文本需求与资料字符数',
  textResultChars: '生成结果字符数',
  imagePromptChars: '图片完整提示词字符数',
  imageDescriptionChars: '创作描述字符数',
  imageInstructionChars: '图片调整要求字符数',
  systemPromptChars: '助手系统提示词字符数',
  templatePromptChars: '模板提示词字符数',
  historyTurns: '历史对话轮数',
  historyChars: '历史对话总字符数',
  historyReplyChars: '单条历史回复字符数',
  conversationMessages: '发送消息条数',
  conversationMessageChars: '单条消息字符数',
  toolResultChars: '工具结果字符数',
  toolArgumentChars: '工具参数字符数',
  contextSnippetChars: '基准内容节选字符数',
};
export function exceeds(value: number, maximum: number | null) {
  return maximum !== null && value > maximum;
}
export function clipContent(value: string, maximum: number | null) {
  return maximum === null ? value : value.slice(0, maximum);
}
