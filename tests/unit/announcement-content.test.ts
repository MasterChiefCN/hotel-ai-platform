import { describe, expect, it } from 'vitest';
import {
  announcementBodySchema,
  announcementDocument,
  announcementFromText,
  announcementImages,
  announcementText,
  type AnnouncementNode,
} from '../../packages/contracts/src/announcements';
const id = '00000000-0000-4000-8000-000000000001';
const image: AnnouncementNode = {
  type: 'image',
  attrs: { assetId: id, width: 75, align: 'left', alt: '客房', caption: '图片说明' },
};
const wrap = (content: unknown[]) => ({ schemaVersion: 1, doc: { type: 'doc', content } });

describe('统一公告正文协议', () => {
  it('旧纯文本和图文转换保留顺序、换行和文件引用，摘要可用于搜索', () => {
    expect(announcementText(announcementFromText('原文\n第二行'))).toBe('原文\n第二行');
    const body = announcementDocument([
      { type: 'text', text: '原文\n第二行' },
      { type: 'image', assetId: id, caption: '图片说明' },
    ]);
    expect(body.doc.content.map((node) => node.type)).toEqual(['paragraph', 'image']);
    expect(announcementImages(body)).toMatchObject([
      { assetId: id, caption: '图片说明', width: 100 },
    ]);
    expect(announcementText(body)).toBe('原文\n第二行\n图片说明');
    expect(announcementDocument(null, '兼容正文')).toEqual(announcementFromText('兼容正文'));
  });
  it('保留标题、链接、颜色、列表、引用和嵌套图片，图片不是外部URL', () => {
    const paragraph = {
      type: 'paragraph',
      attrs: { textAlign: 'center' },
      content: [
        {
          type: 'text',
          text: '链接',
          marks: [
            { type: 'bold' },
            { type: 'italic' },
            { type: 'underline' },
            { type: 'strike' },
            { type: 'textStyle', attrs: { color: '#2563eb' } },
            { type: 'link', attrs: { href: 'https://example.com' } },
          ],
        },
      ],
    };
    const body = announcementBodySchema.parse(
      wrap([
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '标题' }] },
        { type: 'blockquote', content: [paragraph, image] },
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [{ type: 'listItem', content: [paragraph] }],
        },
      ]),
    );
    expect(announcementImages(body)).toEqual([image.attrs]);
    expect(announcementText(body)).toBe('标题\n链接\n图片说明\n链接');
  });
  it('拒绝危险链接、HTML、任意样式、未知属性和越界图片设置', () => {
    const invalid = [
      wrap([{ type: 'html', html: '<script>' }]),
      wrap([{ ...image, attrs: { ...image.attrs, src: 'https://external/image.png' } }]),
      wrap([{ ...image, attrs: { ...image.attrs, width: 101 } }]),
      wrap([{ ...image, attrs: { ...image.attrs, align: 'fixed' } }]),
      ...['javascript:alert(1)', 'data:text/html,x', '//example.com', 'https://example.com/\n'].map(
        (href) =>
          wrap([
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '链接', marks: [{ type: 'link', attrs: { href } }] }],
            },
          ]),
      ),
      wrap([
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: '样式',
              marks: [{ type: 'textStyle', attrs: { color: 'url(javascript:alert(1))' } }],
            },
          ],
        },
      ]),
      wrap([{ type: 'paragraph', content: [image] }]),
      wrap([{ type: 'listItem', content: [] }]),
    ];
    for (const body of invalid) expect(announcementBodySchema.safeParse(body).success).toBe(false);
  });
  it('限制正文大小、图片总数和嵌套深度，允许纯图片和空段落搭配', () => {
    expect(announcementBodySchema.safeParse(wrap([image, { type: 'paragraph' }])).success).toBe(
      true,
    );
    expect(announcementBodySchema.safeParse(announcementFromText(' ')).success).toBe(false);
    expect(announcementBodySchema.safeParse(announcementFromText('🏨'.repeat(5000))).success).toBe(
      true,
    );
    expect(announcementBodySchema.safeParse(announcementFromText('字'.repeat(5000))).success).toBe(
      true,
    );
    expect(announcementBodySchema.safeParse(announcementFromText('字'.repeat(5001))).success).toBe(
      false,
    );
    expect(announcementBodySchema.safeParse(wrap(Array(20).fill(image))).success).toBe(true);
    expect(announcementBodySchema.safeParse(wrap(Array(21).fill(image))).success).toBe(false);
    expect(
      announcementBodySchema.safeParse(
        wrap([
          {
            type: 'paragraph',
            content: Array.from({ length: 1001 }, () => ({ type: 'text', text: '字' })),
          },
        ]),
      ).success,
    ).toBe(false);
    let deep: unknown = image;
    for (let i = 0; i < 20; i++) deep = { type: 'blockquote', content: [deep] };
    expect(announcementBodySchema.safeParse(wrap([deep])).success).toBe(false);
    expect(
      announcementText(
        announcementBodySchema.parse(wrap([{ ...image, attrs: { ...image.attrs, caption: '' } }])),
      ),
    ).toBe('图片信息');
  });
});
