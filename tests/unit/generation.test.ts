import { describe, expect, it } from 'vitest';
import {
  imageCharge,
  generationInput,
  textCharge,
  type Input,
} from '../../packages/generation/src/pricing';
import { currentCreditRatesSchema } from '../../packages/contracts/src/prices';
import { randomUUID } from 'node:crypto';
import { SseParser } from '../../packages/contracts/src/sse';
const rates = {
  schemaVersion: 1 as const,
  kind: 'text' as const,
  inputPerMillion: '1000000',
  cachedInputPerMillion: '500000',
  outputPerMillion: '2000000',
};
describe('生成计价与 SSE 边界', () => {
  it('按图片张数乘两位小数单价，不随比例、质量或参考图数量变化', () => {
    const rates = currentCreditRatesSchema.parse({
      schemaVersion: 2,
      kind: 'image-generation',
      creditsPerImage: '9007199254740993',
    });
    if (rates.kind !== 'image-generation') throw new Error('image rates');
    const input = generationInput.parse({
      modelId: randomUUID(),
      prompt: '酒店',
      size: '2048x878',
      referenceIds: Array.from({ length: 9 }, () => randomUUID()),
    });
    expect(imageCharge(rates, input)).toBe(900719925474099300n);
    expect(imageCharge(rates, input, 3)).toBe(2702159776422297900n);
    expect(imageCharge(rates, { ...input, size: '1024x1024', referenceIds: [] })).toBe(
      900719925474099300n,
    );
    expect(() => imageCharge(rates, input, 0)).toThrow('图片张数无效');
    expect(imageCharge({ ...rates, creditsPerImage: '0' }, input)).toBe(0n);
    for (const creditsPerImage of ['1.555', '-1', 5])
      expect(currentCreditRatesSchema.safeParse({ ...rates, creditsPerImage }).success).toBe(false);
  });
  it('接受三十张有序参考图及截图的 1K 尺寸，拒绝三十一张、重复和更高分辨率', () => {
    const input = {
      modelId: randomUUID(),
      prompt: '看图',
      referenceIds: Array.from({ length: 30 }, () => randomUUID()),
    };
    expect(generationInput.parse(input).referenceIds).toEqual(input.referenceIds);
    for (const referenceIds of [
      [...input.referenceIds, randomUUID()],
      [input.referenceIds[0], input.referenceIds[0]],
    ])
      expect(generationInput.safeParse({ ...input, referenceIds }).success).toBe(false);
    for (const size of ['2048x2048', '4096x4096', '1824x1025'])
      expect(generationInput.safeParse({ ...input, size }).success).toBe(false);
    expect(
      currentCreditRatesSchema.safeParse({
        schemaVersion: 1,
        kind: 'image-generation',
        images: [{ size: '1024x1024', quality: 'low', credits: '5' }],
      }).success,
    ).toBe(false);
  });
  it('缓存输入从总输入中扣除，整笔积分只向上取整一次', () => {
    expect(textCharge(rates, { input: 10n, cached: 2n, output: 4n })).toBe(1700n);
    expect(
      textCharge(
        { ...rates, inputPerMillion: '1', outputPerMillion: '1' },
        { input: 1n, cached: 0n, output: 1n },
      ),
    ).toBe(1n);
    expect(() => textCharge(rates, { input: 1n, cached: 2n, output: 0n })).toThrow('用量无效');
    expect(
      textCharge(
        { ...rates, inputPerMillion: '92233720368547758.07' },
        { input: 999999999n, cached: 0n, output: 0n },
      ),
    ).toBe(9223372027631403770146n);
  });
  it('旧任务继续按原图片规格查价，零费率实际消费为零', () => {
    const input = {
      prompt: '酒店',
      maxOutputTokens: 10,
      size: '1024x1024',
      quality: 'low',
    } as Input;
    expect(
      textCharge(
        { ...rates, inputPerMillion: '0', cachedInputPerMillion: '0', outputPerMillion: '0' },
        { input: 10n, cached: 0n, output: 10n },
      ),
    ).toBe(0n);
    const images = {
      schemaVersion: 1 as const,
      kind: 'image-generation' as const,
      images: [{ size: '1024x1024', quality: 'low', credits: '5' }],
    };
    expect(imageCharge(images, input)).toBe(500n);
    expect(() => imageCharge(images, { ...input, quality: 'high' })).toThrow('尚未配置价格');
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
