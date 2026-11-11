import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { waitForJobResult, waitForProxies } from '../../packages/deployment/src';
describe('后台图片上传代理', () => {
  const config = readFileSync('deploy/nginx/admin.conf', 'utf8');
  const locations = [...config.matchAll(/location\s+~\s+(\S+)\s*\{([^{}]*)\}/g)].map((match) => ({
    pattern: new RegExp(match[1]!),
    body: match[2]!,
  }));
  const uploadLocation = (path: string) =>
    locations.find((location) => location.pattern.test(path));

  it.each([
    '/api/v1/generations/references',
    '/api/v1/materials',
    '/api/v1/admin/announcements/assets',
    '/api/v1/admin/ota/rule-assets',
    '/api/v1/admin/visual-factory/templates/00000000-0000-4000-8000-000000000001/covers/before',
    '/api/v1/admin/visual-factory/templates/00000000-0000-4000-8000-000000000001/covers/after',
  ])('10 MiB 图片及 multipart 包装可通过 %s 的代理', (path) => {
    expect(uploadLocation(path)?.body).toMatch(/client_max_body_size\s+11m\s*;/);
  });

  it.each([
    '/api/v1/admin/announcements',
    '/api/v1/admin/announcements/assets/00000000-0000-4000-8000-000000000001',
    '/api/v1/admin/ota/rules',
    '/api/v1/admin/ota/rule-assets-extra',
  ])('普通接口 %s 不使用图片上传的请求体上限', (path) => {
    expect(uploadLocation(path)).toBeUndefined();
  });
});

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

describe('部署 Worker 探针读取持久化结果', () => {
  it('没有完成通知也能读到已完成任务的真实返回值', async () => {
    const states = ['waiting', 'active', 'completed'];
    let reads = 0;
    const result = await waitForJobResult(
      async () => {
        const state = states[reads++]!;
        return { state, ...(state === 'completed' ? { result: { status: 'ok' } } : {}) };
      },
      1000,
      1,
    );
    expect(result).toEqual({ status: 'ok' });
    expect(reads).toBe(3);
  });
  it('任务已经完成时不依赖事件订阅时机', async () => {
    expect(await waitForJobResult(async () => ({ state: 'completed', result: 42 }))).toBe(42);
  });
  it('Worker 失败或任务消失立即报错', async () => {
    await expect(
      waitForJobResult(async () => ({ state: 'failed', failedReason: 'processor failed' })),
    ).rejects.toThrow('processor failed');
    await expect(waitForJobResult(async () => ({ state: 'missing' }))).rejects.toThrow(
      'job is missing',
    );
  });
  it('持续未完成仍在期限内失败并报告最后状态', async () => {
    await expect(waitForJobResult(async () => ({ state: 'waiting' }), 40, 5)).rejects.toThrow(
      'timed out (last state: waiting)',
    );
  });
  it('状态读取不返回时也保留探针总超时', async () => {
    await expect(waitForJobResult(() => new Promise(() => {}), 40, 5)).rejects.toThrow('timed out');
  });
});
