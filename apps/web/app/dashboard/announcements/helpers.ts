import {
  announcementDocument,
  announcementFilterSchema,
  announcementImages,
  visitAnnouncement,
  type AnnouncementBody,
  type AnnouncementFilter,
  type AnnouncementNode,
  type AnnouncementPageSize,
  type AnnouncementView,
} from '../../../../../packages/contracts/src/announcements';

export interface AnnouncementHeadingItem {
  id: string;
  text: string;
  level: 2 | 3;
}

export interface AnnouncementQueryState {
  page: number;
  pageSize: AnnouncementPageSize;
  q: string;
  filter: AnnouncementFilter;
  id: string;
}

function nodeText(nodes?: AnnouncementNode[]): string {
  if (!nodes?.length) return '';
  return nodes
    .map((node) => {
      if (node.type === 'text') return node.text;
      if (node.type === 'hardBreak') return ' ';
      if ('content' in node) return nodeText(node.content);
      return '';
    })
    .join('');
}

export function normalizeSnippet(content: string, maxChars = 140): string {
  const compact = content.replace(/\s+/g, ' ').trim();
  const chars = Array.from(compact);
  if (chars.length <= maxChars) return compact;
  return chars.slice(0, maxChars).join('') + '…';
}

export function extractHeadings(
  body: AnnouncementBody | null,
  content: string,
  prefix: string,
): AnnouncementHeadingItem[] {
  const doc = announcementDocument(body, content);
  const headings: AnnouncementHeadingItem[] = [];
  let index = 0;
  visitAnnouncement(doc, (node) => {
    if (node.type !== 'heading') return;
    const id = `${prefix}-${index++}`;
    const text = nodeText(node.content).trim();
    if (text) headings.push({ id, text, level: node.attrs.level });
  });
  return headings;
}

export function estimateReadMinutes(content: string): number {
  const chars = Array.from(content.replace(/\s+/g, '')).length;
  return Math.max(1, Math.ceil(chars / 320));
}

export function isRecentAnnouncement(item: AnnouncementView): boolean {
  const published = new Date(item.publishedAt ?? item.createdAt).getTime();
  if (!Number.isFinite(published)) return false;
  return Date.now() - published <= 7 * 86400000;
}

export function formatShortDate(value: string): string {
  return new Date(value)
    .toLocaleString('sv-SE', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    .slice(0, 16);
}

export function formatDeadline(endsAt: string | null): string | null {
  if (!endsAt) return null;
  const formatted = new Date(endsAt).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `展示至 ${formatted}`;
}

export function announcementImageUrl(
  announcementId: string,
  assetId: string,
  isGuest = false,
): string {
  return (
    (isGuest ? '/api/v1/public/announcements/' : '/api/v1/announcements/') +
    encodeURIComponent(announcementId) +
    '/images/' +
    encodeURIComponent(assetId)
  );
}

export function announcementMediaMeta(item: AnnouncementView) {
  const images = announcementImages(announcementDocument(item.body, item.content));
  const first = images[0];
  return {
    count: images.length,
    firstAssetId: first?.assetId ?? null,
    firstAlt: first?.alt || first?.caption || item.title,
  };
}

export function highlightParts(text: string, query: string): { text: string; match: boolean }[] {
  const clean = query.trim();
  if (!clean) return [{ text, match: false }];
  const lowerText = text.toLowerCase();
  const lowerQuery = clean.toLowerCase();
  const parts: { text: string; match: boolean }[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const index = lowerText.indexOf(lowerQuery, cursor);
    if (index === -1) {
      parts.push({ text: text.slice(cursor), match: false });
      break;
    }
    if (index > cursor) {
      parts.push({ text: text.slice(cursor, index), match: false });
    }
    parts.push({ text: text.slice(index, index + clean.length), match: true });
    cursor = index + clean.length;
  }
  return parts.length ? parts : [{ text, match: false }];
}

export function parseAnnouncementQuery(search: string): AnnouncementQueryState {
  const params = new URLSearchParams(search);
  const rawPage = Number(params.get('page'));
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 100000 ? rawPage : 1;
  const rawPageSize = Number(params.get('pageSize'));
  const pageSize: AnnouncementPageSize = rawPageSize === 20 ? 20 : 10;
  const q = (params.get('q') ?? '').trim().slice(0, 100);
  const parsedFilter = announcementFilterSchema.safeParse(params.get('filter'));
  const filter: AnnouncementFilter = parsedFilter.success ? parsedFilter.data : 'all';
  const id = (params.get('id') ?? '').trim().slice(0, 64);
  return { page, pageSize, q, filter, id };
}

export function buildAnnouncementQuery(state: Partial<AnnouncementQueryState>): string {
  const params = new URLSearchParams();
  if (state.page && state.page > 1) params.set('page', String(state.page));
  if (state.pageSize && state.pageSize !== 10) params.set('pageSize', String(state.pageSize));
  if (state.q?.trim()) params.set('q', state.q.trim().slice(0, 100));
  if (state.filter && state.filter !== 'all') params.set('filter', state.filter);
  if (state.id?.trim()) params.set('id', state.id.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function buildBackQuery(state: Omit<Partial<AnnouncementQueryState>, 'id'>): string {
  return buildAnnouncementQuery({
    page: state.page,
    pageSize: state.pageSize,
    q: state.q,
    filter: state.filter,
  });
}
