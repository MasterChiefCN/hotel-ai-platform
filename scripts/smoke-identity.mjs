import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// 仅在临时 CI/集成测试数据库中显式运行，不随部署脚本自动创建账号。
const password = `A1${randomBytes(10).toString('base64url')}`;
const webBase = process.env.SMOKE_WEB_URL ?? 'http://web:3000';
const adminBase = process.env.SMOKE_ADMIN_URL ?? 'http://admin:8080';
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
const administrator = client(webBase);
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
const first = client(webBase);
const second = client(adminBase, process.env.ADMIN_ORIGIN);
assert.equal(
  (await first('/auth/register', 'POST', { username: 'ci_hotel_one', password })).status,
  201,
);
assert.equal(
  (await second('/auth/register', 'POST', { username: 'ci_hotel_two', password })).status,
  201,
);
assert.equal((await first('/admin/smtp')).status, 403);
assert.equal((await first('/admin/channels')).status, 403);
// 编译产物经真实前端代理验证渠道目录；仅写临时配置，不调用任何外部模型。
const channel = await administrator('/admin/channels', 'POST', {
  name: 'CI channel',
  baseUrl: 'https://api.example.com',
  apiKey: randomBytes(24).toString('hex'),
  enabled: true,
});
assert.equal(channel.status, 201);
assert.equal(channel.body.hasApiKey, true);
assert.equal('encryptedApiKey' in channel.body, false);
const manual = await administrator(`/admin/channels/${channel.body.id}/models`, 'POST', {
  configurationVersion: channel.body.configurationVersion,
  model: {
    upstreamId: 'ci-text',
    protocol: 'chat_completions',
    capabilities: ['text'],
    enabled: true,
  },
});
assert.equal(manual.status, 201);
const platform = await administrator('/admin/models', 'POST', {
  slug: 'ci-text',
  name: 'CI text',
  kind: 'text',
});
assert.equal(platform.status, 201);
assert.equal(
  (
    await administrator(`/admin/models/${platform.body.id}/routes`, 'POST', {
      providerModelId: manual.body.id,
      priority: 100,
      enabled: true,
    })
  ).status,
  201,
);
assert.equal(
  (
    await administrator(`/admin/models/${platform.body.id}/price`, 'PATCH', {
      creditRates: {
        schemaVersion: 1,
        kind: 'text',
        inputPerMillion: '100',
        cachedInputPerMillion: '10',
        outputPerMillion: '200',
      },
    })
  ).status,
  200,
);
assert.equal(
  (await administrator(`/admin/models/${platform.body.id}`, 'PATCH', { enabled: true })).status,
  200,
);
const channelDetail = await administrator(`/admin/channels/${channel.body.id}`);
assert.equal(
  (
    await administrator(`/admin/channels/${channel.body.id}`, 'DELETE', {
      configurationVersion: channelDetail.body.configurationVersion,
    })
  ).status,
  200,
);
assert.equal((await administrator('/admin/models')).body[0].routes[0].usable, false);
// 套餐订单真实落库；微信未配置时拒绝发起支付，不访问外部支付渠道。
const planResult = await administrator('/admin/billing/plans', 'POST', {
  code: 'ci-monthly',
  name: 'CI 月度套餐',
  enabled: true,
  priceMinor: '1500',
  periodCredits: '100',
});
assert.equal(planResult.status, 201);
const plan = planResult.body.find((item) => item.code === 'ci-monthly');
const order = await first('/billing/orders', 'POST', {
  planId: plan.id,
  planRevision: plan.revision,
  expectedPriceMinor: plan.priceMinor,
  idempotencyKey: 'ci_subscription_order',
  acceptBillingRules: true,
});
assert.equal(order.status, 201);
assert.equal((await first('/billing/summary')).body.available, '0.00');
assert.equal((await first(`/billing/orders/${order.body.id}/wechat`, 'POST')).status, 409);
assert.equal((await first('/billing/payments')).body.wechat.implemented, true);
assert.equal((await first('/billing/payments')).body.wechat.enabled, false);
assert.equal((await second(`/billing/orders/${order.body.id}/cancel`, 'POST')).status, 404);
for (let attempt = 0; attempt < 2; attempt++) {
  assert.equal(
    (
      await administrator(`/admin/billing/orders/${order.body.id}/confirm`, 'POST', {
        reason: 'CI 收款确认测试',
        amountMinor: '1500',
      })
    ).status,
    201,
  );
}
assert.equal((await first('/billing/summary')).body.available, '100.00');
assert.equal((await first('/billing/ledger')).body.total, 1);
assert.equal((await second('/billing/summary')).body.available, '0.00');
assert.equal((await second('/auth/logout', 'POST')).status, 200);
assert.equal((await second('/auth/me')).status, 401);
console.log(
  'Compiled identity, channels, monthly subscriptions, credits, disabled Native payment, frontend proxies and user isolation passed.',
);
