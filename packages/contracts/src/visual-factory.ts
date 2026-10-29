import type { GenerationModel, GenerationView } from './generation';

export const visualScenes = [
  {
    id: 'room',
    name: '客房与空间',
    description: '优化客房、大堂与门头实景',
    tags: ['客房', '大堂', '门头'],
  },
  {
    id: 'food',
    name: '餐饮美食',
    description: '让菜品与套餐更有吸引力',
    tags: ['菜品', '套餐', '环境'],
  },
  {
    id: 'promo',
    name: '营销宣传',
    description: '制作活动、节日与品牌图片',
    tags: ['活动', '节日', '品牌'],
  },
  {
    id: 'free',
    name: '自由创作',
    description: '直接描述想法，自由生成图片',
    tags: ['文生图', '参考图'],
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
