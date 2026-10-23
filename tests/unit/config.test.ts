import { describe, expect, it } from 'vitest';
import { loadEnvironment } from '../../packages/config/src';
const base = {
  DATABASE_URL: 'postgresql://test:test@localhost/test',
  REDIS_URL: 'redis://localhost:6379',
  CHANNEL_ENCRYPTION_KEY: '1'.repeat(64),
};
describe('环境配置边界', () => {
  it('默认使用本地磁盘，生产环境不需要 COS 凭据', () => {
    expect(loadEnvironment(base).STORAGE_LOCAL_DIR).toBe('.dev-data/storage');
    expect(loadEnvironment({ ...base, NODE_ENV: 'production' }).STORAGE_LOCAL_DIR).toBe(
      '.dev-data/storage',
    );
  });
  it('COS 凭据和驱动不再从部署环境读取', () => {
    expect(
      loadEnvironment({ ...base, STORAGE_DRIVER: 'cos', COS_SECRET_KEY: 'retired-value' }),
    ).not.toHaveProperty('COS_SECRET_KEY');
  });
  it('拒绝空的本地存储目录', () => {
    expect(() => loadEnvironment({ ...base, STORAGE_LOCAL_DIR: '' })).toThrow('STORAGE_LOCAL_DIR');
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
  it('访问入口支持域名、内网 IP 和端口，归一化默认端口和尾部斜杠', () => {
    const env = loadEnvironment({
      ...base,
      WEB_ORIGIN: 'http://192.168.200.200:1000/',
      ADMIN_ORIGIN: 'https://ADMIN.Hotel.example:443/',
    });
    expect(env.WEB_ORIGIN).toBe('http://192.168.200.200:1000');
    expect(env.ADMIN_ORIGIN).toBe('https://admin.hotel.example');
  });
  it('入口配置拒绝路径、查询参数、用户信息和通配来源', () => {
    for (const origin of [
      'https://hotel.example/setup',
      'https://hotel.example?x=1',
      'https://user:pass@hotel.example',
      'https://*.hotel.example',
      '*',
    ])
      expect(() => loadEnvironment({ ...base, WEB_ORIGIN: origin })).toThrow('WEB_ORIGIN');
  });
});
