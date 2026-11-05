import { afterEach, describe, expect, it, vi } from 'vitest';
import * as upstream from '../../packages/providers/src/transport';
import { DeepSeekSearchTransport } from '../../packages/agent/src/search-transport';

describe('DeepSeek搜索传输', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['search', 'fetch'] as const)(
    '只向固定的%s接口发送密钥，沿用受限传输且不自动重试',
    async (endpoint) => {
      const send = vi
        .spyOn(upstream, 'publicJsonRequest')
        .mockRejectedValue(new upstream.UpstreamError('HTTP_429'));
      const body =
        endpoint === 'search'
          ? { query: '杭州酒店', count: 5, need_content: false }
          : { url: 'https://example.com/a' };
      await expect(
        new DeepSeekSearchTransport().call(endpoint, 'test-secret', body),
      ).rejects.toThrow('HTTP_429');
      expect(send).toHaveBeenCalledExactlyOnceWith(
        new URL('https://api.deepseek.com/v1/tools/' + endpoint),
        'test-secret',
        body,
        20000,
      );
    },
  );
});
