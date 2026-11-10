import { createServer, type RequestListener } from 'node:http';
import { request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { readApi } from '../support/read-api';

async function withServer(handle: RequestListener, run: (url: string) => Promise<void>) {
  const server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server port');
    await run(`http://127.0.0.1:${address.port}/api/v1/generations`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

describe('浏览器测试只读 API 查询的断连恢复', () => {
  it('两次真实 TCP 断连后读取原响应，每次保留会话和请求头', async () => {
    let calls = 0;
    const cookies: (string | undefined)[] = [];
    const clients: (string | string[] | undefined)[] = [];
    const context = await request.newContext({
      storageState: {
        cookies: [
          {
            name: 'hotel_session',
            value: 'read-probe-fixture',
            domain: '127.0.0.1',
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: false,
            sameSite: 'Lax',
          },
        ],
        origins: [],
      },
    });
    try {
      await withServer(
        (req, res) => {
          cookies.push(req.headers.cookie);
          clients.push(req.headers['x-hotel-client']);
          if (++calls <= 2) return req.socket.destroy();
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ items: [{ charged: '10.00' }] }));
        },
        async (url) => {
          const response = await readApi(context, url, { headers: { 'x-hotel-client': 'web' } });
          expect(response.status()).toBe(200);
          expect(await response.json()).toEqual({ items: [{ charged: '10.00' }] });
          expect(calls).toBe(3);
          expect(cookies).toEqual(Array(3).fill('hotel_session=read-probe-fixture'));
          expect(clients).toEqual(['web', 'web', 'web']);
        },
      );
    } finally {
      await context.dispose();
    }
  });

  it('持续断连只发送三次，达到上限仍报告网络失败', async () => {
    let calls = 0;
    const context = await request.newContext();
    try {
      await withServer(
        (req) => {
          calls++;
          req.socket.destroy();
        },
        async (url) => {
          await expect(readApi(context, url)).rejects.toThrow(/ECONNRESET|socket hang up/);
          expect(calls).toBe(3);
        },
      );
    } finally {
      await context.dispose();
    }
  });

  it.each([401, 403, 500])('HTTP %i 原样返回且不重试', async (status) => {
    let calls = 0;
    const context = await request.newContext();
    try {
      await withServer(
        (_req, res) => {
          calls++;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'test failure' }));
        },
        async (url) => {
          const response = await readApi(context, url);
          expect(response.status()).toBe(status);
          expect(await response.json()).toEqual({ message: 'test failure' });
          expect(calls).toBe(1);
        },
      );
    } finally {
      await context.dispose();
    }
  });

  it('显式要求 HTTP 错误抛出时仍不重试', async () => {
    let calls = 0;
    const context = await request.newContext();
    try {
      await withServer(
        (_req, res) => {
          calls++;
          res.writeHead(503).end();
        },
        async (url) => {
          await expect(readApi(context, url, { failOnStatusCode: true })).rejects.toThrow('503');
          expect(calls).toBe(1);
        },
      );
    } finally {
      await context.dispose();
    }
  });
});
