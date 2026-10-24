import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { testApplication } from '../support/application';

const execute = promisify(execFile);
let fixture: Awaited<ReturnType<typeof testApplication>>;

beforeAll(async () => {
  fixture = await testApplication();
  await fixture.app.listen(0, '127.0.0.1');
});
afterAll(async () => {
  await fixture?.close();
});

it('Compose 身份冒烟脚本使用当前 API 契约完成收款幂等及用户隔离', async () => {
  // 直接运行 CI 同一脚本；这里验证真实 HTTP/API，容器代理仍由 Compose 作业覆盖。
  const base = await fixture.app.getUrl();
  const result = await execute(process.execPath, ['scripts/smoke-identity.mjs'], {
    env: {
      ...process.env,
      SMOKE_WEB_URL: base,
      SMOKE_ADMIN_URL: base,
      WEB_ORIGIN: 'http://localhost:3000',
      ADMIN_ORIGIN: 'http://localhost:3001',
    },
    timeout: 20000,
  });
  expect(result.stdout).toContain('Compiled identity, channels, monthly subscriptions');
  expect(result.stderr).toBe('');
});
