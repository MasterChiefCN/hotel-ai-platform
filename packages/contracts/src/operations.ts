import { z } from 'zod';
import type { GenerationModel, GenerationView } from './generation';

export const operationScenes = [
  {
    id: 'marketing',
    name: '营销活动',
    description: '节日、周末与本地活动',
    detail: '主题方案 · 推广节奏 · 执行清单',
  },
  {
    id: 'xiaohongshu',
    name: '小红书文案',
    description: '围绕真实卖点做种草',
    detail: '标题 · 正文 · 话题 · 配图建议',
  },
  {
    id: 'video',
    name: '短视频脚本',
    description: '让内容更适合拍摄',
    detail: '开场钩子 · 口播 · 拍摄分镜',
  },
  {
    id: 'private',
    name: '私域社群',
    description: '与会员和老客保持联系',
    detail: '朋友圈 · 社群 · 老客激活',
  },
  {
    id: 'live',
    name: '直播话术',
    description: '把房型和套餐讲清楚',
    detail: '开场 · 卖点 · 互动 · 收尾',
  },
  {
    id: 'free',
    name: '自由文案',
    description: '从你的需求直接开始',
    detail: '品牌介绍 · 服务说明 · 日常内容',
  },
] as const;
export type OperationScene = (typeof operationScenes)[number]['id'];
export const operationFieldLabels = {
  topic: '创作主题',
  product: '已有产品与权益',
  audience: '目标客群',
  period: '活动时间',
  goal: '活动目标',
  budget: '活动执行预算（可选）',
  source: '选题摘要与来源',
  requirements: '补充要求',
} as const;
export type OperationFieldKey = keyof typeof operationFieldLabels;
export interface OperationField {
  key: OperationFieldKey;
  label: string;
  required: boolean;
}
export interface OperationConfig {
  name: string;
  description: string;
  prompt: string;
  fields: OperationField[];
  sections: string[];
  styles: string[];
  defaultStyle: string;
  defaultModelId: string | null;
}
export interface OperationTemplate extends Omit<OperationConfig, 'prompt'> {
  id: string;
  scene: OperationScene;
  versionId: string;
  version: number;
}
export function validOperationDate(month: number, day: number, year = 2000) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
const nodeDatePoint = z
  .object({ month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31) })
  .strict()
  .refine((p) => validOperationDate(p.month, p.day));
/** 节点的日期规则：公历用 month/day 两列，其余都存进 rule，具体日期由后端按当前年份换算。 */
export const nodeRuleSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('lunar'),
      month: z.number().int().min(1).max(12),
      day: z.number().int().min(1).max(30),
    })
    .strict(),
  z
    .object({
      type: z.literal('term'),
      month: z.number().int().min(1).max(12),
      startDay: z.number().int().min(1).max(31),
      endDay: z.number().int().min(1).max(31),
      term: z.string().min(1).max(8),
    })
    .strict()
    .refine((r) => r.startDay <= r.endDay && validOperationDate(r.month, r.endDay)),
  z
    .object({
      type: z.literal('weekday'),
      month: z.number().int().min(1).max(12),
      week: z.number().int().min(1).max(5),
      weekday: z.number().int().min(0).max(6),
    })
    .strict(),
  z.object({ type: z.literal('range'), from: nodeDatePoint, to: nodeDatePoint }).strict(),
]);
export type OperationNodeRule = z.infer<typeof nodeRuleSchema>;
export interface OperationNodeDate {
  month: number;
  day: number;
  daysFromToday: number;
  active: boolean;
  endMonth: number | null;
  endDay: number | null;
}
export interface OperationNode {
  id: string;
  name: string;
  description: string;
  month: number | null;
  day: number | null;
  rule: OperationNodeRule | null;
  brief: string | null;
  date: OperationNodeDate | null;
  enabled: boolean;
  sort: number;
  revision: number;
}
const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
/** 一行规则说明，给后台和前端复用；公历与无日期节点返回空串。 */
export function operationNodeRuleLabel(rule: OperationNodeRule | null): string {
  if (!rule) return '';
  if (rule.type === 'lunar') return `农历 ${rule.month}月${rule.day}日`;
  if (rule.type === 'term') return `${rule.term}（${rule.month}月${rule.startDay}日起）`;
  if (rule.type === 'weekday')
    return `${rule.month}月第${rule.week}个周${weekdayNames[rule.weekday]}`;
  return `${rule.from.month}月${rule.from.day}日 – ${rule.to.month}月${rule.to.day}日`;
}
export interface OperationsCatalog {
  templates: OperationTemplate[];
  models: GenerationModel[];
  nodes: OperationNode[];
}
export interface OperationForm {
  sourceOtaRevisionId?: string;
  templateVersionId: string;
  modelId: string;
  facts: string;
  style: string;
  length: string;
  platform: string;
  duration: string;
  values: Partial<Record<OperationFieldKey, string>>;
  materialIds: string[];
}
export interface OperationOutput {
  title: string;
  sections: { heading: string; body: string }[];
  timeline: { timing: string; action: string }[];
  shots: { duration: string; visual: string; narration: string; advice: string }[];
  imageSuggestions: string[];
}
export interface OperationRevision {
  id: string;
  sequence: number;
  parentId: string | null;
  source: 'AI' | 'EDIT';
  action: 'generate' | 'refine' | 'storyboard' | 'edit';
  instruction: string;
  createdAt: string;
  template: OperationTemplate;
  form: OperationForm;
  generation: GenerationView | null;
  output: OperationOutput | null;
  rawText: string;
  formatError: boolean;
}
export interface OperationCreation {
  id: string;
  title: string;
  scene: OperationScene;
  updatedAt: string;
  revisions: OperationRevision[];
}
export interface OperationSummary {
  id: string;
  title: string;
  scene: OperationScene;
  updatedAt: string;
  versionCount: number;
  status: GenerationView['status'];
}
export interface OperationPage {
  items: OperationSummary[];
  total: number;
  page: number;
}
export interface OperationsProfile {
  facts: string;
  revision: number;
}
export interface AdminOperationTemplate {
  id: string;
  scene: OperationScene;
  enabled: boolean;
  sort: number;
  revision: number;
  draft: OperationConfig | null;
  versions: { id: string; version: number; config: OperationConfig; createdAt: string }[];
}
export interface OperationBrief {
  revisionId: string;
  title: string;
  description: string;
  materialIds: string[];
}
export function operationText(output: OperationOutput, markdown = false): string {
  const heading = (s: string, level = 2) => (markdown ? '#'.repeat(level) + ' ' + s : s);
  return [
    heading(output.title, 1),
    ...output.sections.map((s) => heading(s.heading) + '\n\n' + s.body),
    ...(output.timeline.length
      ? [heading('推广节奏'), ...output.timeline.map((r) => r.timing + '：' + r.action)]
      : []),
    ...(output.shots.length
      ? [
          heading('拍摄分镜'),
          ...output.shots.map(
            (r, i) =>
              `${i + 1}. ${r.duration}\n画面：${r.visual}\n口播：${r.narration}\n拍摄建议：${r.advice}`,
          ),
        ]
      : []),
    ...(output.imageSuggestions.length
      ? [heading('配图建议'), ...output.imageSuggestions.map((s, i) => `${i + 1}. ${s}`)]
      : []),
  ].join('\n\n');
}
