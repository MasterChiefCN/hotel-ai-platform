// 运行时代理，浏览器始终调用同源 API，安装后可配置内部 API 地址。
import {
  REFERENCE_UPLOAD_PATH,
  REFERENCE_UPLOAD_BODY_LIMIT,
} from '../../../../../../packages/contracts/src/references';
import { MATERIAL_UPLOAD_PATH } from '../../../../../../packages/contracts/src/materials';
export const dynamic = 'force-dynamic';
async function proxy(request: Request) {
  const incoming = new URL(request.url);
  const url = new URL(
    incoming.pathname + incoming.search,
    process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000',
  );
  const headers = new Headers();
  headers.set('x-hotel-client', 'web');
  for (const name of ['cookie', 'origin', 'content-type', 'x-csrf-token', 'user-agent']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (incoming.pathname === '/api/v1/storage/local-download') {
    const range = request.headers.get('range');
    if (range) headers.set('Range', range);
  }
  if (/\/payments\/wechat\/notify\/[a-f0-9-]+$/.test(incoming.pathname)) {
    for (const name of [
      'wechatpay-timestamp',
      'wechatpay-nonce',
      'wechatpay-signature',
      'wechatpay-serial',
    ]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
  }
  let body: ArrayBuffer | undefined;
  if (!['GET', 'HEAD'].includes(request.method)) {
    const maximum =
      request.method === 'POST' &&
      [REFERENCE_UPLOAD_PATH, MATERIAL_UPLOAD_PATH].includes(incoming.pathname)
        ? REFERENCE_UPLOAD_BODY_LIMIT
        : /^\/api\/v1\/(generations|agent|visual-factory|ota)(?:\/|$)/.test(incoming.pathname)
          ? Number.MAX_SAFE_INTEGER
          : 65536;
    if (Number(request.headers.get('content-length') ?? 0) > maximum)
      return Response.json({ message: '请求内容过大' }, { status: 413 });
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > maximum) {
          await reader.cancel();
          return Response.json({ message: '请求内容过大' }, { status: 413 });
        }
        chunks.push(part.value);
      }
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    body = bytes.buffer;
  }
  try {
    const response = await fetch(url, {
      method: request.method,
      headers,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(
        /\/generations\/[a-f0-9-]+\/stream$/.test(incoming.pathname)
          ? 1260000
          : /\/billing\/orders\/[a-f0-9-]+\/(?:wechat(?:\/query)?|cancel)$/.test(incoming.pathname)
            ? 60000
            : 30000,
      ),
      body,
    });
    const outgoing = new Headers({
      'Content-Type': response.headers.get('content-type') ?? 'application/json',
      'Cache-Control': 'no-store',
    });
    if (incoming.pathname === '/api/v1/auth/wechat/callback' && request.method === 'GET') {
      const location = response.headers.get('location');
      const allowed = new Set([
        '/dashboard',
        '/dashboard/settings',
        '/login/wechat',
        '/login/wechat/link',
        '/login/wechat?error=authorization',
      ]);
      if (response.status !== 303 || !location || !allowed.has(location))
        return Response.json({ message: '微信认证返回地址无效，请重新登录' }, { status: 502 });
      outgoing.set('Location', location);
      outgoing.set('Referrer-Policy', 'no-referrer');
    }
    if (incoming.pathname.startsWith('/api/v1/promotion/r/') && request.method === 'GET') {
      if (response.status !== 303 || response.headers.get('location') !== '/register')
        return new Response(null, {
          status: 303,
          headers: { Location: '/register', 'Cache-Control': 'no-store' },
        });
      outgoing.set('Location', '/register');
      outgoing.set('Referrer-Policy', 'no-referrer');
    }
    // 保留私有素材的下载约束，防止用户内容作为同源 HTML/SVG 被执行。
    for (const name of [
      'content-disposition',
      'x-content-type-options',
      'x-accel-buffering',
      'accept-ranges',
      'content-range',
    ]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    if (response.headers.get('content-type') === 'video/mp4') {
      const length = response.headers.get('content-length');
      if (length) outgoing.set('Content-Length', length);
    }
    for (const cookie of response.headers.getSetCookie()) outgoing.append('Set-Cookie', cookie);
    return new Response(response.body, { status: response.status, headers: outgoing });
  } catch {
    if (incoming.pathname.startsWith('/api/v1/promotion/r/') && request.method === 'GET')
      return new Response(null, {
        status: 303,
        headers: { Location: '/register', 'Cache-Control': 'no-store' },
      });
    return Response.json({ message: '账号服务暂不可用，请稍后重试' }, { status: 502 });
  }
}
export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
