import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  tokenHash,
  verifyPassword,
} from '../../packages/security/src';
describe('密码与凭据保护', () => {
  it('密码使用独立盐的 Argon2id 哈希，不能由错误密码验证通过', async () => {
    const one = await hashPassword('a-long-unique-password');
    const two = await hashPassword('a-long-unique-password');
    expect(one).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(one).not.toBe(two);
    expect(await verifyPassword(one, 'a-long-unique-password')).toBe(true);
    expect(await verifyPassword(one, 'wrong-password')).toBe(false);
  });
  it('会话凭证保存确定性的单向摘要', () => {
    expect(tokenHash('secret')).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash('secret')).not.toContain('secret');
  });
  it('SMTP 密码使用认证加密、独立 IV，拒绝篡改或挪用用途', () => {
    const key = '1'.repeat(64);
    const a = encryptSecret('smtp-secret', key, 'smtp-password');
    expect(a).not.toContain('smtp-secret');
    expect(a).not.toBe(encryptSecret('smtp-secret', key, 'smtp-password'));
    expect(decryptSecret(a, key, 'smtp-password')).toBe('smtp-secret');
    expect(() => decryptSecret(a, key, 'channel-key')).toThrow();
    expect(() => decryptSecret(a, '2'.repeat(64), 'smtp-password')).toThrow();
  });
});
