import assert from 'node:assert/strict';

// 内部 HTTP 跳转模拟反代：Cookie 属性和来源必须取外部配置，不能取容器地址。
for (const [base, origin, spoofedClient] of [
  ['http://web:3000', process.env.WEB_ORIGIN, 'admin'],
  ['http://admin:8080', process.env.ADMIN_ORIGIN, 'web'],
]) {
  const csrf = await fetch(`${base}/api/v1/auth/csrf`, {
    headers: { 'X-Hotel-Client': spoofedClient },
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(csrf.status, 200, `CSRF proxy failed: ${base}`);
  const token = (await csrf.json()).csrfToken;
  const cookies = csrf.headers.getSetCookie();
  const csrfCookie = cookies.find((value) => value.startsWith('hotel_csrf='));
  assert.ok(csrfCookie, 'CSRF cookie is missing');
  assert.equal(
    /;\s*secure(?:;|$)/i.test(csrfCookie),
    origin.startsWith('https://'),
    'Cookie must follow the configured public scheme',
  );
  const headers = {
    Cookie: cookies.map((value) => value.split(';')[0]).join(';'),
    'x-csrf-token': token,
    'Content-Type': 'application/json',
    Origin: origin,
  };
  const result = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers,
    body: '{}',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(result.status, 400, 'Configured origin and CSRF must pass before input validation');
  const forged = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      ...headers,
      Origin: 'https://untrusted.example',
      'X-Forwarded-Host': new URL(origin).host,
      'X-Forwarded-Proto': new URL(origin).protocol.slice(0, -1),
    },
    body: '{}',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(
    forged.status,
    403,
    'Forwarded headers must not bypass the configured origin allowlist',
  );
}
console.log(
  'Public origin, proxy client context, HTTP/HTTPS cookie and CSRF isolation checks passed.',
);
