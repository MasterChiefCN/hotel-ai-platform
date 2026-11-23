import { describe, expect, it } from 'vitest';
import {
  creditsString,
  displayCredits,
  MAX_CREDIT_UNITS,
  parseCreditTotal,
  parseCredits,
} from '../../packages/contracts/src/credits';
import {
  creditAmountSchema,
  positiveCreditsSchema,
} from '../../packages/contracts/src/credit-schemas';
import { isUpgrade } from '../../packages/contracts/src/subscription-policy';
import {
  generationInput,
  imageCharge,
  isFree,
  textCharge,
} from '../../packages/generation/src/pricing';
import { searchConfigSchema, defaultSearchConfig } from '../../packages/agent/src/search-config';
import { randomUUID } from 'node:crypto';

describe('百分之一积分、免费及舍入规则', () => {
  it('零值、小数、负流水和超出 Number 安全范围的数值精确往返', () => {
    for (const [value, units, normalized] of [
      ['0', 0n, '0.00'],
      ['0.01', 1n, '0.01'],
      ['1.5', 150n, '1.50'],
      ['100', 10000n, '100.00'],
      ['-0.01', -1n, '-0.01'],
      ['92233720368547758.07', MAX_CREDIT_UNITS, '92233720368547758.07'],
    ] as const) {
      expect(parseCredits(value)).toBe(units);
      expect(creditsString(units)).toBe(normalized);
    }
    expect(parseCredits('0.1') + parseCredits('0.2')).toBe(parseCredits('0.30'));
    expect(displayCredits('12345678901234.56')).toBe('12,345,678,901,234.56');
    expect(displayCredits('-0.01')).toBe('-0.01');
    const combined = creditsString(MAX_CREDIT_UNITS + MAX_CREDIT_UNITS);
    expect(parseCreditTotal(combined)).toBe(18446744073709551614n);
    expect(displayCredits(combined)).toBe('184,467,440,737,095,516.14');
  });
  it('非负配置规范化；拒绝负数、第三位小数、指数、空值和溢出，不截断', () => {
    expect(creditAmountSchema.parse(' 1.5 ')).toBe('1.50');
    expect(creditAmountSchema.parse('0')).toBe('0.00');
    for (const value of [
      '',
      '-0.01',
      '0.001',
      '1.000',
      '1e2',
      'NaN',
      '01',
      '.5',
      '1.',
      '92233720368547758.08',
      '999999999999999999999999',
      0,
      null,
    ])
      expect(creditAmountSchema.safeParse(value).success, String(value)).toBe(false);
    expect(positiveCreditsSchema.safeParse('0.00').success).toBe(false);
    expect(positiveCreditsSchema.parse('0.01')).toBe('0.01');
    expect(() => parseCredits('92233720368547758.08')).toThrow('支持范围');
  });
  it('缓存是输入子集，三个费用相加后只向上取到 0.01 一次', () => {
    const rates = {
      schemaVersion: 1 as const,
      kind: 'text' as const,
      inputPerMillion: '0.50',
      cachedInputPerMillion: '0.25',
      outputPerMillion: '1.00',
    };
    // 0.004 + 0.001 + 0.004 = 0.009 -> 0.01, not three separately rounded fees.
    expect(textCharge(rates, { input: 12000n, cached: 4000n, output: 4000n })).toBe(1n);
    expect(textCharge(rates, { input: 0n, cached: 0n, output: 1230000n })).toBe(123n);
    expect(textCharge(rates, { input: 0n, cached: 0n, output: 1234100n })).toBe(124n);
    expect(textCharge(rates, { input: 1n, cached: 0n, output: 0n })).toBe(1n);
  });
  it('免费文本必须所有费率为零，图片与搜索按实际单价判断', () => {
    const input = generationInput.parse({ modelId: randomUUID(), prompt: '酒店' });
    const free = {
      schemaVersion: 1 as const,
      kind: 'text' as const,
      inputPerMillion: '0',
      cachedInputPerMillion: '0.00',
      outputPerMillion: '0',
    };
    expect(isFree(free, input)).toBe(true);
    expect(textCharge(free, { input: 999n, cached: 1n, output: 999n })).toBe(0n);
    for (const key of ['inputPerMillion', 'cachedInputPerMillion', 'outputPerMillion'])
      expect(isFree({ ...free, [key]: '0.01' }, input)).toBe(false);
    const image = {
      schemaVersion: 2 as const,
      kind: 'image-generation' as const,
      creditsPerImage: '0',
    };
    expect(isFree(image, input)).toBe(true);
    expect(imageCharge({ ...image, creditsPerImage: '1.25' }, input, 3)).toBe(375n);
    expect(
      searchConfigSchema.parse({ ...defaultSearchConfig, creditsPerSearch: '0' }).creditsPerSearch,
    ).toBe('0.00');
    expect(
      searchConfigSchema.parse({ ...defaultSearchConfig, creditsPerSearch: '0.01' })
        .creditsPerSearch,
    ).toBe('0.01');
    expect(
      searchConfigSchema.safeParse({ ...defaultSearchConfig, creditsPerSearch: '999999999.999' })
        .success,
    ).toBe(false);
  });
  it('升级以小数额度精确比较，两端字符串和内部单位结果一致', () => {
    expect(
      isUpgrade(
        { priceMinor: '100', periodCredits: '1.50' },
        { priceMinor: '101', periodCredits: '1.51' },
      ),
    ).toBe(true);
    expect(
      isUpgrade(
        { priceMinor: 100n, periodCredits: 150n },
        { priceMinor: 101n, periodCredits: 151n },
      ),
    ).toBe(true);
    expect(
      isUpgrade(
        { priceMinor: '100', periodCredits: '1.50' },
        { priceMinor: '101', periodCredits: '1.5' },
      ),
    ).toBe(false);
  });
});
