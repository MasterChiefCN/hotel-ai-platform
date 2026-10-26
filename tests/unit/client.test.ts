import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('浏览器并发写请求的 CSRF 凭证', () => {
  it('同时创建支付和提交其他写请求只获取一次凭证，两个请求都匹配当前 Cookie', async () => {
    const { api } = await import('../../packages/client/src');
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    let cookie = '';
    let issued = 0;
    const writes: string[] = [];
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/v1/auth/csrf') {
        const token = `token-${++issued}`;
        await ready;
        cookie = token;
        return Response.json({ csrfToken: token });
      }
      const token = new Headers(options?.headers).get('x-csrf-token')!;
      writes.push(path);
      return token === cookie
        ? Response.json({ ok: true })
        : Response.json({ message: 'CSRF mismatch' }, { status: 403 });
    });
    vi.stubGlobal('fetch', fetcher);
    const requests = [api('/billing/orders/example/wechat', 'POST'), api('/example', 'PATCH')];
    const outcomes = Promise.allSettled(requests);
    release();
    expect(await outcomes).toEqual([
      { status: 'fulfilled', value: { ok: true } },
      { status: 'fulfilled', value: { ok: true } },
    ]);
    expect(issued).toBe(1);
    expect(writes).toHaveLength(2);
  });

  it('JSON、文本流和参考图上传共享同一轮正在获取的凭证', async () => {
    const { api } = await import('../../packages/client/src');
    const { streamGeneration } = await import('../../packages/client/src/generation');
    const { uploadReference } = await import('../../packages/client/src/references');
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tokens: string[] = [];
    let issued = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, options?: RequestInit) => {
        if (path === '/api/v1/auth/csrf') {
          issued++;
          await ready;
          return Response.json({ csrfToken: 'shared-fixture' });
        }
        tokens.push(new Headers(options?.headers).get('x-csrf-token')!);
        return path.endsWith('/stream')
          ? new Response('data: {"type":"state","request":{"id":"generation-fixture"}}\n\n')
          : Response.json({ ok: true });
      }),
    );
    class TestUpload {
      upload = {};
      timeout = 0;
      status = 201;
      responseText = JSON.stringify({ id: 'reference-fixture' });
      onload?: () => void;
      open() {}
      setRequestHeader(name: string, value: string) {
        expect(name).toBe('x-csrf-token');
        tokens.push(value);
      }
      send() {
        this.onload?.();
      }
    }
    vi.stubGlobal('XMLHttpRequest', TestUpload);
    const json = api('/billing/orders/example/wechat', 'POST');
    const stream = streamGeneration('generation-fixture', vi.fn());
    const upload = uploadReference(
      new File(['fixture'], 'reference.png', { type: 'image/png' }),
      vi.fn(),
    );
    release();
    const results = await Promise.all([json, stream, upload]);
    expect(results).toMatchObject([
      { ok: true },
      { id: 'generation-fixture' },
      { id: 'reference-fixture' },
    ]);
    expect(issued).toBe(1);
    expect(tokens).toEqual(['shared-fixture', 'shared-fixture', 'shared-fixture']);
  });

  it('获取凭证失败时所有等待者失败且不提交写请求，下次操作可以重新获取', async () => {
    const { api } = await import('../../packages/client/src');
    let issued = 0;
    const writes: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        if (path === '/api/v1/auth/csrf') {
          issued++;
          return issued === 1
            ? Response.json({}, { status: 503 })
            : Response.json({ csrfToken: 'recovered-fixture' });
        }
        writes.push(path);
        return Response.json({ ok: true });
      }),
    );
    const results = await Promise.allSettled([api('/one', 'POST'), api('/two', 'POST')]);
    expect(results).toMatchObject([
      { status: 'rejected', reason: { status: 503 } },
      { status: 'rejected', reason: { status: 503 } },
    ]);
    expect(writes).toHaveLength(0);
    expect(await api('/three', 'POST')).toEqual({ ok: true });
    expect(issued).toBe(2);
    expect(writes).toEqual(['/api/v1/three']);
  });

  it('不跨已完成的请求缓存凭证，登录后重新获取当前会话凭证', async () => {
    const { api } = await import('../../packages/client/src');
    const tokens: string[] = [];
    let loggedIn = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, options?: RequestInit) => {
        if (path === '/api/v1/auth/csrf')
          return Response.json({ csrfToken: loggedIn ? 'session-fixture' : 'anonymous-fixture' });
        tokens.push(new Headers(options?.headers).get('x-csrf-token')!);
        loggedIn = true;
        return Response.json({ ok: true });
      }),
    );
    await api('/auth/login', 'POST');
    await api('/billing/orders/example/wechat', 'POST');
    expect(tokens).toEqual(['anonymous-fixture', 'session-fixture']);
  });

  it('写请求被拒绝不会自动重新提交支付或其他业务操作', async () => {
    const { api } = await import('../../packages/client/src');
    const fetcher = vi.fn(async (path: string) =>
      path === '/api/v1/auth/csrf'
        ? Response.json({ csrfToken: 'fixture' })
        : Response.json({ message: 'denied' }, { status: 403 }),
    );
    vi.stubGlobal('fetch', fetcher);
    await expect(api('/billing/orders/example/wechat', 'POST')).rejects.toMatchObject({
      status: 403,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
