import { createServer } from 'node:http';
import {
  OpenAiTransport,
  type UpstreamRequest,
  UpstreamError,
} from '../../packages/providers/src/transport';

// 仅测试注入：真实 HTTP 上游，生产无绕过私网/HTTPS 检查的开关。
export async function testUpstream() {
  const state = {
    models: ['auto', 'gpt-image-2'],
    status: 200,
    invalid: false,
    key: 'fixture-channel-key',
    calls: [] as { endpoint: string; body?: Record<string, unknown> }[],
    hold: null as null | Promise<void>,
  };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
    const endpoint = req.url!.replace('/v1/', '');
    state.calls.push({ endpoint, body });
    if (state.hold) await state.hold;
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = req.headers.authorization === `Bearer ${state.key}` ? state.status : 401;
    if (res.statusCode !== 200) {
      res.end(JSON.stringify({ error: `never-expose ${state.key}` }));
      return;
    }
    if (state.invalid) {
      res.end(JSON.stringify({ error: `never-expose ${state.key}` }));
      return;
    }
    if (endpoint === 'models')
      res.end(JSON.stringify({ data: state.models.map((id) => ({ id })) }));
    else if (endpoint === 'chat/completions')
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
    else if (endpoint === 'images/generations')
      res.end(JSON.stringify({ data: [{ b64_json: 'aW1hZ2UtZml4dHVyZQ==' }] }));
    else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test upstream unavailable');
  const transport: OpenAiTransport = {
    async json(input: UpstreamRequest) {
      const response = await fetch(`http://127.0.0.1:${address.port}/v1/${input.endpoint}`, {
        method: input.body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${input.apiKey}`, 'Content-Type': 'application/json' },
        body: input.body ? JSON.stringify(input.body) : undefined,
        signal: AbortSignal.timeout(input.timeoutMs),
      });
      if (!response.ok) throw new UpstreamError(`HTTP_${response.status}`);
      return response.json();
    },
  };
  return {
    state,
    transport,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}
