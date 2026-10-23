import { setTimeout as delay } from 'node:timers/promises';

// API 重建会改变容器 IP；前端本身健康不代表其 DNS/连接池已收敛。
// 只轮询只读就绪接口，不重放认证、业务或上游模型请求。
export async function waitForProxies(urls: string[], timeoutMs = 30000, intervalMs = 500) {
  const pending = new Set(urls);
  const deadline = Date.now() + timeoutMs;
  while (pending.size && Date.now() < deadline) {
    await Promise.all(
      [...pending].map(async (url) => {
        let response: Response;
        try {
          response = await fetch(url, {
            signal: AbortSignal.timeout(Math.max(1, Math.min(3000, deadline - Date.now()))),
            redirect: 'manual',
            cache: 'no-store',
          });
        } catch {
          return;
        }
        if ([502, 503, 504].includes(response.status)) {
          await response.body?.cancel();
          return;
        }
        if (response.status !== 200) {
          await response.body?.cancel();
          throw new Error(`Proxy readiness HTTP ${response.status}: ${url}`);
        }
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          throw new Error(`Invalid proxy readiness response: ${url}`);
        }
        if (
          typeof body !== 'object' ||
          body === null ||
          !('status' in body) ||
          body.status !== 'ready'
        )
          throw new Error(`Proxy is not ready: ${url}`);
        pending.delete(url);
      }),
    );
    if (pending.size && Date.now() < deadline)
      await delay(Math.min(intervalMs, deadline - Date.now()));
  }
  if (pending.size) throw new Error(`Proxy readiness timed out: ${[...pending].join(', ')}`);
}
