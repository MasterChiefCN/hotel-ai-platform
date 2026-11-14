import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('文本流的思考状态与只读恢复', () => {
  it('把正文交给预览，思考内容与进度各自独立通知，终态不额外查询', async () => {
    const fetcher = vi.fn(async (path: string) =>
      path.endsWith('/csrf')
        ? Response.json({ csrfToken: 'fixture' })
        : new Response(
            [
              ': heartbeat\n\n',
              'data: {"type":"progress","phase":"thinking"}\n\n',
              'data: {"type":"reasoning","text":"先分析卖点"}\n\n',
              'data: {"type":"delta","text":"酒店方案"}\n\n',
              'data: {"type":"state","request":{"id":"original","status":"SUCCEEDED"}}\n\n',
            ].join(''),
          ),
    );
    vi.stubGlobal('fetch', fetcher);
    const { streamGeneration } = await import('../../packages/client/src/generation');
    const delta = vi.fn(),
      progress = vi.fn(),
      reasoning = vi.fn();
    expect(await streamGeneration('original', delta, progress, reasoning)).toMatchObject({
      status: 'SUCCEEDED',
    });
    expect(progress).toHaveBeenCalledExactlyOnceWith('thinking');
    expect(reasoning).toHaveBeenCalledExactlyOnceWith('先分析卖点');
    expect(delta).toHaveBeenCalledExactlyOnceWith('酒店方案');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  for (const mode of ['disconnect', 'no-state', 'proxy-error', 'server-error']) {
    it(`${mode}后只查询原请求，RUNNING不被当成失败或重新提交`, async () => {
      const calls: { path: string; method: string }[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (path: string, input?: RequestInit) => {
          calls.push({ path, method: input?.method ?? 'GET' });
          if (path.endsWith('/csrf')) return Response.json({ csrfToken: 'fixture' });
          if (!path.endsWith('/stream'))
            return Response.json({ id: 'original', status: 'RUNNING' });
          if (mode === 'disconnect') throw new TypeError('connection lost');
          if (mode === 'proxy-error') return Response.json({}, { status: 502 });
          return new Response(
            mode === 'server-error'
              ? 'data: {"type":"error","message":"query original"}\n\n'
              : ': heartbeat\n\n',
          );
        }),
      );
      const { streamGeneration } = await import('../../packages/client/src/generation');
      expect(await streamGeneration('original', vi.fn())).toMatchObject({
        id: 'original',
        status: 'RUNNING',
      });
      expect(calls).toEqual([
        { path: '/api/v1/auth/csrf', method: 'GET' },
        { path: '/api/v1/generations/original/stream', method: 'POST' },
        { path: '/api/v1/generations/original', method: 'GET' },
      ]);
    });
  }

  it('权限拒绝直接返回，不自动重新执行或查询', async () => {
    const fetcher = vi.fn(async (path: string) =>
      path.endsWith('/csrf')
        ? Response.json({ csrfToken: 'fixture' })
        : Response.json({}, { status: 403 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const { streamGeneration } = await import('../../packages/client/src/generation');
    await expect(streamGeneration('original', vi.fn())).rejects.toMatchObject({ status: 403 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
