import type { GenerationCapabilities, GenerationView } from './generation';
import type { VideoTaskView } from './video-tools';

export const visualScenes = [
  {
    id: 'room',
    name: '客房与空间',
    description: '优化客房、大堂与门头实景',
    tags: ['客房', '大堂', '门头'],
    example: '例如：改善采光，保留原有布局与细节',
    refineExample: '例如：让光线更柔和，保留家具与布局',
  },
  {
    id: 'food',
    name: '餐饮美食',
    description: '让菜品与套餐更有吸引力',
    tags: ['餐品', '环境'],
    example: '例如：更换菜品背景，保留食材与份量',
    refineExample: '例如：让光线更自然，保留未要求修改的细节',
  },
  {
    id: 'promo',
    name: '营销宣传',
    description: '制作活动、节日与品牌图片',
    tags: ['活动', '节日', '品牌'],
    example: '例如：周末双人度假套餐活动',
    refineExample: '例如：标题更醒目，保留主体与配色',
  },
  {
    id: 'free',
    name: '自由创作',
    description: '建立自己的创作卡片，随时复用',
    tags: ['自定义卡片', '仅自己可见'],
    example: '描述你想生成的画面',
    refineExample: '例如：整体色调更暖，构图保持不变',
  },
] as const;
export const visualPlatformScenes = visualScenes.filter((scene) => scene.id !== 'free');
export type VisualScene = (typeof visualScenes)[number]['id'];
/** 卡片所属板块；后台留空就按场景分组，前台与后台都走这一个回落，不各写一份。 */
export function visualCategoryName(scene: VisualScene, category?: string | null) {
  return category?.trim() || visualScenes.find((s) => s.id === scene)!.name;
}
export type VisualOption = {
  id: string;
  label: string;
  prompt: string;
};
export const maxVisualOptions = 20;
export type VisualOptionChoice = Pick<VisualOption, 'id' | 'label'>;
export interface VisualConfig {
  name: string;
  description: string;
  prompt: string;
  /** Legacy snapshots only; no longer displayed or sent to the model. */
  styles?: string[];
  defaultStyle?: string;
  defaultModelId: string | null;
  category?: string;
  referenceMode?: 'primary' | 'compose' | 'tableware';
  allowBatch?: boolean;
  creditsPerImage?: string;
  options?: VisualOption[];
}
export function visualReferenceMinimum(
  scene: VisualScene,
  config: VisualConfig,
  refinement = false,
) {
  if (refinement) return 1;
  return config.referenceMode === 'compose' ? 2 : scene === 'room' || scene === 'food' ? 1 : 0;
}
export interface VisualTemplateView {
  id: string;
  key: string;
  scene: VisualScene;
  category: string;
  versionId: string;
  freePriceVersionId?: string | null;
  version: number;
  name: string;
  description: string;
  /** 当前卡片启用的用户声明，仅在模板目录中返回。 */
  disclaimer?: string;
  /** Legacy snapshots only; no longer displayed or sent to the model. */
  styles?: string[];
  defaultStyle?: string;
  defaultModelId: string | null;
  referenceMode?: VisualConfig['referenceMode'];
  allowBatch?: boolean;
  creditsPerImage?: string;
  options?: VisualOptionChoice[];
  requiresReference: boolean;
  minReferenceImages?: number;
  /** 后台换上的卡面图签名地址；只有前台卡片墙用，没有上传时前端回落到仓库内置图。 */
  coverBeforeUrl?: string | null;
  coverAfterUrl?: string | null;
}
/** 未指定动作卡的配图使用中性模板，不能由营销卡片排序决定用途。 */
export function visualFreeTemplate(templates: readonly VisualTemplateView[]) {
  return templates.find((t) => t.key === 'free-general' && t.scene === 'free');
}
export interface VisualCatalog {
  templates: VisualTemplateView[];
  generation: GenerationCapabilities | null;
}
export interface VisualForm {
  templateVersionId: string;
  freePriceVersionId?: string | null;
  modelId?: string;
  style?: string;
  selectedOptionIds?: string[];
  description: string;
  headline: string;
  copy: string;
  size: string;
  materialIds: string[];
  /** Only the dish inputs become batch items; this optional reference is shared. */
  tablewareMaterialId?: string;
  instruction: string;
}
export interface VisualRevisionView {
  id: string;
  parentId: string | null;
  sequence: number;
  template: VisualTemplateView;
  form: VisualForm;
  generation: GenerationView;
  thumbnailUrl: string | null;
}
export interface VisualCreationView {
  id: string;
  title: string;
  scene: VisualScene;
  updatedAt: string;
  revisions: VisualRevisionView[];
}
export interface VisualCreationSummary {
  id: string;
  title: string;
  scene: VisualScene;
  updatedAt: string;
  versionCount: number;
  status: GenerationView['status'];
  thumbnailUrl: string | null;
}
export interface VisualCreationPage {
  items: VisualCreationSummary[];
  page: number;
  total: number;
}
export const visualHistoryPageSize = 12;
export const visualVideoScene = { id: 'video', name: '视频生成' } as const;

export interface VisualVideoHistorySummary
  extends
    Omit<VisualCreationSummary, 'scene' | 'versionCount'>,
    Pick<VideoTaskView, 'tool' | 'duration' | 'ratio'> {
  scene: typeof visualVideoScene.id;
  thumbnailPending?: boolean;
}

export type VisualHistoryItem = VisualCreationSummary | VisualVideoHistorySummary;

export interface VisualHistoryPage extends Omit<VisualCreationPage, 'items'> {
  items: VisualHistoryItem[];
}

export const visualCoverSlots = ['before', 'after'] as const;
export type VisualCoverSlot = (typeof visualCoverSlots)[number];
export const visualDisclaimerMaxLength = 4000;
export interface VisualDisclaimer {
  enabled: boolean;
  text: string;
}

/** 后台列表优先使用已发布配置，未发布的卡片使用草稿。 */
export function visualDisplayConfig(template: Pick<AdminVisualTemplate, 'published' | 'draft'>) {
  return template.published ?? template.draft;
}
export interface AdminVisualTemplate {
  id: string;
  key: string;
  scene: VisualScene;
  enabled: boolean;
  sort: number;
  revision: number;
  draft: VisualConfig | null;
  published: VisualConfig | null;
  /** 卡面图当前用的是后台上传的还是内置默认图；换图即时生效，不进版本。 */
  covers: Record<VisualCoverSlot, string | null>;
  disclaimer: VisualDisclaimer;
}

export interface VisualSavedCard {
  id: string;
  name: string;
  revision: number;
  form: VisualForm;
  available: boolean;
  createdAt: string;
}

/** 已由细分动作卡替代的旧通用模板，只保留历史引用。 */
export const retiredVisualTemplateKeys = [
  'room-guest',
  'room-lobby',
  'room-facade',
  'food-dish',
  'food-meal',
  'food-space',
  'promo-activity',
  'promo-festival',
  'promo-brand',
];

export interface VisualBatchView {
  id: string;
  createdAt: string;
  template: VisualTemplateView;
  form: VisualForm;
  items: {
    id: string;
    position: number;
    materialId: string;
    creationId: string | null;
    status: 'QUEUED' | GenerationView['status'];
    error: string | null;
    thumbnailUrl: string | null;
    charged: string;
  }[];
}

export interface VisualBatchSummary {
  id: string;
  name: string;
  createdAt: string;
  itemCount: number;
}

export interface VisualFreePricing {
  revision: number;
  versionId: string | null;
  creditsPerImage: string | null;
}
