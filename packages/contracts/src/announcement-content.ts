import { z } from 'zod';

export const announcementAlignments = ['left', 'center', 'right', 'justify'] as const;
export const announcementColor = /^(#[\da-f]{6}|rgb\(\d{1,3}, ?\d{1,3}, ?\d{1,3}\))$/i;
export const announcementLinkSchema = z
  .string()
  .max(2048)
  .refine(
    (value) =>
      /^https?:\/\//i.test(value) &&
      Array.from(value).every(
        (character) => character.charCodeAt(0) > 32 && character.charCodeAt(0) !== 127,
      ),
    '链接仅支持完整的HTTP或HTTPS地址',
  )
  .pipe(z.url());
const markSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('bold') }).strict(),
  z.object({ type: z.literal('italic') }).strict(),
  z.object({ type: z.literal('underline') }).strict(),
  z.object({ type: z.literal('strike') }).strict(),
  z
    .object({
      type: z.literal('textStyle'),
      attrs: z.object({ color: z.string().regex(announcementColor) }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('link'),
      attrs: z
        .object({
          href: announcementLinkSchema,
          title: z.string().max(200).nullable().optional(),
          target: z.enum(['_blank', '_self']).nullable().optional(),
          rel: z
            .enum(['noopener noreferrer nofollow', 'noopener noreferrer'])
            .nullable()
            .optional(),
          class: z.null().optional(),
        })
        .strict(),
    })
    .strict(),
]);
export type AnnouncementMark = z.infer<typeof markSchema>;
export type AnnouncementImageAttributes = {
  assetId: string;
  width: number;
  align: 'left' | 'center' | 'right';
  caption: string;
  alt: string;
};
export type AnnouncementNode =
  | { type: 'text'; text: string; marks?: AnnouncementMark[] }
  | { type: 'hardBreak' }
  | { type: 'image'; attrs: AnnouncementImageAttributes }
  | {
      type: 'paragraph';
      attrs?: { textAlign?: (typeof announcementAlignments)[number] | null };
      content?: AnnouncementNode[];
    }
  | {
      type: 'heading';
      attrs: { level: 2 | 3; textAlign?: (typeof announcementAlignments)[number] | null };
      content?: AnnouncementNode[];
    }
  | { type: 'bulletList' | 'listItem' | 'blockquote'; content: AnnouncementNode[] }
  | { type: 'orderedList'; attrs?: { start?: number; type?: null }; content: AnnouncementNode[] };
export type AnnouncementBody = {
  schemaVersion: 1;
  doc: { type: 'doc'; content: AnnouncementNode[] };
};
const inline = (node: AnnouncementNode) => node.type === 'text' || node.type === 'hardBreak';
const block = (node: AnnouncementNode) => !inline(node) && node.type !== 'listItem';
const alignment = z
  .object({ textAlign: z.enum(announcementAlignments).nullable().optional() })
  .strict();
const nodeSchema: z.ZodType<AnnouncementNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z
      .object({
        type: z.literal('text'),
        text: z.string().min(1).max(10000),
        marks: z.array(markSchema).max(8).optional(),
      })
      .strict(),
    z.object({ type: z.literal('hardBreak') }).strict(),
    z
      .object({
        type: z.literal('image'),
        attrs: z
          .object({
            assetId: z.uuid(),
            width: z.number().int().min(10).max(100).default(100),
            align: z.enum(['left', 'center', 'right']).default('center'),
            caption: z.string().max(200).default(''),
            alt: z.string().max(200).default(''),
          })
          .strict(),
      })
      .strict(),
    z
      .object({
        type: z.literal('paragraph'),
        attrs: alignment.optional(),
        content: z
          .array(nodeSchema)
          .refine((nodes) => nodes.every(inline))
          .optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal('heading'),
        attrs: alignment.extend({ level: z.union([z.literal(2), z.literal(3)]) }),
        content: z
          .array(nodeSchema)
          .refine((nodes) => nodes.every(inline))
          .optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal('bulletList'),
        content: z
          .array(nodeSchema)
          .min(1)
          .refine((nodes) => nodes.every((n) => n.type === 'listItem')),
      })
      .strict(),
    z
      .object({
        type: z.literal('orderedList'),
        attrs: z
          .object({
            start: z.number().int().min(1).max(1000000).optional(),
            type: z.null().optional(),
          })
          .strict()
          .optional(),
        content: z
          .array(nodeSchema)
          .min(1)
          .refine((nodes) => nodes.every((n) => n.type === 'listItem')),
      })
      .strict(),
    z
      .object({
        type: z.literal('listItem'),
        content: z
          .array(nodeSchema)
          .min(1)
          .refine((nodes) => nodes[0]?.type === 'paragraph' && nodes.every(block)),
      })
      .strict(),
    z
      .object({
        type: z.literal('blockquote'),
        content: z
          .array(nodeSchema)
          .min(1)
          .refine((nodes) => nodes.every(block)),
      })
      .strict(),
  ]),
);

// Bound traversal before recursive parsing, including documents submitted directly to the API.
function boundedDocument(value: unknown, ctx: z.RefinementCtx) {
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let nodes = 0,
    images = 0,
    chars = 0;
  while (pending.length) {
    const item = pending.pop()!;
    if (++nodes > 2002 || item.depth > 14) {
      ctx.addIssue({ code: 'custom', message: '正文结构过于复杂' });
      return;
    }
    if (!item.value || typeof item.value !== 'object') continue;
    const record = item.value as Record<string, unknown>;
    if (record.type === 'image') images++;
    if (record.type === 'text' && typeof record.text === 'string')
      chars += Array.from(record.text).length;
    if (Array.isArray(record.content) && record.content.length > 1000) {
      ctx.addIssue({ code: 'custom', message: '正文结构过于复杂' });
      return;
    }
    if (Array.isArray(record.content))
      for (const child of record.content) pending.push({ value: child, depth: item.depth + 1 });
    if (record.doc) pending.push({ value: record.doc, depth: item.depth + 1 });
  }
  if (images > 20) ctx.addIssue({ code: 'custom', message: '每篇最多20张图片' });
  if (chars > 5000) ctx.addIssue({ code: 'custom', message: '正文文字最多5000字' });
}
const richBodySchema = z
  .unknown()
  .superRefine(boundedDocument)
  .pipe(
    z
      .object({
        schemaVersion: z.literal(1),
        doc: z
          .object({
            type: z.literal('doc'),
            content: z
              .array(nodeSchema)
              .min(1)
              .max(1000)
              .refine((nodes) => nodes.every(block)),
          })
          .strict(),
      })
      .strict(),
  )
  .refine((body) => {
    let meaningful = false;
    visitAnnouncement(body, (node) => {
      if (node.type === 'image' || (node.type === 'text' && node.text.trim())) meaningful = true;
    });
    return meaningful;
  }, '请输入正文或添加图片');

const legacyBodySchema = z
  .array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text: z.string().max(5000) }).strict(),
      z
        .object({
          type: z.literal('image'),
          assetId: z.uuid(),
          caption: z.string().max(200).default(''),
        })
        .strict(),
    ]),
  )
  .min(1)
  .max(100);
type LegacyBlock = z.infer<typeof legacyBodySchema>[number];
export function announcementFromText(text: string): AnnouncementBody {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }],
    },
  };
}
function fromLegacy(blocks: LegacyBlock[]): AnnouncementBody {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      content: blocks.map((block) =>
        block.type === 'text'
          ? announcementFromText(block.text).doc.content[0]!
          : {
              type: 'image',
              attrs: {
                assetId: block.assetId,
                caption: block.caption,
                alt: block.caption,
                width: 100,
                align: 'center',
              },
            },
      ),
    },
  };
}
export const announcementBodySchema = z.preprocess((value) => {
  if (Array.isArray(value)) {
    const parsed = legacyBodySchema.safeParse(value);
    if (parsed.success) return fromLegacy(parsed.data);
  }
  return value;
}, richBodySchema);
export function announcementDocument(body: unknown, text = ''): AnnouncementBody {
  const parsed = announcementBodySchema.safeParse(body);
  return parsed.success ? parsed.data : announcementFromText(text);
}
export function visitAnnouncement(body: AnnouncementBody, visit: (node: AnnouncementNode) => void) {
  const walk = (nodes: AnnouncementNode[]) => {
    for (const node of nodes) {
      visit(node);
      if ('content' in node && node.content) walk(node.content);
    }
  };
  walk(body.doc.content);
}
export function announcementImages(body: AnnouncementBody): AnnouncementImageAttributes[] {
  const images: AnnouncementImageAttributes[] = [];
  visitAnnouncement(body, (node) => {
    if (node.type === 'image') images.push(node.attrs);
  });
  return images;
}
export function announcementText(body: AnnouncementBody) {
  const text = (nodes: AnnouncementNode[]): string =>
    nodes
      .map((node) => {
        if (node.type === 'text') return node.text;
        if (node.type === 'hardBreak') return '\n';
        if (node.type === 'image') return node.attrs.caption;
        return text(node.content ?? []);
      })
      .join(nodes.every(inline) ? '' : '\n');
  return (
    Array.from(
      text(body.doc.content)
        .split('\n')
        .filter((line) => line.trim())
        .join('\n')
        .trim(),
    )
      .slice(0, 5000)
      .join('') || '图片信息'
  );
}
