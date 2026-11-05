import { describe, it, expect } from 'vitest';
import {
  parseSearchResponse,
  parseFetchResponse,
  publicSourceUrl,
} from '../../packages/agent/src/search-transport';
import { searchConfigSchema } from '../../packages/agent/src/search-config';
import { buildSearchQuery, webSearchSchema } from '../../packages/agent/src/search-query';
import { z } from 'zod';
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
      summary: '文'.repeat(1500),
      snippet: '短摘要',
      content: '',
      date: '2026-11-01T00:00:00+00:00',
    };
    const list = parseSearchResponse({
      results: [
        item,
        item,
        { ...item, url: 'http://example.com/b' },
        { ...item, url: 'https://example.com/c', date: 'not-a-date' },
      ],
    });
    expect(list).toHaveLength(2);
    expect(list[0]!.content).toHaveLength(900);
    expect(list[0]!.publishedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(list[1]!.publishedAt).toBeNull();
    expect(() => parseSearchResponse({ error: 'bad key' })).toThrow('INVALID_RESPONSE');
  });
  it('摘要为空时回退短摘要，未知日期不猜测，无可用摘要不算成功', () => {
    const item = {
      title: '资料',
      url: 'https://example.com/a',
      summary: ' ',
      snippet: '短摘要',
      content: '',
      date: null,
    };
    expect(parseSearchResponse({ results: [item] })[0]).toMatchObject({
      content: '短摘要',
      publishedAt: null,
    });
    expect(parseSearchResponse({ results: [{ ...item, snippet: '' }] })).toEqual([]);
  });
  it('抓取读取Markdown正文并限长，空正文和错误格式不冒充成功', () => {
    expect(parseFetchResponse({ title: '', content: '# 标题\n\n正文' })).toBe('# 标题\n\n正文');
    expect(parseFetchResponse({ title: '长文', content: '文'.repeat(7000) })).toHaveLength(6000);
    expect(() => parseFetchResponse({ title: '', content: ' \n ' })).toThrow('PAGE_UNAVAILABLE');
    expect(() => parseFetchResponse({ error: { message: 'failed' } })).toThrow('INVALID_RESPONSE');
    expect(() => parseFetchResponse({ title: '空页' })).toThrow('INVALID_RESPONSE');
  });
  it('Unicode搜索词和时间条件共享128字符限制，并可导出Agent工具定义', () => {
    expect(webSearchSchema.parse({ query: '😀'.repeat(128) }).query).toBe('😀'.repeat(128));
    expect(webSearchSchema.safeParse({ query: '字'.repeat(129) }).success).toBe(false);
    expect(webSearchSchema.safeParse({ query: '   ' }).success).toBe(false);
    expect(webSearchSchema.safeParse({ query: '字'.repeat(112), timeRange: 'week' }).success).toBe(
      false,
    );
    expect(webSearchSchema.safeParse({ query: '😀'.repeat(111), timeRange: 'week' }).success).toBe(
      true,
    );
    expect(z.toJSONSchema(webSearchSchema, { io: 'input' }).type).toBe('object');
  });
  it('按批次的北京时间日期构造时间条件，不截断关键词或搜索语法', () => {
    const at = new Date('2026-11-05T16:30:00Z');
    const args = { query: '酒店 site:gov.cn', timeRange: 'week' as const };
    expect(buildSearchQuery(args, at)).toBe('酒店 site:gov.cn after:2026-10-30');
    expect(buildSearchQuery({ query: ' 酒店 ' }, at)).toBe('酒店');
    expect(buildSearchQuery({ query: '酒店', timeRange: 'month' }, at)).toBe(
      '酒店 after:2026-10-07',
    );
    expect(
      buildSearchQuery({ query: '酒店', timeRange: 'year' }, new Date('2024-03-01T00:00:00Z')),
    ).toBe('酒店 after:2023-03-02');
    expect(() => buildSearchQuery({ query: '字'.repeat(128), timeRange: 'day' }, at)).toThrow(
      '请缩短关键词',
    );
  });
  it('单价支持零和两位小数，调用和阅读数量有上限', () => {
    const q = { enabled: true, creditsPerSearch: '1', maxSearches: 3, maxPages: 3 };
    for (const price of ['-1', '1.555', '', '1e2', '1000000000'])
      expect(searchConfigSchema.safeParse({ ...q, creditsPerSearch: price }).success).toBe(false);
    expect(searchConfigSchema.safeParse({ ...q, maxSearches: 11 }).success).toBe(false);
    expect(searchConfigSchema.safeParse({ ...q, maxPages: 6 }).success).toBe(false);
  });
});
