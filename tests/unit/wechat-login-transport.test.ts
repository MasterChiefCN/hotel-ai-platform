import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import type { RequestOptions } from 'node:https';
const state = vi.hoisted(() => ({
  addresses: [{ address: '8.8.8.8', family: 4 }],
  port: 0,
  requests: [] as RequestOptions[],
}));
vi.mock('node:dns/promises', () => ({ lookup: async () => state.addresses }));
vi.mock('node:https', () => ({
  request: (options: RequestOptions, callback: (res: IncomingMessage) => void) => {
    state.requests.push(options);
    return httpRequest(
      { ...options, protocol: 'http:', hostname: '127.0.0.1', port: state.port, family: 4 },
      callback,
    );
  },
}));
import { WechatLoginTransport } from '../../apps/api/src/modules/identity/wechat.transport';

describe('微信登录正式请求层', () => {
  let mode = 'valid';
  const server = createServer((_req, res) => {
    if (mode === 'redirect') {
      res.writeHead(302, { Location: 'http://127.0.0.1/secrets' });
      res.end();
    } else if (mode === 'huge') res.end('x'.repeat(17000));
    else if (mode === 'error')
      res.end(JSON.stringify({ errcode: 40029, errmsg: 'fixture-private-secret' }));
    else
      res.end(
        JSON.stringify({
          openid: 'openid_fixture',
          ...(mode === 'union' ? { unionid: 'union_fixture' } : {}),
          access_token: 'fixture-token',
          refresh_token: 'fixture-refresh',
          scope: mode === 'scope' ? 'snsapi_base' : 'snsapi_login',
        }),
      );
  });
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error();
    state.port = address.port;
  });
  beforeEach(() => {
    mode = 'valid';
    state.requests = [];
    state.addresses = [{ address: '8.8.8.8', family: 4 }];
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  it('固定官方地址和 TLS 主机名，转义凭据，只返回身份字段', async () => {
    mode = 'union';
    expect(
      await new WechatLoginTransport().exchange('wx-fixture', 'secret&fixture', 'code?fixture'),
    ).toEqual({ openid: 'openid_fixture', unionid: 'union_fixture' });
    const options = state.requests[0]!;
    expect(options).toMatchObject({
      hostname: '8.8.8.8',
      servername: 'api.weixin.qq.com',
      port: 443,
      method: 'GET',
    });
    expect(
      new URL(String(options.path), 'https://api.weixin.qq.com').searchParams.get('secret'),
    ).toBe('secret&fixture');
    expect(await new WechatLoginTransport().exchange('app', 'secret', 'code')).not.toHaveProperty(
      'access_token',
    );
  });
  it('混入私网 DNS 时不建立请求', async () => {
    state.addresses.push({ address: '127.0.0.1', family: 4 });
    await expect(new WechatLoginTransport().exchange('app', 'secret', 'code')).rejects.toThrow(
      'WECHAT_EXCHANGE_FAILED',
    );
    expect(state.requests).toHaveLength(0);
  });
  it('拒绝重定向、超限、错误授权范围及上游错误，不透出凭据或正文', async () => {
    for (const value of ['redirect', 'huge', 'scope', 'error']) {
      mode = value;
      await expect(
        new WechatLoginTransport().exchange('app', 'fixture-private-secret', 'code'),
      ).rejects.toThrow(/^WECHAT_EXCHANGE_FAILED$/);
    }
  });
});
