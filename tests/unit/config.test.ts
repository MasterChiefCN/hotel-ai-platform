import { describe, expect, it } from 'vitest';
import { loadEnvironment } from '../../packages/config/src';
const base = {
  DATABASE_URL: 'postgresql://test:test@localhost/test',
  REDIS_URL: 'redis://localhost:6379',
  CHANNEL_ENCRYPTION_KEY: '1'.repeat(64),
};
describe('环境配置边界', () => {
  it('默认支持无 COS 凭据的本地开发', () => {
    expect(loadEnvironment(base).STORAGE_DRIVER).toBe('memory');
  });
  it('COS 模式缺失凭据时立即失败', () => {
    expect(() => loadEnvironment({ ...base, STORAGE_DRIVER: 'cos' })).toThrow('COS_SECRET_KEY');
  });
  it('生产环境禁止内存存储', () => {
    expect(() => loadEnvironment({ ...base, NODE_ENV: 'production' })).toThrow('STORAGE_DRIVER');
  });
  it('错误信息不包含秘密值', () => {
    const secret = 'do-not-print-this-secret';
    try {
      loadEnvironment({ ...base, CHANNEL_ENCRYPTION_KEY: secret });
      throw new Error('expected failure');
    } catch (error) {
      expect(String(error)).toContain('CHANNEL_ENCRYPTION_KEY');
      expect(String(error)).not.toContain(secret);
    }
  });
  it('拒绝无法连接的错误协议', () => {
    expect(() => loadEnvironment({ ...base, DATABASE_URL: 'https://example.com' })).toThrow(
      'DATABASE_URL',
    );
  });
});
