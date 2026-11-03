import type { GenerationModel, GenerationView } from './generation';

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
    tags: ['菜品', '套餐', '环境'],
    example: '例如：突出菜品与套餐，保留摆盘与餐具',
    refineExample: '例如：让菜品颜色更鲜亮，保留盛器与桌面',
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
    description: '直接描述想法，自由生成图片',
    tags: ['文生图', '参考图'],
    example: '描述你想生成的画面',
    refineExample: '例如：整体色调更暖，构图保持不变',
  },
] as const;
export type VisualScene = (typeof visualScenes)[number]['id'];
export interface VisualConfig {
  name: string;
  description: string;
  prompt: string;
  styles: string[];
  defaultStyle: string;
  defaultModelId: string | null;
}
export interface VisualTemplateView {
  id: string;
  key: string;
  scene: VisualScene;
  versionId: string;
  version: number;
  name: string;
  description: string;
  styles: string[];
  defaultStyle: string;
  defaultModelId: string | null;
  requiresReference: boolean;
}
export interface VisualCatalog {
  templates: VisualTemplateView[];
  models: GenerationModel[];
}
export interface VisualForm {
  templateVersionId: string;
  modelId: string;
  style: string;
  description: string;
  headline: string;
  copy: string;
  size: string;
  materialIds: string[];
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
  sourceOperationRevisionId?: string | null;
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
export interface AdminVisualTemplate {
  id: string;
  key: string;
  scene: VisualScene;
  enabled: boolean;
  sort: number;
  revision: number;
  draft: VisualConfig | null;
  versions: { id: string; version: number; config: VisualConfig; createdAt: string }[];
}
