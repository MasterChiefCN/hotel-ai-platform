import { describe, expect, it } from 'vitest';
import { mailTemplateOptions } from '../../packages/contracts/src/mail';
import {
  previewMail,
  renderPlatformMail,
  type PlatformMail,
} from '../../packages/mail/src/templates';
import { mailLogoBase64 } from '../../packages/mail/src/brand';

describe('智宿AI 品牌邮件', () => {
  it.each(mailTemplateOptions)('$label 的 HTML 与纯文本包含同样的用途和核心信息', ({ value }) => {
    const content = previewMail(value, 'https://hotel.example.test:8443');
    expect(content.subject).toMatch(/^智宿AI · /);
    expect(content.html).toContain('<html lang="zh-CN">');
    expect(content.html).toContain('https://hotel.example.test:8443/');
    expect(content.text).toContain('https://hotel.example.test:8443/');
    expect(content.html).not.toMatch(/<script|<form|<link|<iframe|https?:[^"\s]+\.(png|css|woff)/i);
    expect(content.html).toContain('此邮件由系统自动发送，请勿直接回复。');
    expect(content.text).toContain('此邮件由系统自动发送，请勿直接回复。');
    if (value.endsWith('_CODE')) {
      expect(content.html).toContain('>123456</td>');
      expect(content.text).toContain('验证码：123456');
      expect(content.text).toContain('10 分钟内有效');
      expect(content.html).toContain('最多尝试 5 次');
      expect(content.html).not.toContain('href="https://hotel.example.test:8443/login"');
    } else if (value !== 'SMTP_TEST') {
      expect(content.text).toContain('2026年10月26日 10:30（北京时间）');
      expect(content.html).toContain('href="https://hotel.example.test:8443/login"');
      expect(content.text).not.toContain('123456');
    }
  });
  it('实际发送使用 CID 内嵌品牌标志，预览使用同一个 PNG，不依赖外部图片', () => {
    const mail = renderPlatformMail(
      { template: 'BIND_CODE', code: '908172' },
      'https://example.test',
    );
    expect(mail.html).toContain('src="cid:zhisu-brand"');
    expect(mail.html).not.toContain('data:image');
    expect(mail.html).toContain('>908172</td>');
    expect(mail.text).not.toContain('123456');
    const preview = previewMail('BIND_CODE', 'https://example.test');
    expect(preview.html).toContain(`src="data:image/png;base64,${mailLogoBase64}"`);
    expect(Buffer.from(mailLogoBase64, 'base64').subarray(0, 8).toString('hex')).toBe(
      '89504e470d0a1a0a',
    );
  });
  it('拒绝不完整验证码、HTML 注入和未知模板字段，不接受自定义跳转目标', () => {
    for (const input of [
      { template: 'BIND_CODE', code: '<img/>' },
      { template: 'BIND_CODE', code: '12345' },
      { template: 'BIND_CODE', code: '123456', url: 'https://evil.test' },
      { template: 'PASSWORD_RESET', occurredAt: 'invalid' },
      { template: 'LOGIN_CODE', code: '123456' },
    ])
      expect(() => renderPlatformMail(input as PlatformMail, 'https://example.test')).toThrow();
    for (const origin of [
      'javascript:alert(1)',
      'https://u:p@example.test',
      'https://example.test/path',
      'https://example.test/?redirect=evil',
      'https://example.test/#x',
    ])
      expect(() => renderPlatformMail({ template: 'SMTP_TEST' }, origin)).toThrow();
  });
});
