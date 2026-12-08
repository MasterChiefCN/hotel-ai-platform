import { z } from 'zod';
import { creditAmountSchema } from './credit-schemas';
import { visualOptionIdsSchema } from './visual-option-schemas';
import {
  MAX_VIDEO_PROFILES,
  roomLightingModes,
  videoDurations,
  videoRatios,
  videoToolIds,
} from './video-tools';

export const videoProfileSchema = z
  .strictObject({
    mode: z.enum(['text', 'first_frame', 'reference']),
    duration: z.literal(videoDurations),
    ratio: z.enum(videoRatios),
    maxImages: z.int().min(0).max(7),
  })
  .refine(
    ({ mode, maxImages }) =>
      mode === 'text' ? maxImages === 0 : mode === 'first_frame' ? maxImages === 1 : maxImages > 0,
    '文生模式无需图片，首帧模式仅支持一张图，参考图模式至少需要一张图',
  );

export const videoProfilesSchema = z
  .array(videoProfileSchema)
  .max(MAX_VIDEO_PROFILES)
  .refine(
    (profiles) =>
      new Set(profiles.map(({ mode, duration, ratio }) => `${mode}:${duration}:${ratio}`)).size ===
      profiles.length,
    '同一模式、时长和画幅只能配置一次',
  );

export const videoCreditRatesSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('video-generation'),
  creditsPerVideo: creditAmountSchema,
});

export const videoTaskParametersSchema = z.object({
  tool: z.enum(videoToolIds),
  source: z.enum(['text', 'image']).optional(),
  duration: z.literal(videoDurations),
  ratio: z.enum(videoRatios),
});

export const videoTaskSchema = z
  .strictObject({
    tool: z.enum(videoToolIds),
    source: z.enum(['text', 'image']).optional(),
    duration: z.literal(videoDurations),
    ratio: z.enum(videoRatios),
    materialIds: z
      .array(z.uuid())
      .max(7)
      .refine((ids) => new Set(ids).size === ids.length, '请选择不同的素材'),
    prompt: z.string().trim().max(4000).optional(),
    lighting: z.enum(roomLightingModes).optional(),
    selectedOptionIds: visualOptionIdsSchema.optional(),
    expectedCredits: creditAmountSchema,
    modelRevision: z.int().nonnegative(),
    settingsRevision: z.int().positive().optional(),
    idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
  })
  .refine(
    ({ source, tool, materialIds }) =>
      source === 'text' ? tool === 'prompt' && materialIds.length === 0 : materialIds.length > 0,
    '文生视频仅使用提示词，图生视频需要参考图片',
  );
