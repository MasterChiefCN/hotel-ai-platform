import { z } from 'zod';
import { normalizeBaseUrl, publicJsonRequest, UpstreamError } from '../../providers/src/transport';

export function publicSourceUrl(raw: string): string | null {
  try {
    if (raw.length > 2048) return null;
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
        content: z.string().max(200000).nullish(),
        published_date: z.string().max(200).nullish(),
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
      if (!url || seen.has(url) || !r.title.trim() || !r.content?.trim()) return [];
      seen.add(url);
      const date =
        r.published_date && Number.isFinite(Date.parse(r.published_date))
          ? new Date(r.published_date).toISOString()
          : null;
      return [
        { title: r.title.slice(0, 200), url, content: r.content.slice(0, 900), publishedAt: date },
      ];
    })
    .slice(0, 5);
}
export function parseExtractResponse(raw: unknown, expectedUrl: string) {
  const p = z
    .object({
      results: z.array(z.object({ url: z.string(), raw_content: z.string().max(500000) })).max(20),
    })
    .safeParse(raw);
  if (!p.success) throw new UpstreamError('INVALID_RESPONSE');
  const r = p.data.results.find(
    (r) => publicSourceUrl(r.url) === expectedUrl && r.raw_content.trim(),
  );
  if (!r) throw new UpstreamError('PAGE_UNAVAILABLE');
  return r.raw_content.slice(0, 6000);
}
export class TavilyTransport {
  call(endpoint: 'search' | 'extract', apiKey: string, body: object): Promise<unknown> {
    // Fixed provider origin. Never send this key to a result URL or allow redirects.
    return publicJsonRequest(new URL('https://api.tavily.com/' + endpoint), apiKey, body, 20000);
  }
}
