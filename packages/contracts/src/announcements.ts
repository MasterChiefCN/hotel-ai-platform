import { z } from 'zod';
import { otaPlatforms } from './ota';
import type { AnnouncementBody } from './announcement-content';
export * from './announcement-content';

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
  body: AnnouncementBody | null;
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
