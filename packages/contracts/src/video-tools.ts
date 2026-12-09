import type { VisualOption, VisualOptionChoice } from './visual-factory';

export const videoToolIds = ['prompt', 'room', 'highlights'] as const;
export const VIDEO_RESULT_MAX_BYTES = 64 * 1024 * 1024;
export const MAX_VIDEO_PROFILES = 54;
export type VideoToolId = (typeof videoToolIds)[number];

export const videoDurations = [5, 10, 15] as const;
export type VideoDuration = (typeof videoDurations)[number];

export const videoRatios = ['16:9', '9:16', '21:9', '4:3', '3:4', '1:1'] as const;
export type VideoRatio = (typeof videoRatios)[number];
export type VideoSource = 'text' | 'image';

export const roomLightingModes = ['window', 'no-window'] as const;
export type RoomLightingMode = (typeof roomLightingModes)[number];
export const roomLightingLabels: Record<RoomLightingMode, string> = {
  window: '有窗－扫光版',
  'no-window': '无窗－不扫光版',
};
export const roomLightingOptionIds: Record<RoomLightingMode, string> = {
  window: '00000000-0000-4000-8000-000000000001',
  'no-window': '00000000-0000-4000-8000-000000000002',
};

export function isRoomLightingOption(id: string) {
  return id === roomLightingOptionIds.window || id === roomLightingOptionIds['no-window'];
}

export const videoProtocols = ['ark_video', 'dashscope_video'] as const;
export type VideoProtocol = (typeof videoProtocols)[number];
export function isVideoProtocol(protocol: string): protocol is VideoProtocol {
  return videoProtocols.some((value) => value === protocol);
}

export interface VideoOption {
  duration: VideoDuration;
  ratio: VideoRatio;
  maxImages: number;
}

export interface VideoProfile extends VideoOption {
  mode: 'text' | 'first_frame' | 'reference';
}

export const videoTools = {
  prompt: {
    name: '提示词全能视频',
    description: '选取一至五张参考图，用提示词描述镜头、场景和动作。',
    cover: '/visual-factory/brand-facilities-before.webp',
    durations: videoDurations,
    defaultDuration: 5,
  },
  room: {
    name: '单图房型视频',
    description: '用一张精修客房广角图，规划多角度房型展示。',
    cover: '/visual-factory/room.webp',
    durations: [10, 15],
    defaultDuration: 10,
  },
  highlights: {
    name: '列表／亮点视频',
    description: '按场景顺序组织实拍图，制作横屏或竖屏短片。',
    cover: '/visual-factory/facade-front.webp',
    durations: [10, 15],
    defaultDuration: 15,
  },
} as const satisfies Record<
  VideoToolId,
  {
    name: string;
    description: string;
    cover: string;
    durations: readonly VideoDuration[];
    defaultDuration: VideoDuration;
  }
>;

export function videoShotCount(duration: VideoDuration) {
  return duration === 15 ? 7 : 5;
}

export function videoOptionsForTool(id: VideoToolId, profiles: readonly VideoProfile[]) {
  const durations: readonly VideoDuration[] = videoTools[id].durations;
  const options: VideoOption[] = [];
  for (const { mode, duration, ratio, maxImages } of profiles) {
    if (mode === 'text' || !durations.includes(duration)) continue;
    if (id === 'highlights' && ratio !== '16:9' && ratio !== '9:16') continue;
    const minimum = id === 'highlights' ? videoShotCount(duration) : 1;
    if (maxImages < minimum) continue;
    const count = id === 'prompt' ? Math.min(5, maxImages) : minimum;
    const option = options.find((item) => item.duration === duration && item.ratio === ratio);
    if (option) option.maxImages = Math.max(option.maxImages, count);
    else options.push({ duration, ratio, maxImages: count });
  }
  return options;
}

export function textVideoOptions(profiles: readonly VideoProfile[]): VideoOption[] {
  return profiles
    .filter(({ mode }) => mode === 'text')
    .map(({ duration, ratio }) => ({
      duration,
      ratio,
      maxImages: 0,
    }));
}

export interface GlobalVideoModel {
  id: string;
  name: string;
  tools: Record<VideoToolId, VideoOption[]>;
  textOptions?: VideoOption[];
}

export interface VideoToolView {
  id: VideoToolId;
  prices: Partial<Record<VideoDuration, string>>;
  disclaimer?: string;
  options?: VideoOption[];
  modelRevision?: number;
  settingsRevision?: number;
  promptOptions?: VisualOptionChoice[];
}

export interface AdminVideoToolView extends Omit<
  VideoToolView,
  'disclaimer' | 'options' | 'modelRevision' | 'settingsRevision' | 'promptOptions'
> {
  revision: number;
  promptTemplate: string;
  promptOptions: VisualOption[];
  legacyPromptTemplate?: string;
  disclaimer: { enabled: boolean; text: string };
}

export interface VideoTaskView {
  id: string;
  tool: VideoToolId;
  source?: VideoSource;
  duration: VideoDuration;
  ratio: VideoRatio;
  status: 'PENDING' | 'RUNNING' | 'SAVING' | 'SUCCEEDED' | 'FAILED';
  checking?: boolean;
  errorCode: string | null;
  createdAt: string;
  charged: string;
  materialId: string | null;
}

export interface VideoTaskPage {
  items: VideoTaskView[];
  total: number;
}
