export const CUSTOMER_SUPPORT_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const CUSTOMER_SUPPORT_DESCRIPTION_MAX_LENGTH = 500;
export const USAGE_GUIDE_URL_MAX_LENGTH = 2048;

export interface UsageGuideView {
  guideRevision: number;
  guideUrl: string;
  guideEnabled: boolean;
}

export interface CustomerSupportView extends UsageGuideView {
  revision: number;
  description: string;
  enabled: boolean;
}
