import { describe, expect, it } from 'vitest';
import { safeReturnTo } from '../../apps/web/app/guest-intent';
import {
  defaultAgentGuestCustomSample,
  defaultAgentGuestShowcaseConfig,
  parseAgentGuestShowcase,
  saveAgentGuestShowcaseSchema,
} from '../../packages/agent/src/guest-showcase';

describe('游客模式工具与校验逻辑', () => {
  it('safeReturnTo 仅放行站内控制台路径并阻断开放重定向', () => {
    expect(safeReturnTo('/dashboard')).toBe('/dashboard/agent');
    expect(safeReturnTo('/dashboard/agent')).toBe('/dashboard/agent');
    expect(safeReturnTo('  /dashboard/ota?tab=listing  ')).toBe('/dashboard/ota?tab=listing');
    expect(safeReturnTo('/dashboard?filter=1')).toBe('/dashboard/agent?filter=1');
    expect(safeReturnTo('/dashboard/')).toBe('/dashboard/agent');
    const supplier = '/suppliers/123e4567-e89b-42d3-a456-426614174000';
    expect(safeReturnTo('/suppliers')).toBe('/dashboard/suppliers');
    expect(safeReturnTo(supplier)).toBe('/dashboard' + supplier);
    expect(safeReturnTo('/dashboard' + supplier)).toBe('/dashboard' + supplier);
    expect(safeReturnTo(supplier + '//external.example')).toBe('/dashboard/agent');

    for (const unsafe of [
      undefined,
      null,
      '',
      '/',
      '/login',
      '/register',
      '/admin',
      '//evil.example.com/dashboard',
      'https://evil.example.com/dashboard',
      '/dashboard\\evil',
      '/dashboard-other',
    ]) {
      expect(safeReturnTo(unsafe)).toBe('/dashboard/agent');
    }
  });

  it('parseAgentGuestShowcase 对脏数据安全回退默认值', () => {
    expect(parseAgentGuestShowcase(null)).toEqual(defaultAgentGuestShowcaseConfig);
    expect(parseAgentGuestShowcase({ enabled: true, mode: 'unknown' })).toEqual(
      defaultAgentGuestShowcaseConfig,
    );
    const valid = parseAgentGuestShowcase({
      enabled: true,
      mode: 'custom',
      taskId: null,
      customSample: defaultAgentGuestCustomSample,
    });
    expect(valid.enabled).toBe(true);
    expect(valid.mode).toBe('custom');
    expect(valid.customSample?.title).toBe(defaultAgentGuestCustomSample.title);
  });

  it('saveAgentGuestShowcaseSchema 严格校验开启模式下的必填字段并拒绝多余字段', () => {
    expect(
      saveAgentGuestShowcaseSchema.safeParse({
        revision: 0,
        config: {
          enabled: true,
          mode: 'custom',
          taskId: null,
          customSample: null,
        },
      }).success,
    ).toBe(false);

    expect(
      saveAgentGuestShowcaseSchema.safeParse({
        revision: 0,
        config: {
          enabled: true,
          mode: 'task',
          taskId: null,
          customSample: null,
        },
      }).success,
    ).toBe(false);

    expect(
      saveAgentGuestShowcaseSchema.safeParse({
        revision: 0,
        extra: true,
        config: defaultAgentGuestShowcaseConfig,
      }).success,
    ).toBe(false);

    expect(
      saveAgentGuestShowcaseSchema.safeParse({
        revision: 2,
        config: {
          enabled: true,
          mode: 'custom',
          taskId: null,
          customSample: defaultAgentGuestCustomSample,
        },
      }).success,
    ).toBe(true);
  });
});
