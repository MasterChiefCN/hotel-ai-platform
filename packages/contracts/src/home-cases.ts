export const HOME_CASE_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
export const HOME_CASE_IMAGE_TYPES = 'image/jpeg,image/png,image/webp';

export interface HomeCaseView {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
}

export interface AdminHomeCaseView extends HomeCaseView {
  sortOrder: number;
  revision: number;
}
