import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { LocalObjectStore } from '../dist/packages/storage/src/index.js';
import { waitForJobResult, waitForProxies } from '../dist/packages/deployment/src/index.js';

await waitForProxies([
  'http://web:3000/api/v1/health/ready',
  'http://admin:8080/api/v1/health/ready',
]);
await import('./smoke-proxy.mjs');

// 在 api 容器内执行，验证容器网络、静态资源、反向代理与真实 Worker。
for (const [url, expected] of [
  ['http://api:4000/api/v1/health/ready', 'ready'],
  ['http://web:3000/', '智宿AI'],
  ['http://web:3000/login', '智宿AI'],
  ['http://web:3000/register', '智宿AI'],
  ['http://admin:8080/', '智宿AI'],
  ['http://admin:8080/api/v1/health/ready', 'ready'],
  ['http://web:3000/api/v1/auth/options', 'emailVerificationRequired'],
]) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200, url);
  const body = await response.text();
  assert.ok(body.includes(expected), `Unexpected body: ${url}`);
  if (url === 'http://web:3000/' || url === 'http://admin:8080/') {
    const assets = [...body.matchAll(/(?:src|href)="([^"?#]+\.(?:js|css))(?:\?[^"]*)?"/g)];
    assert.ok(assets.length > 0, `Missing assets: ${url}`);
    for (const [, asset] of assets) {
      const resource = await fetch(new URL(asset, url), { signal: AbortSignal.timeout(10000) });
      assert.equal(resource.status, 200, `Missing asset: ${asset}`);
    }
  }
}
console.log('Compose HTTP, assets and API proxy checks passed.');
// 本地存储始终可用，独立于 COS 开关；只创建临时小文件并马上清理。
const local = new LocalObjectStore(
  process.env.STORAGE_LOCAL_DIR,
  process.env.CHANNEL_ENCRYPTION_KEY,
);
const probeKey = `hotel-ai/users/deploy-probe/${randomUUID()}.bin`;
const probeBytes = Buffer.from([0, 1, 2, 3, 255]);
try {
  await local.put(probeKey, probeBytes, 'application/octet-stream');
  const download = await local.signedDownloadUrl(probeKey, 60);
  for (const origin of ['http://web:3000', 'http://admin:8080']) {
    const response = await fetch(`${origin}${download}`, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-disposition'), 'attachment');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(probeBytes.equals(Buffer.from(await response.arrayBuffer())));
  }
} finally {
  await local.delete(probeKey);
}
console.log('Persistent local storage and signed downloads through both frontend proxies passed.');

for (const url of [
  'http://api:4000/api/v1/admin/smtp',
  'http://web:3000/api/v1/auth/me',
  'http://admin:8080/api/v1/admin/users',
]) {
  assert.equal(
    (await fetch(url)).status,
    401,
    'Protected API must reject unauthenticated requests',
  );
}

const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
connection.on('error', () => console.error('Smoke test Redis connection failed.'));
const queue = new Queue('hotel-maintenance', { connection });
let job;
try {
  job = await queue.add('heartbeat', { kind: 'heartbeat' }, { jobId: `smoke-${randomUUID()}` });
  const result = await waitForJobResult(async () => {
    const state = await job.getState();
    if (state !== 'completed' && state !== 'failed') return { state };
    // 完成后重新读取，不能使用提交任务时缓存的 returnvalue。
    const finished = await queue.getJob(job.id);
    if (!finished) return { state: 'missing' };
    return { state, result: finished.returnvalue, failedReason: finished.failedReason };
  });
  assert.deepEqual(result, { status: 'ok' });
  console.log('Compose Redis → BullMQ → Worker round trip passed.');
} finally {
  if (job) await job.remove();
  await queue.close();
  connection.disconnect();
}
