import { z } from 'zod';
import { REFERENCE_MAX_FILES } from './references';
import type { GenerationModel, GenerationView } from './generation';

export const otaScenes = [
  { id: 'review', name: '差评管理', description: '公开回复、申诉建议与证据清单' },
  { id: 'incident', name: '异常行为报备', description: '客观整理事件、分类与备案话术' },
  { id: 'campaign', name: 'OTA 活动分析', description: '评估活动条件、让利与单晚贡献' },
  { id: 'listing', name: '详情页长图', description: '三套风格、酒店实景与可编辑文案' },
] as const;
export const otaSceneSchema = z.enum(['review', 'incident', 'campaign', 'listing']);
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
const text = (max: number) => z.string().trim().max(max);
const ids = (max: number) =>
  z
    .array(z.uuid())
    .max(max)
    .refine((v) => new Set(v).size === v.length, '图片不能重复');
export const listingSchema = z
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
            title: text(25).min(1),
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
export type ListingForm = z.infer<typeof listingSchema>;
export function listingMaterialIds(form: ListingForm) {
  return [
    ...new Set([
      ...(form.heroId ? [form.heroId] : []),
      ...form.galleryIds,
      ...form.sections.flatMap((s) => s.materialIds),
    ]),
  ];
}
export const otaMoneySchema = z
  .string()
  .trim()
  .regex(/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/, '金额必须非负，最多两位小数');
const validMoney = (value: string) => /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(value);
export const campaignSchema = z
  .object({
    price: otaMoneySchema,
    discount: otaMoneySchema,
    cost: otaMoneySchema,
    commission: otaMoneySchema.refine(
      (v) => !validMoney(v) || parseMinor(v) <= 10000n,
      '佣金不能超过100%',
    ),
  })
  .strict()
  .refine(
    (v) =>
      !validMoney(v.discount) ||
      !validMoney(v.price) ||
      parseMinor(v.discount) <= parseMinor(v.price),
    '酒店直减不能超过原价',
  );
export type CampaignInput = z.infer<typeof campaignSchema>;
export function parseMinor(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'));
}
export function formatMinor(value: bigint) {
  const n = value < 0n ? -value : value;
  return (
    (value < 0n ? '-' : '') + (n / 100n).toString() + '.' + (n % 100n).toString().padStart(2, '0')
  );
}
export function calculateCampaign(input: CampaignInput) {
  const q = campaignSchema.parse(input),
    sale = parseMinor(q.price) - parseMinor(q.discount);
  const fee = (sale * parseMinor(q.commission) + 5000n) / 10000n;
  return {
    sale: formatMinor(sale),
    commission: formatMinor(fee),
    receipt: formatMinor(sale - fee),
    contribution: formatMinor(sale - fee - parseMinor(q.cost)),
    basis: '先减酒店承担的直减，再按成交价计佣；佣金四舍五入到分，不含补贴、固定成本和额外服务费。',
  };
}
export const otaFormSchema = z
  .object({
    templateVersionId: z.uuid(),
    modelId: z.uuid().optional(),
    platform: otaPlatformSchema.default('ctrip'),
    context: text(2200).default(''),
    materialIds: ids(REFERENCE_MAX_FILES).default([]),
    campaign: campaignSchema.optional(),
    listing: listingSchema.optional(),
  })
  .strict();
export type OtaForm = z.infer<typeof otaFormSchema>;
export const otaOutputSchema = z
  .object({
    publicReply: text(3500).default(''),
    appealStatus: z.enum(['建议申诉', '暂不建议申诉', '待核实']).default('待核实'),
    basis: text(2200).default(''),
    category: text(100).default(''),
    appealContent: text(3500).default(''),
    evidence: z.array(text(300)).max(15).default([]),
    reportScript: text(3500).default(''),
    summary: text(3500).default(''),
    risks: z.array(text(300)).max(15).default([]),
    listing: listingSchema.optional(),
  })
  .strict();
export type OtaOutput = z.infer<typeof otaOutputSchema>;
export const otaConfigSchema = z
  .object({
    name: text(40).min(1),
    description: text(200),
    prompt: text(1800).min(1),
    defaultModelId: z.uuid().nullable().default(null),
    styles: z
      .array(z.enum(['business', 'couple', 'fashion']))
      .min(1)
      .max(3)
      .default(['business', 'couple', 'fashion']),
  })
  .strict();
export type OtaConfig = z.infer<typeof otaConfigSchema>;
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
    guidance: text(3000).default(''),
    assetIds: ids(3).default([]),
    categories: z
      .array(text(80).min(1))
      .max(40)
      .refine((v) => new Set(v).size === v.length)
      .default([]),
  })
  .strict()
  .refine(
    (v) => !v.effectiveFrom || !v.effectiveUntil || v.effectiveFrom <= v.effectiveUntil,
    '失效日期不能早于生效日期',
  );
export type OtaRuleConfig = z.infer<typeof otaRuleConfigSchema>;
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
  versions: { id: string; version: number; config: OtaRuleConfig; createdAt: string }[];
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
  template: OtaTemplate;
  rules: PublishedOtaRule[];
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
}
export interface OtaCatalog {
  templates: OtaTemplate[];
  models: GenerationModel[];
  rules: PublishedOtaRule[];
}
