import { z } from 'zod';
import { listingSchema, otaPlatformSchema, otaSceneSchema } from './ota';

const text = z.string().trim();
export const skillSchema = z
  .object({
    code: text.regex(/^[a-z][a-z0-9-]{1,59}$/),
    name: text.min(1).max(80),
    category: text.max(60).default('酒店运营'),
    description: text.min(1).max(400),
    applicability: text.min(1).max(1200),
    exclusions: text.max(1200).default(''),
    requiredInputs: z.array(text.min(1).max(200)).max(20).default([]),
    optionalInputs: z.array(text.min(1).max(200)).max(20).default([]),
    instructions: text.min(1),
    tools: z
      .array(text.min(1))
      .max(40)
      .refine((v) => new Set(v).size === v.length),
    deliverables: z.array(text.min(1).max(300)).min(1).max(20),
    checks: z.array(text.min(1).max(300)).max(20).default([]),
    examples: z.array(text.min(1).max(500)).max(10).default([]),
  })
  .strict();
export type SkillDefinition = z.infer<typeof skillSchema>;
export interface SkillVersionView {
  id: string;
  version: number;
  config: SkillDefinition;
  createdAt: string;
}
export interface SkillView {
  id: string;
  code: string;
  revision: number;
  enabled: boolean;
  currentVersionId: string | null;
  draft: SkillDefinition;
  versions: SkillVersionView[];
}
export const taskPlanSchema = z
  .object({
    revision: z.number().int().min(0),
    goal: text.min(1),
    constraints: z.array(text.min(1)).max(30).default([]),
    missingInputs: z.array(text.min(1)).max(20).default([]),
    items: z
      .array(
        z
          .object({
            id: text.regex(/^[a-zA-Z0-9_-]{1,60}$/),
            title: text.min(1).max(200),
            criterion: text.min(1).max(500),
            kind: z.enum(['text', 'image', 'ota']).default('text'),
            status: z.enum(['TODO', 'DOING', 'DONE']),
            evidenceStepIds: z.array(z.uuid()).max(30).default([]),
            evidenceMessageIds: z.array(z.uuid()).max(30).default([]),
          })
          .strict(),
      )
      .min(1)
      .max(30)
      .refine((v) => new Set(v.map((i) => i.id)).size === v.length),
  })
  .strict();
export type TaskPlan = z.infer<typeof taskPlanSchema>;
export const outcomeSchema = z
  .object({
    outcome: z.enum(['complete', 'needs_input', 'partial']),
    response: text.min(1),
    reason: text.max(500).default(''),
    completedItemIds: z.array(text).max(30).default([]),
  })
  .strict();
export type RunOutcome = z.infer<typeof outcomeSchema>;
export const understandingSchema = z
  .object({
    description: text.min(1).max(2000),
    tags: z.array(text.min(1).max(40)).min(1).max(30),
  })
  .strict();
export interface UnderstandingView {
  revision: number;
  description: string;
  tags: string[];
  source: 'MANUAL' | 'AI';
}
export interface ExperienceView {
  id: string;
  revision: number;
  title: string;
  content: string;
  sourceMessageId: string;
  sourceTaskId: string;
  updatedAt: string;
  valid: boolean;
}
export const capabilitySchemas = {
  read_task_message: z
    .object({ messageId: z.uuid(), offset: z.number().int().min(0).default(0) })
    .strict(),
  load_skill: z.object({ versionId: z.uuid() }).strict(),
  update_task_plan: taskPlanSchema,
  finish_run: outcomeSchema,
  search_experiences: z
    .object({
      query: text.max(200).default(''),
      experienceId: z.uuid().optional(),
      offset: z.number().int().min(0).default(0),
    })
    .strict()
    .refine((v) => !!v.query || !!v.experienceId, '提供检索词或经验ID'),
  save_experience: z
    .object({ sourceMessageId: z.uuid(), title: text.min(1).max(100), sourceQuote: text.min(1) })
    .strict(),
  delete_experience: z.object({ experienceId: z.uuid(), sourceQuote: text.min(1) }).strict(),
  understand_material: z.object({ materialId: z.uuid() }).strict(),
  analyze_ota: z
    .object({
      revisionId: z.uuid().optional(),
      field: z
        .enum([
          'title',
          'description',
          'accommodation',
          'dining',
          'leisure',
          'meetings',
          'family',
          'features',
        ])
        .optional(),
      scene: otaSceneSchema,
      platform: otaPlatformSchema,
      context: text.default(''),
      materialIds: z.array(z.uuid()).max(30).default([]),
      listing: listingSchema.optional(),
      instruction: text.default(''),
    })
    .strict(),
  read_ota: z.object({ revisionId: z.uuid() }).strict(),
  render_ota: z
    .object({ revisionId: z.uuid(), format: z.enum(['jpg', 'png']).default('jpg') })
    .strict(),
};
export const capabilityLabels: Record<keyof typeof capabilitySchemas, string> = {
  read_task_message: '读取任务原文',
  load_skill: '加载业务技能',
  update_task_plan: '更新任务计划',
  finish_run: '提交交付结果',
  search_experiences: '检索已保存经验',
  save_experience: '保存可复用经验',
  delete_experience: '删除已保存经验',
  understand_material: '识别素材内容',
  analyze_ota: '分析OTA业务',
  read_ota: '读取OTA版本',
  render_ota: '排版OTA长图',
};
export interface OtaResultLink {
  id: string;
  runId: string;
  scene: string;
  creationId: string;
  revisionId: string;
  renderId: string | null;
  status: string;
  title: string;
  text: string;
  materialId: string | null;
}
