import { z } from 'zod';
import { normalizeBaseUrl, publicJsonRequest, UpstreamError } from '../../providers/src/transport';

export function publicSourceUrl(raw: string): string | null {
  try {
    if (raw.length > 8192) return null;
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443'))
      return null;
    normalizeBaseUrl(u.origin + '/v1');
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}
const searchResponse = z.object({
  results: z
    .array(
      z.object({
        title: z.string().max(5000),
        url: z.string().max(8192),
        summary: z.string().max(200000),
        snippet: z.string().max(200000),
        date: z.string().max(200).nullable(),
      }),
    )
    .max(50),
});
export type SearchResult = {
  title: string;
  url: string;
  content: string;
  publishedAt: string | null;
};
export function parseSearchResponse(raw: unknown): SearchResult[] {
  const p = searchResponse.safeParse(raw);
  if (!p.success) throw new UpstreamError('INVALID_RESPONSE');
  const seen = new Set<string>();
  return p.data.results
    .flatMap((r) => {
      const url = publicSourceUrl(r.url);
      const content = r.summary.trim() || r.snippet.trim();
      if (!url || seen.has(url) || !r.title.trim() || !content) return [];
      seen.add(url);
      const date =
        r.date && Number.isFinite(Date.parse(r.date)) ? new Date(r.date).toISOString() : null;
      return [
        {
          title: r.title.trim().slice(0, 200),
          url,
          content: content.slice(0, 900),
          publishedAt: date,
        },
      ];
    })
    .slice(0, 5);
}
export function parseFetchResponse(raw: unknown) {
  const p = z
    .object({
      title: z.string().max(5000),
      content: z.string().max(500000),
    })
    .safeParse(raw);
  if (!p.success) throw new UpstreamError('INVALID_RESPONSE');
  if (!p.data.content.trim()) throw new UpstreamError('PAGE_UNAVAILABLE');
  return p.data.content.trim().slice(0, 6000);
}
export class DeepSeekSearchTransport {
  call(endpoint: 'search' | 'fetch', apiKey: string, body: object): Promise<unknown> {
    // Fixed provider origin. Never send this key to a result URL or allow redirects.
    return publicJsonRequest(
      new URL('https://api.deepseek.com/v1/tools/' + endpoint),
      apiKey,
      body,
      20000,
    );
  }
}
