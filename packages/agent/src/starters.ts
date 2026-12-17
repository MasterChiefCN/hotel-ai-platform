import sharp from 'sharp';
import { z } from 'zod';
import { agentStarterIconNames } from '../../contracts/src/agent-starter-icons';
import {
  agentStarterLimits,
  starterPresets,
  starterImagePrefix,
  starterNoCover,
  isStarterImage,
  type StarterImage,
  type AgentStarterCard,
} from '../../contracts/src/agent-starters';

export const defaultAgentStarters: AgentStarterCard[] = [
  {
    id: 'plan',
    title: '活动策划',
    description: '把营销想法变成可执行推广方案',
    prompt: '帮我设计一套酒店周末推广内容。',
  },
  {
    id: 'rewrite',
    title: '内容改写',
    description: '适配小红书、社群与短视频',
    prompt: '帮我把下面的文案改得更自然：',
  },
  {
    id: 'visual',
    title: '图片创作',
    description: '结合酒店实景与 Logo 出图',
    prompt: '帮我结合客房照片制作一张宣传图片。',
  },
  {
    id: 'short-video',
    title: '短视频脚本',
    description: '为客房、餐饮和活动写分镜与口播',
    prompt: '帮我写一条介绍酒店客房的短视频脚本。',
  },
  {
    id: 'video-generation',
    title: '视频生成',
    description: '用文字描述或参考照片制作视频',
    prompt: '我想制作一条酒店短视频，请先帮我整理视频方案。',
  },
  {
    id: 'xiaohongshu',
    title: '小红书种草',
    description: '把酒店亮点写成小红书标题和正文',
    prompt: '帮我写一篇推荐我们酒店的小红书笔记。',
  },
  {
    id: 'livestream',
    title: '直播话术',
    description: '讲清房券卖点，引导观众下单',
    prompt: '帮我写一段在直播间介绍酒店房券的话术。',
  },
  {
    id: 'moments',
    title: '朋友圈宣传',
    description: '为酒店特色和活动写朋友圈文案',
    prompt: '帮我写一条朋友圈文案，推荐我们酒店的下午茶。',
  },
  {
    id: 'member-group',
    title: '会员群推广',
    description: '把会员专享权益写成群活动通知',
    prompt: '帮我写一条会员群消息，介绍会员专享的订房优惠。',
  },
  {
    id: 'poster',
    title: '海报制作',
    description: '为酒店活动和促销制作宣传海报',
    prompt: '帮我为酒店的活动制作一张宣传海报。',
  },
];

const coverSchema = z.union([
  z.enum([starterNoCover, ...starterPresets] as const),
  z
    .string()
    .max(agentStarterLimits.coverLength)
    .refine(
      (value) =>
        value.startsWith(starterImagePrefix) &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(value.slice(starterImagePrefix.length)),
    )
    .transform((value) => value as StarterImage),
]);

// Decode bounded, single-frame thumbnails before saving. Never accept a remote URL or SVG.
export async function validStarterImages(cards: AgentStarterCard[]) {
  for (const { cover } of cards) {
    if (!cover || !isStarterImage(cover)) continue;
    try {
      const image = sharp(Buffer.from(cover.slice(starterImagePrefix.length), 'base64'), {
        limitInputPixels: 480 * 360,
      });
      const { format, width, height, pages } = await image.metadata();
      if (format !== 'webp' || width > 480 || height > 360 || (pages ?? 1) > 1) return false;
      await image.raw().toBuffer();
    } catch {
      return false;
    }
  }
  return true;
}

export const agentStarterCardsSchema = z
  .array(
    z
      .object({
        id: z
          .string()
          .min(1)
          .max(36)
          .regex(/^[a-z0-9-]+$/),
        title: z.string().trim().min(1).max(agentStarterLimits.title),
        description: z.string().trim().min(1).max(agentStarterLimits.description),
        prompt: z.string().trim().min(1).max(agentStarterLimits.prompt),
        icon: z.enum(agentStarterIconNames).optional(),
        cover: coverSchema.optional(),
      })
      .strict(),
  )
  .max(agentStarterLimits.cards)
  .refine((cards) => new Set(cards.map(({ id }) => id)).size === cards.length, '卡片标识重复');

export const agentStarterSettingsSchema = z
  .object({
    revision: z.number().int().min(0),
    cards: agentStarterCardsSchema,
  })
  .strict();
