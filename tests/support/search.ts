import { createServer } from 'node:http';
import { UpstreamError } from '../../packages/providers/src/transport';
import type { TavilyTransport } from '../../packages/agent/src/search-transport';
export async function testSearch() {
  const state = {
    key: 'fixture-tavily-secret',
    status: 200,
    invalid: false,
    hold: null as Promise<void> | null,
    results: [
      {
        title: '杭州文旅公开活动',
        url: 'https://www.example.com/events',
        content: '周末文旅活动测试资料，仅供测试。',
        published_date: '2026-11-01',
      },
      {
        title: '杭州旅游信息',
        url: 'https://www.example.com/travel',
        content: '本地旅游信息测试摘要。',
        published_date: null,
      },
    ],
    calls: [] as { endpoint: string; key: string | undefined; body: Record<string, unknown> }[],
  };
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(Buffer.from(c));
    const body = JSON.parse(Buffer.concat(parts).toString()) as Record<string, unknown>;
    state.calls.push({ endpoint: req.url!, key: req.headers.authorization, body });
    if (state.hold) await state.hold;
    res.statusCode = req.headers.authorization === 'Bearer ' + state.key ? state.status : 401;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify(
        state.invalid
          ? { bad: true }
          : req.url === '/search'
            ? { results: state.results }
            : {
                results: [
                  {
                    url: (body.urls as string[])[0],
                    raw_content: '活动详情测试正文：以主办方公布时间为准。',
                  },
                ],
              },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fixture port');
  const transport: TavilyTransport = {
    call: async (endpoint, key, body) => {
      const response = await fetch('http://127.0.0.1:' + address.port + '/' + endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new UpstreamError('HTTP_' + response.status);
      return response.json() as Promise<unknown>;
    },
  };
  return {
    state,
    transport,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
