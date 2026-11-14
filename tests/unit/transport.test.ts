import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import type { RequestOptions } from 'node:https';
const state = vi.hoisted(() => ({
  addresses: [{ address: '8.8.8.8', family: 4 }],
  port: 0,
  options: [] as unknown[],
  stallDns: false,
}));
vi.mock('node:dns/promises', () => ({
  lookup: async () => (state.stallDns ? new Promise(() => {}) : state.addresses),
}));
vi.mock('node:https', () => ({
  request: (options: RequestOptions, callback: (res: IncomingMessage) => void) => {
    state.options.push(options);
    // TLS 由显式真实渠道测试验证；这里保留生产请求参数并接入本机真实 HTTP 故障上游。
    return httpRequest(
      { ...options, protocol: 'http:', hostname: '127.0.0.1', port: state.port, family: 4 },
      callback,
    );
  },
}));
import { OpenAiTransport } from '../../packages/providers/src/transport';
import { chatChunkSchema, hasChatProgress } from '../../packages/providers/src/chat';
describe('出站 DNS 固定、重定向、大小和超时保护', () => {
  let mode = 'json';
  let calls = 0;
  const server = createServer(async (req, res) => {
    calls++;
    if (mode === 'timeout') return;
    if (mode === 'upload') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      res.end(
        JSON.stringify({
          contentType: req.headers['content-type'],
          raw: Buffer.concat(chunks).toString('base64'),
          path: req.url,
        }),
      );
      return;
    }
    if (mode === 'redirect') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
    } else if (mode === 'html') {
      res.end('<html>fixture-secret</html>');
    } else if (mode === 'huge') {
      res.end('x'.repeat(3 * 1024 * 1024));
    } else if (mode === 'error') {
      res.writeHead(401);
      res.end('fixture-secret');
    } else if (mode === 'delayed-headers') {
      await new Promise((resolve) => setTimeout(resolve, 500));
      res.end('data: [DONE]\n\n');
    } else if (mode === 'reasoning') {
      res.setHeader('Content-Type', 'text/event-stream');
      res.flushHeaders();
      for (let i = 0; i < 4; i++) {
        res.write(': keep-alive\n\n');
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '思考' } }] })}\n\n`,
        );
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '结果' }, finish_reason: 'stop' }] })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    } else if (mode === 'sse') {
      res.write('data: {"text":"酒店"}\r\n');
      res.end('\r\ndata: [DONE]\n\n');
    } else if (mode === 'image') {
      res.end(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    } else {
      res.end(JSON.stringify({ ok: true, auth: Boolean(req.headers.authorization) }));
    }
  });
  const input = {
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'fixture-secret',
    timeoutMs: 1000,
    endpoint: 'models' as const,
  };
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    state.port = address.port;
  });
  beforeEach(() => {
    mode = 'json';
    calls = 0;
    state.options = [];
    state.addresses = [{ address: '8.8.8.8', family: 4 }];
    state.stallDns = false;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  it('检查所有 DNS 结果；混入私网时不建立连接', async () => {
    state.addresses.push({ address: '127.0.0.1', family: 4 });
    await expect(new OpenAiTransport().json(input)).rejects.toThrow('UNSAFE_URL');
    expect(calls).toBe(0);
    expect(state.options).toHaveLength(0);
  });
  it('实际连接固定已校验地址，TLS SNI 和 Host 保留原域名', async () => {
    expect(await new OpenAiTransport().json(input)).toEqual({ ok: true, auth: true });
    expect(state.options).toHaveLength(1);
    expect(state.options[0]).toMatchObject({
      hostname: '8.8.8.8',
      servername: 'api.example.com',
      path: '/v1/models',
      agent: false,
      headers: { Host: 'api.example.com' },
    });
    expect(calls).toBe(1);
  });
  it('不跟随重定向、不回显上游错误，拒绝 HTML 和超大正文', async () => {
    for (const [next, code] of [
      ['redirect', 'REDIRECT_BLOCKED'],
      ['error', 'HTTP_401'],
      ['html', 'INVALID_RESPONSE'],
      ['huge', 'RESPONSE_TOO_LARGE'],
    ]) {
      mode = next!;
      try {
        await new OpenAiTransport().json(input);
        throw new Error('expected failure');
      } catch (error) {
        expect(String(error)).toContain(code);
        expect(String(error)).not.toContain('fixture-secret');
      }
    }
    expect(calls).toBe(4);
  });
  it('DNS 解析和等待响应均受总超时约束', async () => {
    state.stallDns = true;
    await expect(new OpenAiTransport().json(input)).rejects.toThrow('TIMEOUT');
    expect(calls).toBe(0);
    state.stallDns = false;
    mode = 'timeout';
    await expect(new OpenAiTransport().json(input)).rejects.toThrow('TIMEOUT');
    expect(calls).toBe(1);
  });
  it('流式响应解析跨块事件，沿用 DNS 固定、大小与超时限制', async () => {
    mode = 'sse';
    const events: string[] = [];
    await new OpenAiTransport().stream!(
      { ...input, endpoint: 'chat/completions', body: { stream: true } },
      (data) => events.push(data),
    );
    expect(events).toEqual(['{"text":"酒店"}', '[DONE]']);
    mode = 'huge';
    await expect(new OpenAiTransport().stream!(input, () => {})).rejects.toThrow(
      'RESPONSE_TOO_LARGE',
    );
  });
  it('生产流传输以有效思考进度续期，持续流可越过渠道旧总时限且仍固定DNS', async () => {
    mode = 'reasoning';
    const deltas: string[] = [];
    await new OpenAiTransport().stream!(
      {
        ...input,
        endpoint: 'chat/completions',
        body: { stream: true },
        streamTimeouts: { connectMs: 1000, idleMs: 1000, progressMs: 1000, totalMs: 4000 },
      },
      (data) => {
        if (data === '[DONE]') return;
        const chunk = chatChunkSchema.parse(JSON.parse(data));
        for (const choice of chunk.choices)
          if (choice.delta.content) deltas.push(choice.delta.content);
        return hasChatProgress(chunk);
      },
    );
    expect(deltas).toEqual(['结果']);
    expect(calls).toBe(1);
    expect(state.options[0]).toMatchObject({ hostname: '8.8.8.8', servername: 'api.example.com' });
  });
  it('连接已建立后等待思考首包不占用连接时限，响应头延迟也由空闲时限判断', async () => {
    mode = 'delayed-headers';
    const events: string[] = [];
    await new OpenAiTransport().stream!(
      {
        ...input,
        streamTimeouts: { connectMs: 200, idleMs: 2000, progressMs: 2000, totalMs: 3000 },
      },
      (data) => {
        events.push(data);
      },
    );
    expect(events).toEqual(['[DONE]']);
  });
  it('图片下载不携带渠道密钥，拒绝私网、混合 DNS 和跳转', async () => {
    const transport = new OpenAiTransport();
    for (const url of [
      'http://public.example.com/a.png',
      'https://127.0.0.1/a.png',
      'https://user:pass@public.example.com/a.png',
    ])
      await expect(transport.download!(url, 1000)).rejects.toThrow('UNSAFE_URL');
    mode = 'image';
    expect(
      await transport.download!('https://cdn.example.com/image.png?signature=temporary', 1000),
    ).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(state.options[0]).toMatchObject({ path: '/image.png?signature=temporary' });
    expect((state.options[0] as RequestOptions).headers).not.toHaveProperty('Authorization');
    state.addresses.push({ address: '10.0.0.1', family: 4 });
    await expect(transport.download!('https://cdn.example.com/image.png', 1000)).rejects.toThrow(
      'UNSAFE_URL',
    );
    state.addresses.pop();
    mode = 'redirect';
    await expect(transport.download!('https://cdn.example.com/image.png', 1000)).rejects.toThrow(
      'REDIRECT_BLOCKED',
    );
  });
  it('生产传输将参考图作为真实 multipart 文件发送到 edits，并保持出站保护', async () => {
    mode = 'upload';
    const bytes = Buffer.from([0, 1, 2, 255, 128, 13, 10]);
    const result = (await new OpenAiTransport().json({
      ...input,
      endpoint: 'images/edits',
      body: { model: 'fixture-image', prompt: '结合参考图生成', n: 1 },
      files: [{ name: 'reference.png', contentType: 'image/png', bytes }],
    })) as { contentType: string; raw: string; path: string };
    expect(result.path).toBe('/v1/images/edits');
    expect(result.contentType).toMatch(/^multipart\/form-data; boundary=zhisu-/);
    const form = await new Response(Buffer.from(result.raw, 'base64'), {
      headers: { 'Content-Type': result.contentType },
    }).formData();
    expect(form.get('prompt')).toBe('结合参考图生成');
    const file = form.get('image[]') as File;
    expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
    expect(file.type).toBe('image/png');
    state.addresses.push({ address: '10.0.0.1', family: 4 });
    await expect(
      new OpenAiTransport().json({
        ...input,
        endpoint: 'images/edits',
        body: { prompt: 'test' },
        files: [{ name: 'reference.png', contentType: 'image/png', bytes }],
      }),
    ).rejects.toThrow('UNSAFE_URL');
  });
});
