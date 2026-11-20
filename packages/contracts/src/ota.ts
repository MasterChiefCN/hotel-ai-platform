import { z } from 'zod';
import { REFERENCE_MAX_FILES } from './references';
import type { GenerationCapabilities, GenerationView } from './generation';

export const otaScenes = [
  { id: 'review', name: '差评管理', description: '公开回复、申诉建议与证据清单' },
  { id: 'incident', name: '异常行为报备', description: '客观整理事件、分类与备案话术' },
  { id: 'listing', name: '详情页长图', description: '三套风格、酒店实景与可编辑文案' },
] as const;
export const otaSceneSchema = z.enum(['review', 'incident', 'listing']);
export type OtaScene = z.infer<typeof otaSceneSchema>;
export const otaPlatforms = {
  ctrip: '携程',
  meituan: '美团',
  feizhu: '飞猪',
  douyin: '抖音',
} as const;
export const otaPlatformSchema = z.enum(['ctrip', 'meituan', 'feizhu', 'douyin']);
export const listingSections = {
  accommodation: '酒店住宿',
  dining: '酒店餐饮',
  leisure: '酒店玩乐',
  meetings: '会议宴会',
  family: '亲子活动',
  features: '特色展示',
} as const;
export const listingSectionSchema = z.enum([
  'accommodation',
  'dining',
  'leisure',
  'meetings',
  'family',
  'features',
]);
export const listingOptimizationFieldSchema = z.enum([
  'title',
  'description',
  ...listingSectionSchema.options,
]);
export type ListingOptimizationField = z.infer<typeof listingOptimizationFieldSchema>;
const text = (max: number) => z.string().trim().max(max);
const ids = (max: number) =>
  z
    .array(z.uuid())
    .max(max)
    .refine((v) => new Set(v).size === v.length, '图片不能重复');
export const listingAnalysisSchema = z
  .object({
    style: z.enum(['business', 'couple', 'fashion']).default('business'),
    title: text(25).min(1),
    description: text(110).min(1),
    heroId: z.uuid().nullable().default(null),
    galleryIds: ids(3).default([]),
    sections: z
      .array(
        z
          .object({
            type: listingSectionSchema,
            title: text(25),
            description: text(110),
            highlights: z.array(text(16).min(1)).max(3).default([]),
            materialIds: ids(3).default([]),
          })
          .strict(),
      )
      .max(6)
      .refine((v) => new Set(v.map((s) => s.type)).size === v.length, '正文模块不能重复')
      .default([]),
  })
  .strict();
export const listingSchema = listingAnalysisSchema.refine(
  (listing) => listing.sections.every((section) => section.title.length > 0),
  { path: ['sections'], message: '请填写已启用模块的标题' },
);
export type ListingForm = z.infer<typeof listingAnalysisSchema>;
export function listingMaterialIds(form: ListingForm) {
  return [
    ...new Set([
      ...(form.heroId ? [form.heroId] : []),
      ...form.galleryIds,
      ...form.sections.flatMap((s) => s.materialIds),
    ]),
  ];
}
export const otaFormSchema = z
  .object({
    templateVersionId: z.uuid(),
    modelId: z.uuid().optional(),
    platform: otaPlatformSchema.default('ctrip'),
    context: z.string().trim().default(''),
    materialIds: ids(REFERENCE_MAX_FILES).default([]),
    listing: listingAnalysisSchema.optional(),
  })
  .strict();
export type OtaForm = z.infer<typeof otaFormSchema>;
export function listingOptimizationForm(form: OtaForm, field?: ListingOptimizationField | null) {
  if (!field || !form.listing) return form;
  const listing =
    field === 'title' || field === 'description'
      ? { ...form.listing, sections: [] }
      : {
          ...form.listing,
          heroId: null,
          galleryIds: [],
          sections: form.listing.sections.filter((section) => section.type === field),
        };
  const allowed = new Set(listingMaterialIds(listing));
  return { ...form, listing, materialIds: form.materialIds.filter((id) => allowed.has(id)) };
}
// Apply text to the current editor, preserving its photos, style and other modules.
export function applyListingOptimization(
  current: ListingForm,
  optimized: ListingForm,
  field?: ListingOptimizationField | null,
): ListingForm {
  return {
    ...current,
    title: !field || field === 'title' ? optimized.title : current.title,
    description: !field || field === 'description' ? optimized.description : current.description,
    sections: current.sections.map((section) => {
      if (field && field !== section.type) return section;
      const advice = optimized.sections.find((item) => item.type === section.type);
      return advice
        ? {
            ...section,
            title: advice.title,
            description: advice.description,
            highlights: [...advice.highlights],
          }
        : section;
    }),
  };
}
export const otaOutputSchema = z
  .object({
    publicReply: z.string().trim().default(''),
    appealStatus: z.enum(['建议申诉', '暂不建议申诉']).optional(),
    basis: z.string().trim().default(''),
    category: text(100).default(''),
    appealContent: z.string().trim().default(''),
    evidence: z.array(text(300)).max(15).default([]),
    reportScript: z.string().trim().default(''),
    summary: z.string().trim().default(''),
    risks: z.array(text(300)).max(15).default([]),
    listing: listingAnalysisSchema.optional(),
  })
  .strict();
export type OtaOutput = z.infer<typeof otaOutputSchema>;
export const otaConfigSchema = z
  .object({
    name: text(40).min(1),
    description: text(200),
    prompt: z.string().trim().min(1),
    defaultModelId: z.uuid().nullable().default(null),
    styles: z
      .array(z.enum(['business', 'couple', 'fashion']))
      .min(1)
      .max(3)
      .default(['business', 'couple', 'fashion']),
  })
  .strict();
export type OtaConfig = z.infer<typeof otaConfigSchema>;
export const otaRuleExampleSchema = z
  .object({
    id: text(30).min(1),
    input: text(500).min(1),
    category: text(100).min(1),
    guidance: text(1000).min(1),
  })
  .strict();
export type OtaRuleExample = z.infer<typeof otaRuleExampleSchema>;
export const otaRuleConfigSchema = z
  .object({
    title: text(100).min(1),
    sourceUrl: z
      .union([z.literal(''), z.url().refine((v) => v.startsWith('https://'), '来源使用HTTPS链接')])
      .default(''),
    publishedDate: z.iso.date().nullable().default(null),
    effectiveFrom: z.iso.date().nullable().default(null),
    effectiveUntil: z.iso.date().nullable().default(null),
    content: text(6000).min(1),
    assetIds: ids(3).default([]),
    categories: z
      .array(text(80).min(1))
      .max(40)
      .refine((v) => new Set(v).size === v.length)
      .default([]),
    examples: z
      .array(otaRuleExampleSchema)
      .max(50)
      .refine((v) => new Set(v.map((e) => e.id)).size === v.length, '案例编号不能重复')
      .default([]),
  })
  .strict()
  .refine(
    (v) => !v.effectiveFrom || !v.effectiveUntil || v.effectiveFrom <= v.effectiveUntil,
    '失效日期不能早于生效日期',
  );
export type OtaRuleConfig = z.infer<typeof otaRuleConfigSchema>;
// 旧发布快照不可改写；读取时忽略已移除的解读字段，新写入仍使用严格 schema。
export function readOtaRuleConfig(value: unknown): OtaRuleConfig {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const { guidance, ...config } = value as Record<string, unknown>;
    void guidance;
    return otaRuleConfigSchema.parse(config);
  }
  return otaRuleConfigSchema.parse(value);
}
export interface OtaTemplate {
  id: string;
  scene: OtaScene;
  versionId: string;
  version: number;
  config: Omit<OtaConfig, 'prompt'>;
}
export interface AdminOtaTemplate {
  id: string;
  scene: OtaScene;
  enabled: boolean;
  revision: number;
  draft: OtaConfig | null;
  versions: { id: string; version: number; config: OtaConfig; createdAt: string }[];
}
export interface OtaRuleView {
  id: string;
  platform: keyof typeof otaPlatforms;
  kind: 'NEWS' | 'APPEAL' | 'INCIDENT';
  enabled: boolean;
  revision: number;
  draft: OtaRuleConfig | null;
  currentVersionId: string | null;
  published: OtaRuleConfig | null;
}
export interface PublishedOtaRule {
  id: string;
  versionId: string;
  version: number;
  platform: keyof typeof otaPlatforms;
  kind: string;
  config: OtaRuleConfig;
}
export interface OtaRenderView {
  id: string;
  status: string;
  format: 'jpg' | 'png';
  materialId: string | null;
  errorCode: string | null;
  createdAt: string;
}
export interface OtaRevision {
  id: string;
  sequence: number;
  source: string;
  parentId: string | null;
  form: OtaForm;
  output: OtaOutput | null;
  rawText: string;
  formatError: boolean;
  instruction: string;
  field: ListingOptimizationField | null;
  template: OtaTemplate;
  generation: GenerationView | null;
  renders: OtaRenderView[];
  createdAt: string;
}
export interface OtaCreation {
  id: string;
  scene: OtaScene;
  title: string;
  updatedAt: string;
  revisions: OtaRevision[];
}
export interface OtaPage {
  page: number;
  total: number;
  items: { id: string; title: string; scene: OtaScene; updatedAt: string; versionCount: number }[];
  sceneCounts?: Record<OtaScene, number>;
  totalAll?: number;
}
export interface OtaCatalog {
  templates: OtaTemplate[];
  generation: GenerationCapabilities | null;
}
