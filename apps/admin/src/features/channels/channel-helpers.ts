import type {
  ChannelDetail,
  ModelProtocol,
  PlatformModelKind,
  PlatformModelView,
  UpstreamModelView,
} from '../../../../../packages/contracts/src/channels';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import {
  MAX_VIDEO_PROFILES,
  isVideoProtocol,
  textVideoOptions,
  videoDurations,
  videoOptionsForTool,
  videoRatios,
  type VideoDuration,
  type VideoOption,
  type VideoProfile,
  type VideoRatio,
} from '../../../../../packages/contracts/src/video-tools';

export type VideoMode = VideoProfile['mode'];
export type VideoPresetId = 'seedance' | 'wan3' | 'cover_all_cards' | 'clear';
export type VideoModeBatchAction = 'common' | 'all' | 'clear';
export type UpstreamFilterKind = 'ALL' | PlatformModelKind | 'unconfigured';

export interface VideoModeMeta {
  key: VideoMode;
  label: string;
  shortHint: string;
  description: string;
}

export const VIDEO_MODE_ITEMS: readonly VideoModeMeta[] = [
  {
    key: 'text',
    label: '文生视频',
    shortHint: '0 张图',
    description: '纯提示词生成视频，不需要输入图片（固定 0 张）。',
  },
  {
    key: 'first_frame',
    label: '首帧图生',
    shortHint: '固定 1 张图',
    description: '以单张图片作为首帧延续动作（固定 1 张图）。',
  },
  {
    key: 'reference',
    label: '多图参考',
    shortHint: '1–7 张参考图',
    description: '按模型规格设置最大参考图数（1–7 张；列表／亮点 10 秒需 ≥5 张，15 秒需 ≥7 张）。',
  },
];

const MODE_ORDER: Record<VideoMode, number> = {
  text: 0,
  first_frame: 1,
  reference: 2,
};

function defaultMaxImagesFor(mode: VideoMode, defaultRefMaxImages: number): number {
  if (mode === 'text') return 0;
  if (mode === 'first_frame') return 1;
  return Math.max(1, Math.min(7, Math.trunc(defaultRefMaxImages)));
}

function normalizeProfile(profile: VideoProfile): VideoProfile {
  return {
    mode: profile.mode,
    duration: profile.duration,
    ratio: profile.ratio,
    maxImages:
      profile.mode === 'text'
        ? 0
        : profile.mode === 'first_frame'
          ? 1
          : Math.max(1, Math.min(7, Math.trunc(profile.maxImages))),
  };
}

/** Deduplicate and stably sort video profiles by mode, duration, and ratio. */
export function sortAndDedupeVideoProfiles(profiles: readonly VideoProfile[]): VideoProfile[] {
  const seen = new Map<string, VideoProfile>();
  for (const item of profiles) {
    const normalized = normalizeProfile(item);
    seen.set(`${normalized.mode}:${normalized.duration}:${normalized.ratio}`, normalized);
  }
  return Array.from(seen.values())
    .sort((a, b) => {
      const modeDiff = MODE_ORDER[a.mode] - MODE_ORDER[b.mode];
      if (modeDiff !== 0) return modeDiff;
      const durDiff = videoDurations.indexOf(a.duration) - videoDurations.indexOf(b.duration);
      if (durDiff !== 0) return durDiff;
      return videoRatios.indexOf(a.ratio) - videoRatios.indexOf(b.ratio);
    })
    .slice(0, MAX_VIDEO_PROFILES);
}

/** Toggle a single cell in the video specification matrix. */
export function toggleVideoCell(
  profiles: readonly VideoProfile[],
  mode: VideoMode,
  duration: VideoDuration,
  ratio: VideoRatio,
  defaultRefMaxImages = 5,
): VideoProfile[] {
  const exists = profiles.some(
    (p) => p.mode === mode && p.duration === duration && p.ratio === ratio,
  );
  if (exists) {
    return sortAndDedupeVideoProfiles(
      profiles.filter((p) => !(p.mode === mode && p.duration === duration && p.ratio === ratio)),
    );
  }
  return sortAndDedupeVideoProfiles([
    ...profiles,
    { mode, duration, ratio, maxImages: defaultMaxImagesFor(mode, defaultRefMaxImages) },
  ]);
}

/** Toggle an entire duration row for a given input mode. */
export function toggleVideoDurationRow(
  profiles: readonly VideoProfile[],
  mode: VideoMode,
  duration: VideoDuration,
  defaultRefMaxImages = 5,
): VideoProfile[] {
  const allOn = videoRatios.every((ratio) =>
    profiles.some((p) => p.mode === mode && p.duration === duration && p.ratio === ratio),
  );
  if (allOn) {
    return sortAndDedupeVideoProfiles(
      profiles.filter((p) => !(p.mode === mode && p.duration === duration)),
    );
  }
  const existingMap = new Map(
    profiles
      .filter((p) => p.mode === mode && p.duration === duration)
      .map((p) => [p.ratio, p] as const),
  );
  const rest = profiles.filter((p) => !(p.mode === mode && p.duration === duration));
  const nextRow = videoRatios.map(
    (ratio) =>
      existingMap.get(ratio) ?? {
        mode,
        duration,
        ratio,
        maxImages: defaultMaxImagesFor(mode, defaultRefMaxImages),
      },
  );
  return sortAndDedupeVideoProfiles([...rest, ...nextRow]);
}

/** Toggle an entire ratio column for a given input mode. */
export function toggleVideoRatioColumn(
  profiles: readonly VideoProfile[],
  mode: VideoMode,
  ratio: VideoRatio,
  defaultRefMaxImages = 5,
): VideoProfile[] {
  const allOn = videoDurations.every((duration) =>
    profiles.some((p) => p.mode === mode && p.duration === duration && p.ratio === ratio),
  );
  if (allOn) {
    return sortAndDedupeVideoProfiles(
      profiles.filter((p) => !(p.mode === mode && p.ratio === ratio)),
    );
  }
  const existingMap = new Map(
    profiles
      .filter((p) => p.mode === mode && p.ratio === ratio)
      .map((p) => [p.duration, p] as const),
  );
  const rest = profiles.filter((p) => !(p.mode === mode && p.ratio === ratio));
  const nextCol = videoDurations.map(
    (duration) =>
      existingMap.get(duration) ?? {
        mode,
        duration,
        ratio,
        maxImages: defaultMaxImagesFor(mode, defaultRefMaxImages),
      },
  );
  return sortAndDedupeVideoProfiles([...rest, ...nextCol]);
}

/** Increment or decrement maxImages for a selected reference-mode cell (clamped 1-7). */
export function stepVideoRefImages(
  profiles: readonly VideoProfile[],
  duration: VideoDuration,
  ratio: VideoRatio,
  delta: number,
): VideoProfile[] {
  return sortAndDedupeVideoProfiles(
    profiles.map((p) => {
      if (p.mode !== 'reference' || p.duration !== duration || p.ratio !== ratio) return p;
      return { ...p, maxImages: Math.max(1, Math.min(7, p.maxImages + delta)) };
    }),
  );
}

/** Apply a uniform maxImages cap to all currently selected reference-mode cells. */
export function applyRefMaxToMode(
  profiles: readonly VideoProfile[],
  maxImages: number,
): VideoProfile[] {
  const clamped = Math.max(1, Math.min(7, Math.trunc(maxImages)));
  return sortAndDedupeVideoProfiles(
    profiles.map((p) => (p.mode === 'reference' ? { ...p, maxImages: clamped } : p)),
  );
}

/** Apply a batch selection action ('common' = 16:9 & 9:16, 'all', 'clear') within one mode. */
export function applyVideoModeBatch(
  profiles: readonly VideoProfile[],
  mode: VideoMode,
  action: VideoModeBatchAction,
  defaultRefMaxImages = 5,
): VideoProfile[] {
  const others = profiles.filter((p) => p.mode !== mode);
  if (action === 'clear') return sortAndDedupeVideoProfiles(others);
  const targetRatios: readonly VideoRatio[] = action === 'common' ? ['16:9', '9:16'] : videoRatios;
  const maxImages = defaultMaxImagesFor(mode, defaultRefMaxImages);
  const added: VideoProfile[] = videoDurations.flatMap((duration) =>
    targetRatios.map((ratio) => ({ mode, duration, ratio, maxImages })),
  );
  return sortAndDedupeVideoProfiles([...others, ...added]);
}

function upsertMinimum(
  map: Map<string, VideoProfile>,
  mode: VideoMode,
  duration: VideoDuration,
  ratio: VideoRatio,
  minImages: number,
) {
  const key = `${mode}:${duration}:${ratio}`;
  const current = map.get(key);
  if (!current) {
    map.set(key, { mode, duration, ratio, maxImages: minImages });
    return;
  }
  if (mode === 'reference' && current.maxImages < minImages) {
    map.set(key, { ...current, maxImages: minImages });
  }
}

/** Apply a video specification preset across modes. */
export function applyVideoPreset(
  profiles: readonly VideoProfile[],
  preset: VideoPresetId,
): VideoProfile[] {
  if (preset === 'clear') return [];
  if (preset === 'seedance') {
    return sortAndDedupeVideoProfiles([
      { mode: 'text', duration: 5, ratio: '16:9', maxImages: 0 },
      { mode: 'text', duration: 5, ratio: '9:16', maxImages: 0 },
      { mode: 'text', duration: 10, ratio: '16:9', maxImages: 0 },
      { mode: 'text', duration: 10, ratio: '9:16', maxImages: 0 },
      { mode: 'first_frame', duration: 5, ratio: '16:9', maxImages: 1 },
      { mode: 'first_frame', duration: 5, ratio: '9:16', maxImages: 1 },
      { mode: 'first_frame', duration: 10, ratio: '16:9', maxImages: 1 },
      { mode: 'first_frame', duration: 15, ratio: '16:9', maxImages: 1 },
      { mode: 'reference', duration: 5, ratio: '16:9', maxImages: 5 },
      { mode: 'reference', duration: 5, ratio: '9:16', maxImages: 5 },
      { mode: 'reference', duration: 10, ratio: '16:9', maxImages: 5 },
      { mode: 'reference', duration: 15, ratio: '16:9', maxImages: 7 },
    ]);
  }
  if (preset === 'wan3') {
    return sortAndDedupeVideoProfiles([
      { mode: 'text', duration: 5, ratio: '16:9', maxImages: 0 },
      { mode: 'text', duration: 10, ratio: '16:9', maxImages: 0 },
      { mode: 'first_frame', duration: 5, ratio: '16:9', maxImages: 1 },
      { mode: 'first_frame', duration: 10, ratio: '16:9', maxImages: 1 },
      { mode: 'first_frame', duration: 15, ratio: '16:9', maxImages: 1 },
      { mode: 'reference', duration: 10, ratio: '16:9', maxImages: 5 },
      { mode: 'reference', duration: 15, ratio: '16:9', maxImages: 7 },
    ]);
  }
  // 'cover_all_cards': preserve existing specs and ensure all 4 user scenarios are lit up.
  const map = new Map<string, VideoProfile>();
  for (const item of profiles) {
    const normalized = normalizeProfile(item);
    map.set(`${normalized.mode}:${normalized.duration}:${normalized.ratio}`, normalized);
  }
  upsertMinimum(map, 'text', 5, '16:9', 0);
  upsertMinimum(map, 'first_frame', 5, '16:9', 1);
  upsertMinimum(map, 'first_frame', 10, '16:9', 1);
  upsertMinimum(map, 'first_frame', 15, '16:9', 1);
  upsertMinimum(map, 'reference', 10, '16:9', 5);
  upsertMinimum(map, 'reference', 15, '16:9', 7);
  return sortAndDedupeVideoProfiles(Array.from(map.values()));
}

export interface VideoCoverageSummary {
  text: VideoOption[];
  prompt: VideoOption[];
  room: VideoOption[];
  highlights: VideoOption[];
  roomComplete: boolean;
  highlightsComplete: boolean;
  allCardsReady: boolean;
}

/** Compute live coverage across text-to-video and the 3 image-to-video cards. */
export function summarizeVideoCoverage(profiles: readonly VideoProfile[]): VideoCoverageSummary {
  const text = textVideoOptions(profiles);
  const prompt = videoOptionsForTool('prompt', profiles);
  const room = videoOptionsForTool('room', profiles);
  const highlights = videoOptionsForTool('highlights', profiles);
  const roomComplete =
    room.some((opt) => opt.duration === 10) && room.some((opt) => opt.duration === 15);
  const highlightsComplete =
    highlights.some((opt) => opt.duration === 10) && highlights.some((opt) => opt.duration === 15);
  return {
    text,
    prompt,
    room,
    highlights,
    roomComplete,
    highlightsComplete,
    allCardsReady: prompt.length > 0 && roomComplete && highlightsComplete,
  };
}

/**
 * Estimate text credits matching packages/generation/src/pricing.ts:
 * cached tokens are a subset of total input tokens; single round-up to 0.01 at the end.
 */
export function estimateTextCredits(
  rates: {
    inputPerMillion: string;
    cachedInputPerMillion: string;
    outputPerMillion: string;
  },
  totalInputTokens: number,
  cachedInputTokens: number,
  outputTokens: number,
): string | null {
  if (
    !Number.isInteger(totalInputTokens) ||
    !Number.isInteger(cachedInputTokens) ||
    !Number.isInteger(outputTokens) ||
    totalInputTokens < 0 ||
    cachedInputTokens < 0 ||
    outputTokens < 0 ||
    cachedInputTokens > totalInputTokens
  ) {
    return null;
  }
  try {
    const inputRate = parseCredits(rates.inputPerMillion.trim());
    const cachedRate = parseCredits(rates.cachedInputPerMillion.trim());
    const outputRate = parseCredits(rates.outputPerMillion.trim());
    if (inputRate < 0n || cachedRate < 0n || outputRate < 0n) return null;
    const uncached = BigInt(totalInputTokens - cachedInputTokens);
    const cached = BigInt(cachedInputTokens);
    const output = BigInt(outputTokens);
    const numerator = uncached * inputRate + cached * cachedRate + output * outputRate;
    if (numerator === 0n) return '0.00';
    return creditsString((numerator + 999_999n) / 1_000_000n);
  } catch {
    return null;
  }
}

export function protocolKind(protocol: ModelProtocol): PlatformModelKind | 'unconfigured' {
  if (protocol === 'chat_completions') return 'text';
  if (protocol === 'images_generations') return 'image-generation';
  if (isVideoProtocol(protocol)) return 'video-generation';
  return 'unconfigured';
}

export function suggestPlatformName(upstreamId: string): string {
  const cleaned = upstreamId.trim();
  if (!cleaned) return '';
  return cleaned.slice(0, 80);
}

/** Produce a valid platform model slug matching /^[a-z][a-z0-9-]{1,99}$/. */
export function suggestPlatformSlug(upstreamId: string): string {
  let slug = upstreamId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug || !/^[a-z]/.test(slug)) {
    slug = `m-${slug}`.replace(/-+$/, '');
  }
  if (slug.length < 2) slug = `${slug}0`;
  return slug.slice(0, 99).replace(/-+$/, '') || 'model-01';
}

export interface PrimaryRouteMatch {
  route: PlatformModelView['routes'][number];
  channel: ChannelDetail;
  model: UpstreamModelView;
}

/** Locate the highest-priority route (preferring usable, falling back to first configured). */
export function findPrimaryRoute(
  platform: PlatformModelView | undefined,
  channels: readonly ChannelDetail[],
): PrimaryRouteMatch | null {
  if (!platform || !platform.routes.length) return null;
  const sorted = [...platform.routes].sort((a, b) => a.priority - b.priority);
  const lookup = new Map<string, { channel: ChannelDetail; model: UpstreamModelView }>();
  for (const channel of channels) {
    for (const model of channel.models) {
      lookup.set(model.id, { channel, model });
    }
  }
  for (const route of sorted) {
    if (!route.usable) continue;
    const match = lookup.get(route.providerModelId);
    if (match) return { route, ...match };
  }
  const first = sorted[0];
  if (!first) return null;
  const match = lookup.get(first.providerModelId);
  return match ? { route: first, ...match } : null;
}

export function findBoundPlatforms(
  upstreamModelId: string,
  platformModels: readonly PlatformModelView[],
): PlatformModelView[] {
  return platformModels.filter((pm) =>
    pm.routes.some((route) => route.providerModelId === upstreamModelId),
  );
}
