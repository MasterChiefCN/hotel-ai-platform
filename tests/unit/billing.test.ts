import { describe, expect, it } from 'vitest';
import { monthEnd, monthStart } from '../../packages/billing/src/calendar';
import { yuan } from '../../packages/contracts/src/billing';
describe('北京时间自然月及整数金额', () => {
  it.each([
    ['2028-02-29T15:59:59.999Z', '2028-01-31T16:00:00.000Z'],
    ['2028-02-29T16:00:00.000Z', '2028-02-29T16:00:00.000Z'],
    ['2028-12-31T16:00:00.000Z', '2028-12-31T16:00:00.000Z'],
  ])('月度用量从北京时间月初开始 %s', (input, expected) => {
    expect(monthStart(new Date(input)).toISOString()).toBe(expected);
  });
  it.each([
    ['2028-01-31T15:59:59.999Z', '2028-01-31T16:00:00.000Z'],
    ['2028-01-31T16:00:00.000Z', '2028-02-29T16:00:00.000Z'],
    ['2029-02-15T06:00:00.000Z', '2029-02-28T16:00:00.000Z'],
    ['2028-12-31T15:59:59.000Z', '2028-12-31T16:00:00.000Z'],
    ['2028-12-31T16:00:00.000Z', '2029-01-31T16:00:00.000Z'],
  ])('正确计算边界 %s', (input, expected) => {
    expect(monthEnd(new Date(input)).toISOString()).toBe(expected);
  });
  it('人民币展示无浮点转换和舍入误差', () => {
    expect(yuan('1500')).toBe('15.00');
    expect(yuan('3001')).toBe('30.01');
    expect(yuan('999999999999999')).toBe('9999999999999.99');
  });
});
