import type { AgentStarterIcon } from './agent-starter-icons';

export interface AgentStarterCard {
  id: string;
  title: string;
  description: string;
  prompt: string;
  /** Retained for cards saved before icon selection was removed. */
  icon?: AgentStarterIcon;
  cover?: AgentStarterCover;
}

export interface AgentStarterSettings {
  revision: number;
  cards: AgentStarterCard[];
}

export const agentStarterLimits = {
  cards: 50,
  coverLength: 24576,
  title: 32,
  description: 100,
  prompt: 1200,
} as const;

export const starterCovers = {
  plan: { title: '活动策划', tint: '#ffe0c5' },
  rewrite: { title: '内容改写', tint: '#ffd9cc' },
  visual: { title: '图片创作', tint: '#bcefeb' },
  'short-video': { title: '短视频脚本', tint: '#ffdfb5' },
  xiaohongshu: { title: '小红书种草', tint: '#ffd9dc' },
  livestream: { title: '直播话术', tint: '#ffcfe1' },
  moments: { title: '朋友圈宣传', tint: '#d2f1cd' },
  'member-group': { title: '会员群推广', tint: '#ffe5b5' },
  poster: { title: '海报制作', tint: '#dcd4ff' },
} as const;

export type StarterPreset = keyof typeof starterCovers;
export const starterPresets = Object.keys(starterCovers) as StarterPreset[];
export const starterImagePrefix = 'data:image/webp;base64,';
export type StarterImage = `${typeof starterImagePrefix}${string}`;

// Preserve the stored value used by existing cards when the editor selects no image.
export const starterNoCover = 'icon';
export type AgentStarterCover = StarterPreset | typeof starterNoCover | StarterImage;

// Existing cards have no cover field. Keep artwork attached to the scene, never the row number.
export function starterCover(card: AgentStarterCard): AgentStarterCover {
  return (
    card.cover ??
    starterPresets.find((key) => key === card.id) ??
    starterPresets.find((key) => starterCovers[key].title === card.title) ??
    starterNoCover
  );
}

export function isStarterImage(cover: AgentStarterCover): cover is StarterImage {
  return cover.startsWith(starterImagePrefix);
}
