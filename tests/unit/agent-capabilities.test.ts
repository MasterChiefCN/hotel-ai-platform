import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defaultConfig, enabledAgentTools, toolSchemas } from '../../packages/agent/src/config';
import { conversationSchema } from '../../packages/providers/src/agent-protocol';
import { searchTerms } from '../../packages/agent/src/knowledge';
import { memoryCommand } from '../../packages/agent/src/knowledge-intent';
import { boundedExcerpt } from '../../packages/agent/src/excerpts';

describe('Agent能力协议回归', () => {
  it('长原文显式分段并可无损续读，包含引号和换行也不截断JSON', () => {
    const content = '庭院"方案"\n'.repeat(150);
    let offset = 0,
      restored = '';
    while (true) {
      const part = boundedExcerpt(content, offset, 300);
      expect(JSON.stringify(part).length).toBeLessThanOrEqual(300);
      restored += part.content;
      if (part.nextOffset === null) break;
      expect(part.truncated).toBe(true);
      offset = part.nextOffset;
    }
    expect(restored).toBe(content);
    expect(() => boundedExcerpt(content, 0, 10)).toThrow();
  });
  it('逐字引文不能替代当前用户的明确记忆动作', () => {
    expect(memoryCommand('请把这套方案保存为经验。', '请把这套方案保存为经验', 'save')).toBe(true);
    expect(memoryCommand('不错，帮我保存这段。', '帮我保存这段', 'save')).toBe(true);
    expect(memoryCommand('同事说“保存这段”是什么意思？', '保存这段', 'save')).toBe(false);
    expect(memoryCommand('假设客户说保存这段', '保存这段', 'save')).toBe(false);
    expect(memoryCommand('不要保存这段', '保存这段', 'save')).toBe(false);
    expect(memoryCommand('请删除庭院方案', '请删除庭院方案', 'delete')).toBe(true);
  });
  it('文本、图片及框架工具可同时声明，额外的未注册数量不能进入协议', () => {
    const tools = enabledAgentTools({
      ...defaultConfig,
      imageModelId: '10c138b7-f99e-438f-bb8c-60822e6e4e70',
    }).map((name) => ({
      type: 'function' as const,
      function: {
        name,
        description: name,
        parameters: z.toJSONSchema(toolSchemas[name], { io: 'input' }),
      },
    }));
    const conversation = { messages: [{ role: 'user', content: '创作' }], tools };
    expect(conversationSchema.safeParse(conversation).success).toBe(true);
    expect(
      conversationSchema.safeParse({ ...conversation, tools: [...tools, tools[0]] }).success,
    ).toBe(false);
  });
  it('中文相邻词可召回自然语言描述，英文大小写和全角字符规范化', () => {
    expect(searchTerms('带落地窗的商务客房')).toContain('落地');
    expect(searchTerms('落地窗客房')).toEqual(expect.arrayContaining(['落地', '地窗', '客房']));
    expect(searchTerms('ＷＩＦＩ WiFi')).toEqual(['wifi']);
  });
});
