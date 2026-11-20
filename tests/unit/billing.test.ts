import { describe, expect, it } from 'vitest';
import { yuan } from '../../packages/contracts/src/billing';
import {
  periodEnd,
  isUpgrade,
  BILLING_PERIOD_MS,
} from '../../packages/contracts/src/subscription-policy';
import {
  creditDiff,
  cycleProgress,
  dailyAverageCredits,
  yuanPerHundredCredits,
} from '../../apps/web/app/dashboard/billing/format';

describe('固定 30 天与升级资格', () => {
  it.each([
    '2028-02-01T01:02:03.456Z',
    '2028-02-29T01:02:03.456Z',
    '2029-01-31T23:59:59.999Z',
    '2029-12-31T12:00:00.000Z',
  ])('跨大小月、闰年和跨年始终 720 小时 %s', (value) => {
    const start = new Date(value);
    expect(periodEnd(start).getTime() - start.getTime()).toBe(BILLING_PERIOD_MS);
    expect(start.toISOString()).toBe(value);
  });
  it('价格和积分必须同时严格增加，BigInt 比较不丢精度', () => {
    const base = { priceMinor: '9007199254740993', periodCredits: '100' };
    expect(isUpgrade(base, { priceMinor: '9007199254740994', periodCredits: '101' })).toBe(true);
    expect(isUpgrade(base, { priceMinor: '9007199254740993', periodCredits: '101' })).toBe(false);
    expect(isUpgrade(base, { priceMinor: '9007199254740994', periodCredits: '100' })).toBe(false);
  });
});

describe('整数金额与账单推导展示', () => {
  it('人民币展示无浮点转换和舍入误差', () => {
    expect(yuan('1500')).toBe('15.00');
    expect(yuan('3001')).toBe('30.01');
    expect(yuan('999999999999999')).toBe('9999999999999.99');
  });

  it('周期进度、日均消耗与百积分单价计算准确且无浮点误差', () => {
    const start = '2026-11-17T06:18:00.000Z';
    const end = periodEnd(new Date(start)).toISOString();
    const after3Days = new Date(start).getTime() + 3 * 86400000;
    expect(cycleProgress(start, end, after3Days)).toEqual({
      totalDays: 30,
      elapsedDays: 3,
      remainingDays: 27,
      elapsedPercent: 10,
    });
    expect(cycleProgress(start, end, new Date(end).getTime() + 1000)).toEqual({
      totalDays: 30,
      elapsedDays: 30,
      remainingDays: 0,
      elapsedPercent: 100,
    });

    expect(dailyAverageCredits('0.00', start, after3Days)).toBe('0.00');
    expect(dailyAverageCredits('82.83', start, after3Days)).toBe('27.61');
    expect(yuanPerHundredCredits('19900', '6500.00')).toBe('3.06');
    expect(yuanPerHundredCredits('1500', '100.00')).toBe('15.00');
    expect(yuanPerHundredCredits('1500', '0.00')).toBeNull();
    expect(creditDiff('6500.00', '2500.00')).toBe('4000.00');
  });
});
