import { z } from 'zod';
import type {
  AgentGuestCustomSample,
  AgentGuestShowcaseConfig,
} from '../../contracts/src/guest';

export const defaultAgentGuestShowcaseConfig: AgentGuestShowcaseConfig = {
  enabled: false,
  mode: 'builtin',
  taskId: null,
  customSample: null,
};

export const defaultAgentGuestCustomSample: AgentGuestCustomSample = {
  title: '周末亲子连住 2 晚套餐 · 营销策划与海报建议',
  userPrompt:
    '帮我策划一份「周末亲子连住 2 晚套餐」朋友圈与企微推文方案，并给出家庭房宣传海报建议。',
  planSummary: '结合酒店亲子卖点，交付推广文案并提出配图建议卡',
  steps: [
    '读取酒店档案与亲子客群偏好',
    '拆解周末亲子连住核心卖点与价格锚点',
    '生成朋友圈/企微双版本推广文案',
    '整理家庭房海报配图建议（AgentActionProposal）',
  ],
  assistantReply:
    '### 推广方案核心亮点\n\n- **主推权益**：周五/周六连住 2 晚亲子家庭房 + 双人自助早餐 + 1 次儿童手作体验。\n- **朋友圈短文案**：不用赶早班机，把周末留给自然与慢生活。预订亲子连住 2 晚套餐，含双早与儿童手作活动，私信管家锁房。\n- **企微社群追单话术**：适合本周五入住的家庭客群，前 10 组加赠延迟退房至 14:00。',
  proposalTitle: '周末亲子家庭房竖版宣传海报',
  proposalDescription:
    '温暖自然光线下的亲子主题客房场景，画面留白放置“周末连住 2 晚含双早”标题，适合 3:4 竖版朋友圈配图。',
};

export const agentGuestCustomSampleSchema = z
  .object({
    title: z.string().trim().min(1, '请填写示例标题').max(120, '示例标题最多 120 字'),
    userPrompt: z.string().trim().min(1, '请填写示例提问').max(1500, '示例提问最多 1500 字'),
    planSummary: z.string().trim().min(1, '请填写计划目标').max(300, '计划目标最多 300 字'),
    steps: z
      .array(z.string().trim().min(1).max(160))
      .min(1, '至少填写 1 条执行步骤')
      .max(8, '最多填写 8 条执行步骤'),
    assistantReply: z
      .string()
      .trim()
      .min(1, '请填写助手示范回复')
      .max(4000, '助手示范回复最多 4000 字'),
    proposalTitle: z.string().trim().max(120, '配图提案标题最多 120 字').default(''),
    proposalDescription: z.string().trim().max(600, '配图提案说明最多 600 字').default(''),
  })
  .strict();

export const agentGuestShowcaseConfigSchema = z
  .object({
    enabled: z.boolean(),
    mode: z.enum(['builtin', 'custom', 'task']),
    taskId: z.uuid().nullable(),
    customSample: agentGuestCustomSampleSchema.nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.enabled) return;
    if (value.mode === 'task' && !value.taskId) {
      ctx.addIssue({
        code: 'custom',
        message: '选择指定历史任务时，请先选择一条已完成任务',
        path: ['taskId'],
      });
    }
    if (value.mode === 'custom' && !value.customSample) {
      ctx.addIssue({
        code: 'custom',
        message: '选择自定义示例内容时，请补全示例表单',
        path: ['customSample'],
      });
    }
  });

export const saveAgentGuestShowcaseSchema = z
  .object({
    revision: z.number().int().min(0),
    config: agentGuestShowcaseConfigSchema,
  })
  .strict();

export function parseAgentGuestShowcase(raw: unknown): AgentGuestShowcaseConfig {
  const parsed = agentGuestShowcaseConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : defaultAgentGuestShowcaseConfig;
}
