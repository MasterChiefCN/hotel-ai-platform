import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request } from 'node:https';

export class UpstreamError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  blocked.addSubnet(address, prefix, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}
export function normalizeBaseUrl(value: string) {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !host ||
      /(^|\.)(localhost|local|internal|lan|home|test|invalid)$/i.test(host) ||
      (isIP(host) && !isPublicAddress(host)) ||
      !/^\/[a-zA-Z0-9/_.~-]*$/.test(url.pathname)
    )
      throw new Error();
    url.pathname = url.pathname.replace(/\/+$/, '') || '/v1';
    return url.toString().replace(/\/$/, '');
  } catch {
    throw new UpstreamError('UNSAFE_URL');
  }
}
export interface UpstreamRequest {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  endpoint: 'models' | 'chat/completions' | 'images/generations';
  body?: object;
}
// 可替换的测试边界；生产实现始终校验 DNS 并将连接固定到已校验 IP。
export class OpenAiTransport {
  async json(input: UpstreamRequest): Promise<unknown> {
    const url = new URL(`${normalizeBaseUrl(input.baseUrl)}/${input.endpoint}`);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const signal = AbortSignal.timeout(input.timeoutMs);
    try {
      const addresses = await Promise.race([
        lookup(hostname, { all: true, verbatim: true }),
        new Promise<never>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new UpstreamError('TIMEOUT')), {
            once: true,
          }),
        ),
      ]);
      if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
        throw new UpstreamError('UNSAFE_URL');
      const address = addresses[0]!;
      const payload = input.body ? JSON.stringify(input.body) : undefined;
      return await new Promise<unknown>((resolve, reject) => {
        const req = request(
          {
            protocol: 'https:',
            hostname: address.address,
            family: address.family,
            servername: hostname,
            port: url.port || 443,
            path: url.pathname,
            method: payload ? 'POST' : 'GET',
            agent: false,
            signal,
            headers: {
              Host: url.host,
              Authorization: `Bearer ${input.apiKey}`,
              Accept: 'application/json',
              ...(payload
                ? {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload),
                  }
                : {}),
            },
          },
          (res) => {
            const status = res.statusCode ?? 0;
            // 不跟随重定向，不回传可能含 Key、提示词或 HTML 的上游错误正文。
            if (status < 200 || status >= 300) {
              res.destroy();
              reject(
                new UpstreamError(
                  status >= 300 && status < 400 ? 'REDIRECT_BLOCKED' : `HTTP_${status}`,
                ),
              );
              return;
            }
            const limit =
              input.endpoint === 'images/generations' ? 24 * 1024 * 1024 : 2 * 1024 * 1024;
            let size = 0;
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > limit) {
                res.destroy();
                reject(new UpstreamError('RESPONSE_TOO_LARGE'));
              } else chunks.push(chunk);
            });
            res.on('error', () =>
              reject(new UpstreamError(signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR')),
            );
            res.on('end', () => {
              try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
              } catch {
                reject(new UpstreamError('INVALID_RESPONSE'));
              }
            });
          },
        );
        req.on('error', () =>
          reject(new UpstreamError(signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR')),
        );
        req.end(payload);
      });
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      throw new UpstreamError(signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR');
    }
  }
}
