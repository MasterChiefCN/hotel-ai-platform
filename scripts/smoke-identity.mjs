import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// 仅在临时 CI Compose 数据库中显式运行，不随部署脚本自动创建账号。
const password = randomBytes(24).toString('hex');
function client(base, origin = process.env.WEB_ORIGIN) {
  const cookies = new Map();
  const send = async (path, method = 'GET', body) => {
    const headers = { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join(';') };
    if (method !== 'GET') {
      const csrf = await send('/auth/csrf');
      headers.Cookie = [...cookies].map(([key, value]) => `${key}=${value}`).join(';');
      headers['x-csrf-token'] = csrf.body.csrfToken;
      headers['Content-Type'] = 'application/json';
      headers.Origin = origin;
    }
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(15000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return { status: response.status, body: await response.json() };
  };
  return send;
}
const administrator = client('http://web:3000');
assert.equal((await administrator('/auth/options')).body.setupRequired, true);
assert.equal(
  (
    await administrator('/auth/setup', 'POST', {
      username: 'ci_admin',
      password,
    })
  ).status,
  201,
);
assert.equal((await administrator('/admin/users')).status, 200);
const first = client('http://web:3000');
const second = client('http://admin:8080', process.env.ADMIN_ORIGIN);
assert.equal(
  (await first('/auth/register', 'POST', { username: 'ci_hotel_one', password })).status,
  201,
);
assert.equal(
  (await second('/auth/register', 'POST', { username: 'ci_hotel_two', password })).status,
  201,
);
assert.equal((await first('/admin/smtp')).status, 403);
const workspaceId = (await first('/workspaces')).body[0].id;
assert.equal(
  (await first(`/workspaces/${workspaceId}/hotels`, 'POST', { name: 'CI tenant hotel' })).status,
  201,
);
assert.equal((await second(`/workspaces/${workspaceId}/hotels`)).status, 404);
const invite = await first(`/workspaces/${workspaceId}/invitations`, 'POST', {
  identifier: 'ci_hotel_two',
});
assert.equal(invite.status, 201);
assert.equal((await second(`/invitations/${invite.body.id}/accept`, 'POST')).status, 201);
assert.equal((await second(`/workspaces/${workspaceId}/hotels`)).body.length, 0);
assert.equal((await second('/auth/logout', 'POST')).status, 200);
assert.equal((await second('/auth/me')).status, 401);
console.log(
  'Compiled identity, both frontend proxies, tenant isolation and session revocation passed.',
);
