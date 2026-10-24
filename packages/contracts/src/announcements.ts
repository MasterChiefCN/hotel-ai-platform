export interface AnnouncementView {
  id: string;
  title: string;
  content: string;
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
