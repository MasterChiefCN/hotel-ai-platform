import { describe, expect, it } from 'vitest';
import {
  generationLimitsSchema,
  legacyGenerationLimits,
  clipContent,
} from '../../packages/contracts/src/generation-limits';
import { prepareConversation, estimatedContextTokens } from '../../packages/generation/src/limits';
import {
  ToolCallCollector,
  type AgentConversation,
} from '../../packages/providers/src/agent-protocol';

const unlimited = generationLimitsSchema.parse(
  Object.fromEntries(
    Object.keys(legacyGenerationLimits).map((key) => [
      key,
      key === 'contextOverflow' ? 'reject' : null,
    ]),
  ),
);
describe('管理员生成参数和上下文处理', () => {
  it('允许取消每项业务限制和设置超过旧固定值的上限，拒绝无效值与窗口冲突', () => {
    expect(generationLimitsSchema.parse(unlimited)).toEqual(unlimited);
    expect(
      generationLimitsSchema.parse({ ...unlimited, textMaxOutputTokens: 100000 }),
    ).toMatchObject({ textMaxOutputTokens: 100000 });
    for (const value of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
      expect(
        generationLimitsSchema.safeParse({ ...unlimited, textInputChars: value }).success,
      ).toBe(false);
    expect(
      generationLimitsSchema.safeParse({
        ...unlimited,
        textMaxOutputTokens: 8192,
        textContextTokens: 4096,
      }).success,
    ).toBe(false);
  });
  it('不限时完整保留超过旧24000字符和80条消息的上下文', () => {
    const messages = Array.from({ length: 90 }, () => ({
      role: 'user' as const,
      content: '资料'.repeat(16000),
    }));
    expect(prepareConversation({ messages, tools: [] }, unlimited).messages).toEqual(messages);
    expect(clipContent(messages[0]!.content, null)).toBe(messages[0]!.content);
  });
  it('上下文估算包含系统、工具定义、工具结果并预留输出额度', () => {
    const input: AgentConversation = {
      messages: [
        { role: 'system', content: '规则' },
        { role: 'user', content: '要求' },
      ],
      tools: [],
    };
    const estimate = estimatedContextTokens(input);
    expect(() =>
      prepareConversation(input, {
        ...unlimited,
        textContextTokens: estimate + 10,
        textMaxOutputTokens: 11,
      }),
    ).toThrow('超过');
    expect(
      prepareConversation(input, {
        ...unlimited,
        textContextTokens: estimate + 11,
        textMaxOutputTokens: 11,
      }),
    ).toEqual(input);
    const tool = {
      type: 'function' as const,
      function: { name: 'read', description: '说明', parameters: { type: 'object' } },
    };
    expect(estimatedContextTokens({ ...input, tools: [tool] })).toBeGreaterThan(estimate);
    const reasoning = {
      ...input,
      messages: [
        ...input.messages,
        { role: 'assistant' as const, content: '', reasoning_content: '思考'.repeat(20) },
      ],
    };
    expect(prepareConversation(reasoning, unlimited)).toEqual(reasoning);
    expect(estimatedContextTokens(reasoning)).toBeGreaterThan(estimate);
    expect(() =>
      prepareConversation(reasoning, { ...unlimited, conversationMessageChars: 20 }),
    ).toThrow('超过');
  });
  it('超出时只移除较早的完整轮次，工具调用结果成对移除；当前要求不被截断', () => {
    const input: AgentConversation = {
      messages: [
        { role: 'system', content: '必要规则' },
        { role: 'user', content: '旧要求' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'call1', type: 'function', function: { name: 'read', arguments: '{}' } },
          ],
        },
        { role: 'tool', content: '旧结果', tool_call_id: 'call1' },
        { role: 'user', content: '最新要求' },
      ],
      tools: [],
    };
    const limits = {
      ...unlimited,
      contextOverflow: 'trim-history' as const,
      conversationMessages: 2,
    };
    expect(prepareConversation(input, limits).messages).toEqual([
      input.messages[0],
      input.messages[4],
    ]);
    expect(input.messages).toHaveLength(5);
    expect(() => prepareConversation(input, { ...limits, conversationMessageChars: 2 })).toThrow(
      '超过',
    );
    expect(() => prepareConversation(input, { ...limits, contextOverflow: 'reject' })).toThrow(
      '超过',
    );
  });
  it('完整发送已匹配的技能结果，并保留其他工具的字符和全量上下文窗口限制', () => {
    const input: AgentConversation = {
      messages: [
        { role: 'user', content: '推广' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'skills', type: 'function', function: { name: 'load_skill', arguments: '{}' } },
            { id: 'other', type: 'function', function: { name: 'read_profile', arguments: '{}' } },
          ],
        },
        { role: 'tool', tool_call_id: 'skills', content: '完整方法'.repeat(100) },
        { role: 'tool', tool_call_id: 'other', content: '资料' },
      ],
      tools: [],
    };
    const limits = { ...unlimited, textPromptChars: 100, conversationMessageChars: 20 };
    expect(prepareConversation(input, limits)).toEqual(input);
    expect(() => prepareConversation(input, { ...limits, textContextTokens: 100 })).toThrow('超过');
    const other = input.messages.at(-1)!;
    other.content = '资料'.repeat(20);
    expect(() => prepareConversation(input, limits)).toThrow('超过');
  });
  it('工具参数取消限制后接收超过旧16000字符的真实分块参数，设置小上限时拒绝', () => {
    const args = JSON.stringify({ content: '字'.repeat(17000) });
    const value = [{ index: 0, id: 'call1', function: { name: 'create', arguments: args } }];
    const collector = new ToolCallCollector(null);
    collector.add(value);
    expect(collector.finish()[0]!.arguments.content).toHaveLength(17000);
    expect(() => new ToolCallCollector(10).add(value)).toThrow('INVALID_TOOL_CALL');
    const conversation: AgentConversation = {
      messages: [
        { role: 'user', content: '要求' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'call1', type: 'function', function: { name: 'create', arguments: args } },
          ],
        },
      ],
      tools: [],
    };
    expect(() => prepareConversation(conversation, { ...unlimited, textPromptChars: 20 })).toThrow(
      '超过',
    );
  });
});
