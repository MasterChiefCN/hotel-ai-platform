import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { waitForProxies } from '../../packages/deployment/src';
describe('部署代理就绪收敛', () => {
  let port = 0;
  let mode = 'recover';
  let calls = 0;
  let caseId = 0;
  const methods: string[] = [];
  const server = createServer((req, res) => {
    // 前一超时用例中已取消的网络请求可能稍后才抵达，不能计入下一用例。
    if (req.url !== `/api/v1/health/ready?case=${caseId}`) {
      res.statusCode = 503;
      res.end();
      return;
    }
    calls++;
    methods.push(req.method!);
    res.statusCode = mode === 'denied' ? 403 : mode === 'unavailable' || calls < 3 ? 502 : 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: res.statusCode === 200 ? 'ready' : 'not_ready' }));
  });
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    port = address.port;
  });
  beforeEach(() => {
    mode = 'recover';
    caseId++;
    calls = 0;
    methods.length = 0;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const urls = () => [`http://127.0.0.1:${port}/api/v1/health/ready?case=${caseId}`];
  it('容器重建期间的 502 恢复后才进入后续校验，仅发只读 GET', async () => {
    await waitForProxies(urls(), 1000, 5);
    expect(calls).toBe(3);
    expect(methods).toEqual(['GET', 'GET', 'GET']);
  });
  it('持续不可用必须在期限内失败，不无限等待', async () => {
    mode = 'unavailable';
    await expect(waitForProxies(urls(), 60, 5)).rejects.toThrow('timed out');
    expect(calls).toBeGreaterThan(0);
  });
  it('权限及其他永久错误立即失败，不用重试掩盖配置错误', async () => {
    mode = 'denied';
    await expect(waitForProxies(urls(), 1000, 5)).rejects.toThrow('HTTP 403');
    expect(calls).toBe(1);
  });
});
