import { describe, expect, it } from 'vitest';
import { ToolCallCollector, conversationSchema } from '../../packages/providers/src/agent-protocol';
import { agentTools } from '../../packages/contracts/src/agent';
describe('Agent 工具流协议', () => {
  it('按索引收集交错的参数增量，保留中文与完整JSON', () => {
    const c = new ToolCallCollector();
    c.add([
      { index: 1, id: 'b', function: { name: 'read_profile', arguments: '{' } },
      { index: 0, id: 'a', function: { name: 'generate_image', arguments: '{"topic":"亲' } },
    ]);
    c.add([
      { index: 0, function: { arguments: '子"}' } },
      { index: 1, function: { arguments: '}' } },
    ]);
    expect(c.finish()).toEqual([
      { id: 'a', name: 'generate_image', arguments: { topic: '亲子' } },
      { id: 'b', name: 'read_profile', arguments: {} },
    ]);
  });
  it('拒绝重复调用ID、无效JSON和超限参数，不能作为可执行工具', () => {
    const c = new ToolCallCollector();
    c.add([
      { index: 0, id: 'same', function: { name: 'read_profile', arguments: '{}' } },
      { index: 1, id: 'same', function: { name: 'read_profile', arguments: '{}' } },
    ]);
    expect(() => c.finish()).toThrow();
    const bad = new ToolCallCollector();
    bad.add([{ index: 0, id: 'x', function: { name: 'read_profile', arguments: '{"' } }]);
    expect(() => bad.finish()).toThrow();
    expect(() => bad.add([{ index: 16 }])).toThrow();
  });
  it('内部会话必须有受限的消息和工具结构', () => {
    expect(conversationSchema.safeParse({ messages: [], tools: [] }).success).toBe(false);
    expect(
      conversationSchema.safeParse({
        messages: [
          { role: 'system', content: '规则' },
          { role: 'user', content: '请做文案' },
        ],
        tools: [],
      }).success,
    ).toBe(true);
  });
  it('图片建议与联网同时启用时容纳全部业务工具，仍拒绝越过工具目录上限', () => {
    const names = [...agentTools, 'propose_action'];
    const conversation = {
      messages: [{ role: 'user', content: '联网后给我一个宣传建议' }],
      tools: names.map((name) => ({
        type: 'function',
        function: { name, description: name, parameters: {} },
      })),
    };
    expect(conversationSchema.safeParse(conversation).success).toBe(true);
    expect(
      conversationSchema.safeParse({
        ...conversation,
        tools: [...conversation.tools, conversation.tools[0]],
      }).success,
    ).toBe(false);
  });
});
