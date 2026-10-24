import { describe, expect, it } from 'vitest';
import { budget, textCharge, type Input } from '../../packages/generation/src/pricing';
import { SseParser } from '../../packages/contracts/src/sse';
const rates = {
  schemaVersion: 1 as const,
  kind: 'text' as const,
  inputPerMillion: '1000000',
  cachedInputPerMillion: '500000',
  outputPerMillion: '2000000',
};
describe('生成计价与 SSE 边界', () => {
  it('缓存输入从总输入中扣除，整笔积分只向上取整一次', () => {
    expect(textCharge(rates, { input: 10n, cached: 2n, output: 4n })).toBe(17n);
    expect(
      textCharge(
        { ...rates, inputPerMillion: '1', outputPerMillion: '1' },
        { input: 1n, cached: 0n, output: 1n },
      ),
    ).toBe(1n);
    expect(() => textCharge(rates, { input: 1n, cached: 2n, output: 0n })).toThrow('用量无效');
    expect(
      textCharge(
        { ...rates, inputPerMillion: '999999999999999999999999' },
        { input: 999999999n, cached: 0n, output: 0n },
      ),
    ).toBe(999999998999999999999999001n);
  });
  it('按图片规格查价、拒绝未配置组合，零费率仍需最小冻结', () => {
    const input = {
      prompt: '酒店',
      maxOutputTokens: 10,
      size: '1024x1024',
      quality: 'low',
    } as Input;
    expect(
      budget(
        { ...rates, inputPerMillion: '0', cachedInputPerMillion: '0', outputPerMillion: '0' },
        input,
      ),
    ).toBe(1n);
    const images = {
      schemaVersion: 1 as const,
      kind: 'image-generation' as const,
      images: [{ size: '1024x1024', quality: 'low', credits: '5' }],
    };
    expect(budget(images, input)).toBe(5n);
    expect(() => budget(images, { ...input, quality: 'high' })).toThrow('尚未配置价格');
  });
  it('SSE 跨块、CRLF、多行及注释不会丢事件', () => {
    const events: string[] = [];
    const parser = new SseParser((data) => events.push(data));
    for (const part of [
      ': heartbeat\r\n\r\ndata: 酒',
      '店\r\ndata: 方案\r',
      '\n\r\ndata: [DONE]\n\n',
    ])
      parser.push(part);
    expect(events).toEqual(['酒店\n方案', '[DONE]']);
  });
});
