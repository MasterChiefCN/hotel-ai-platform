import { z } from 'zod';
import { otaPlatforms } from './ota';

export const announcementBodySchema = z
  .array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text: z.string().max(5000) }).strict(),
      z
        .object({
          type: z.literal('image'),
          assetId: z.uuid(),
          caption: z.string().trim().max(200).default(''),
        })
        .strict(),
    ]),
  )
  .min(1)
  .max(100)
  .refine(
    (blocks) => blocks.some((b) => b.type === 'image' || b.text.trim()),
    '请输入正文或添加图片',
  )
  .refine((blocks) => blocks.filter((b) => b.type === 'image').length <= 20, '每篇最多20张图片')
  .refine(
    (blocks) => blocks.reduce((n, b) => n + (b.type === 'text' ? b.text.length : 0), 0) <= 5000,
    '正文文字最多5000字',
  );
export type AnnouncementBlock = z.infer<typeof announcementBodySchema>[number];
export function announcementText(blocks: AnnouncementBlock[]) {
  return (
    blocks
      .map((b) => (b.type === 'text' ? b.text : b.caption))
      .filter((text) => text.trim())
      .join('\n')
      .trim()
      .slice(0, 5000) || '图片信息'
  );
}

export const announcementChannelSchema = z.enum(['SYSTEM', 'OTA']);
export type AnnouncementChannel = z.infer<typeof announcementChannelSchema>;
export const otaInformationPlatformSchema = z.enum(['all', 'ctrip', 'meituan', 'feizhu', 'douyin']);
export const otaInformationPlatforms = { all: '通用', ...otaPlatforms };
export type OtaInformationPlatform = z.infer<typeof otaInformationPlatformSchema>;

export interface AnnouncementView {
  id: string;
  channel: AnnouncementChannel;
  platform: OtaInformationPlatform | null;
  sourceName: string | null;
  sourceUrl: string | null;
  title: string;
  content: string;
  body: AnnouncementBlock[] | null;
  published: boolean;
  pinned: boolean;
  startsAt: string | null;
  endsAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnnouncementPage {
  items: AnnouncementView[];
  total: number;
  page: number;
}
