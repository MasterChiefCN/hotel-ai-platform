import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request } from 'node:https';
import { StringDecoder } from 'node:string_decoder';
import { randomUUID } from 'node:crypto';
import { SseParser } from '../../contracts/src/sse';
import { REFERENCE_MAX_BYTES, REFERENCE_MAX_FILES } from '../../contracts/src/references';
import { VIDEO_RESULT_MAX_BYTES } from '../../contracts/src/video-tools';
import { arkVideoHttpErrorCode } from './ark-video-errors';
import { RequestDeadline, type StreamTimeouts } from './deadline';

export class UpstreamError extends Error {
  constructor(
    public readonly code: string,
    public readonly videoCode?: string,
  ) {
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
export const DASH_SCOPE_VIDEO_SUBMIT = 'services/aigc/video-generation/video-synthesis';
export const ARK_VIDEO_TASKS = 'contents/generations/tasks';

export interface UpstreamRequest {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  endpoint:
    | 'models'
    | 'chat/completions'
    | 'images/generations'
    | 'images/edits'
    | typeof DASH_SCOPE_VIDEO_SUBMIT
    | typeof ARK_VIDEO_TASKS
    | `${typeof ARK_VIDEO_TASKS}/${string}`
    | `tasks/${string}`;
  body?: object;
  files?: { name: string; contentType: string; bytes: Buffer }[];
  responseLimitBytes?: number | null;
  streamTimeouts?: StreamTimeouts;
  signal?: AbortSignal;
}
export function encodeUpstreamBody(input: Pick<UpstreamRequest, 'body' | 'files'>) {
  if (!input.files?.length)
    return {
      payload: Buffer.from(JSON.stringify(input.body ?? {})),
      contentType: 'application/json',
    };
  const boundary = `zhisu-${randomUUID()}`;
  const chunks: Buffer[] = [];
  for (const [key, value] of Object.entries(input.body ?? {})) {
    if (!/^[a-z_]+$/.test(key) || !['string', 'number', 'boolean'].includes(typeof value))
      throw new UpstreamError('INVALID_REQUEST');
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${String(value)}\r\n`,
      ),
    );
  }
  for (const file of input.files) {
    if (!/^[a-zA-Z0-9_.-]+$/.test(file.name) || !/^image\/(png|jpeg|webp)$/.test(file.contentType))
      throw new UpstreamError('INVALID_REQUEST');
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="image[]"; filename="${file.name}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      ),
      file.bytes,
      Buffer.from('\r\n'),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}
// 可替换的测试边界；生产实现始终校验 DNS 并将连接固定到已校验 IP。
async function transfer(
  url: URL,
  timeoutMs: number,
  limit: number | null,
  input?: Pick<UpstreamRequest, 'apiKey' | 'body' | 'files'> & {
    endpoint?: UpstreamRequest['endpoint'];
  },
  onChunk?: (chunk: Buffer) => void,
  deadline = new RequestDeadline(timeoutMs),
  mediaAccept = 'image/*',
) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const signal = deadline.signal;
  let abortDns: (() => void) | undefined;
  try {
    if (signal.aborted) throw new UpstreamError(deadline.code);
    const addresses = await Promise.race([
      lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) =>
        signal.addEventListener(
          'abort',
          (abortDns = () => reject(new UpstreamError(deadline.code))),
          { once: true },
        ),
      ),
    ]);
    if (abortDns) signal.removeEventListener('abort', abortDns);
    if (signal.aborted) throw new UpstreamError(deadline.code);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
      throw new UpstreamError('UNSAFE_URL');
    const address = addresses[0]!;
    const encoded = input?.body ? encodeUpstreamBody(input) : undefined;
    const payload = encoded?.payload;
    const maxPayload = Math.ceil(REFERENCE_MAX_BYTES / 3) * 4 * REFERENCE_MAX_FILES + 65536;
    if (
      input?.body &&
      'model' in input.body &&
      !('messages' in input.body) &&
      payload &&
      Buffer.byteLength(payload) > maxPayload
    )
      throw new UpstreamError('REQUEST_TOO_LARGE');
    return await new Promise<Buffer>((resolve, reject) => {
      let httpError: string | undefined;
      const rejectConnection = () =>
        reject(new UpstreamError(httpError ?? (signal.aborted ? deadline.code : 'NETWORK_ERROR')));
      const req = request(
        {
          protocol: 'https:',
          hostname: address.address,
          family: address.family,
          servername: hostname,
          port: url.port || 443,
          path: url.pathname + url.search,
          method: payload ? 'POST' : 'GET',
          agent: false,
          signal,
          headers: {
            Host: url.host,
            ...(input ? { Authorization: `Bearer ${input.apiKey}` } : {}),
            Accept: onChunk ? 'text/event-stream' : input ? 'application/json' : mediaAccept,
            ...(input?.endpoint === DASH_SCOPE_VIDEO_SUBMIT
              ? { 'X-DashScope-Async': 'enable' }
              : {}),
            ...(payload
              ? {
                  'Content-Type': encoded!.contentType,
                  'Content-Length': Buffer.byteLength(payload),
                }
              : {}),
          },
        },
        (res) => {
          deadline.connected();
          const status = res.statusCode ?? 0;
          // 仅方舟提交拒绝读取有限正文，提取固定的视频原因码后丢弃原文。
          if (status < 200 || status >= 300) {
            httpError = status >= 300 && status < 400 ? 'REDIRECT_BLOCKED' : `HTTP_${status}`;
            if (status < 400 || status >= 500 || input?.endpoint !== ARK_VIDEO_TASKS || onChunk) {
              res.destroy();
              reject(new UpstreamError(httpError));
              return;
            }
          }
          const responseLimit = httpError ? 32 * 1024 : limit;
          let size = 0;
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => {
            deadline.received();
            size += chunk.length;
            if (responseLimit !== null && size > responseLimit) {
              res.destroy();
              reject(new UpstreamError(httpError ?? 'RESPONSE_TOO_LARGE'));
            } else {
              try {
                if (onChunk) onChunk(chunk);
                else chunks.push(chunk);
              } catch (error) {
                res.destroy();
                reject(
                  error instanceof UpstreamError ? error : new UpstreamError('INVALID_RESPONSE'),
                );
              }
            }
          });
          res.on('error', rejectConnection);
          res.on('end', () => {
            const body = Buffer.concat(chunks);
            if (httpError) reject(new UpstreamError(httpError, arkVideoHttpErrorCode(body)));
            else resolve(body);
          });
        },
      );
      req.on('socket', (socket) => {
        // HTTP headers may be delayed by thinking. End the connection timer at TLS.
        if ('encrypted' in socket) socket.once('secureConnect', () => deadline.connected());
        else if (socket.connecting) socket.once('connect', () => deadline.connected());
        else deadline.connected();
      });
      req.on('error', rejectConnection);
      req.end(payload);
    });
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    throw new UpstreamError(signal.aborted ? deadline.code : 'NETWORK_ERROR');
  } finally {
    if (abortDns) signal.removeEventListener('abort', abortDns);
    deadline.dispose();
  }
}
// Reuse the same public-DNS pinning, redirect rejection, deadline and byte limits.
export async function publicJsonRequest(url: URL, apiKey: string, body: object, timeoutMs: number) {
  normalizeBaseUrl(url.origin + '/v1');
  const bytes = await transfer(url, timeoutMs, 1024 * 1024, { apiKey, body });
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    throw new UpstreamError('INVALID_RESPONSE');
  }
}
export class OpenAiTransport {
  async json(input: UpstreamRequest): Promise<unknown> {
    const bytes = await transfer(
      new URL(`${normalizeBaseUrl(input.baseUrl)}/${input.endpoint}`),
      input.timeoutMs,
      input.endpoint.startsWith('images/') ? 24 * 1024 * 1024 : 2 * 1024 * 1024,
      input,
    );
    try {
      return JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      throw new UpstreamError('INVALID_RESPONSE');
    }
  }
  stream?: (input: UpstreamRequest, consume: (data: string) => unknown) => Promise<void> = async (
    input,
    consume,
  ) => {
    const decoder = new StringDecoder('utf8');
    const deadline = new RequestDeadline(input.timeoutMs, input.streamTimeouts, input.signal);
    const parser = new SseParser(
      (data) => {
        if (consume(data) === true) deadline.progress();
      },
      input.responseLimitBytes === null ? null : undefined,
    );
    try {
      await transfer(
        new URL(`${normalizeBaseUrl(input.baseUrl)}/${input.endpoint}`),
        input.timeoutMs,
        input.responseLimitBytes === undefined ? 2 * 1024 * 1024 : input.responseLimitBytes,
        input,
        (chunk) => parser.push(decoder.write(chunk)),
        deadline,
      );
      parser.push(decoder.end());
    } finally {
      deadline.dispose();
    }
  };
  download?: (value: string, timeoutMs: number, video?: boolean) => Promise<Buffer> = async (
    value,
    timeoutMs,
    video,
  ) => {
    let url: URL;
    try {
      url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
      // URL 的查询签名可保留，绝不把渠道 Authorization 发送给素材域名。
      normalizeBaseUrl(`${url.origin}/v1`);
    } catch {
      throw new UpstreamError('UNSAFE_URL');
    }
    return video
      ? transfer(url, timeoutMs, VIDEO_RESULT_MAX_BYTES, undefined, undefined, undefined, '*/*')
      : transfer(url, timeoutMs, 16 * 1024 * 1024);
  };
}
