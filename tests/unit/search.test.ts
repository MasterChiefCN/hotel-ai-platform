import { describe, it, expect } from 'vitest';
import {
  parseSearchResponse,
  parseExtractResponse,
  publicSourceUrl,
} from '../../packages/agent/src/search-transport';
import { searchConfigSchema } from '../../packages/agent/src/search-config';
describe('联网检索协议与来源', () => {
  it('只接受公开HTTPS来源，过滤凭据、私网、脚本与非标准端口', () => {
    for (const url of [
      'javascript:alert(1)',
      'http://example.com/',
      'https://127.0.0.1/',
      'https://169.254.169.254/',
      'https://u:p@example.com/',
      'https://host.local/',
      'https://host.internal/',
      'https://example.com:8080/',
      'https://[::1]/',
    ])
      expect(publicSourceUrl(url)).toBeNull();
    expect(publicSourceUrl('https://example.com/news?q=1#title')).toBe(
      'https://example.com/news?q=1',
    );
  });
  it('提取有摘要的有效结果、去重、限长并保留真实日期', () => {
    const item = {
      title: '公开资料',
      url: 'https://example.com/a',
      content: '文'.repeat(1500),
      published_date: '2026-11-01',
    };
    const list = parseSearchResponse({
      results: [
        item,
        item,
        { ...item, url: 'http://example.com/b' },
        { ...item, url: 'https://example.com/c', published_date: 'not-a-date' },
      ],
    });
    expect(list).toHaveLength(2);
    expect(list[0]!.content).toHaveLength(900);
    expect(list[0]!.publishedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(list[1]!.publishedAt).toBeNull();
    expect(() => parseSearchResponse({ error: 'bad key' })).toThrow('INVALID_RESPONSE');
  });
  it('正文必须对应已选来源，失败和错误页面不冒充正文', () => {
    expect(
      parseExtractResponse(
        { results: [{ url: 'https://example.com/a', raw_content: '正文' }] },
        'https://example.com/a',
      ),
    ).toBe('正文');
    expect(() =>
      parseExtractResponse(
        { results: [{ url: 'https://example.com/other', raw_content: '错误' }] },
        'https://example.com/a',
      ),
    ).toThrow();
  });
  it('单价支持零和两位小数，调用和阅读数量有上限', () => {
    const q = { enabled: true, creditsPerSearch: '1', maxSearches: 3, maxPages: 3 };
    for (const price of ['-1', '1.555', '', '1e2', '1000000000'])
      expect(searchConfigSchema.safeParse({ ...q, creditsPerSearch: price }).success).toBe(false);
    expect(searchConfigSchema.safeParse({ ...q, maxSearches: 11 }).success).toBe(false);
    expect(searchConfigSchema.safeParse({ ...q, maxPages: 6 }).success).toBe(false);
  });
});
