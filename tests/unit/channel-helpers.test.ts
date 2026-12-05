import { describe, expect, it } from 'vitest';
import {
  applyRefMaxToMode,
  applyVideoModeBatch,
  applyVideoPreset,
  estimateTextCredits,
  stepVideoRefImages,
  suggestPlatformSlug,
  summarizeVideoCoverage,
  toggleVideoCell,
  toggleVideoDurationRow,
  toggleVideoRatioColumn,
} from '../../apps/admin/src/features/channels/channel-helpers';
import {
  MAX_VIDEO_PROFILES,
  videoDurations,
  videoRatios,
  type VideoProfile,
} from '../../packages/contracts/src/video-tools';
import { videoProfilesSchema } from '../../packages/contracts/src/video-schemas';

describe('渠道与模型纯函数辅助逻辑', () => {
  it('支持三模式 54 项矩阵操作、自动去重与上限校验', () => {
    let profiles: VideoProfile[] = [];
    profiles = toggleVideoCell(profiles, 'text', 5, '16:9');
    expect(profiles).toEqual([{ mode: 'text', duration: 5, ratio: '16:9', maxImages: 0 }]);
    profiles = toggleVideoCell(profiles, 'text', 5, '16:9');
    expect(profiles).toEqual([]);

    // 行切换 & 列切换
    profiles = toggleVideoDurationRow(profiles, 'first_frame', 10);
    expect(profiles).toHaveLength(videoRatios.length);
    expect(profiles.every((p) => p.mode === 'first_frame' && p.maxImages === 1)).toBe(true);

    profiles = toggleVideoDurationRow(profiles, 'first_frame', 10);
    expect(profiles).toEqual([]);

    profiles = toggleVideoRatioColumn(profiles, 'reference', '16:9', 6);
    expect(profiles).toHaveLength(videoDurations.length);
    expect(profiles.every((p) => p.mode === 'reference' && p.maxImages === 6)).toBe(true);

    // 步进参考图数量（1-7 钳位）
    profiles = stepVideoRefImages(profiles, 15, '16:9', 5);
    expect(profiles.find((p) => p.duration === 15)?.maxImages).toBe(7);
    profiles = stepVideoRefImages(profiles, 5, '16:9', -10);
    expect(profiles.find((p) => p.duration === 5)?.maxImages).toBe(1);

    profiles = applyRefMaxToMode(profiles, 5);
    expect(profiles.every((p) => p.maxImages === 5)).toBe(true);

    // 全部 3 种模式全选共 54 项，可通过共享 schema 校验
    profiles = applyVideoModeBatch(profiles, 'text', 'all');
    profiles = applyVideoModeBatch(profiles, 'first_frame', 'all');
    profiles = applyVideoModeBatch(profiles, 'reference', 'all', 7);
    expect(profiles).toHaveLength(MAX_VIDEO_PROFILES);
    expect(MAX_VIDEO_PROFILES).toBe(54);
    expect(videoProfilesSchema.parse(profiles)).toHaveLength(54);
  });

  it('预设与四场景覆盖检测准确反映三张视频卡及文生视频档位', () => {
    const partial = applyVideoModeBatch([], 'first_frame', 'common');
    const partialSummary = summarizeVideoCoverage(partial);
    expect(partialSummary.text).toHaveLength(0);
    expect(partialSummary.prompt.length).toBeGreaterThan(0);
    expect(partialSummary.roomComplete).toBe(true);
    expect(partialSummary.highlightsComplete).toBe(false);
    expect(partialSummary.allCardsReady).toBe(false);

    // 一键补齐全部三张卡档位，同时保留原有 9:16 规格
    const covered = applyVideoPreset(partial, 'cover_all_cards');
    const coveredSummary = summarizeVideoCoverage(covered);
    expect(coveredSummary.text).toHaveLength(1);
    expect(coveredSummary.roomComplete).toBe(true);
    expect(coveredSummary.highlightsComplete).toBe(true);
    expect(coveredSummary.allCardsReady).toBe(true);
    expect(covered.some((p) => p.mode === 'first_frame' && p.ratio === '9:16')).toBe(true);

    // 厂商预设覆盖全部关键场景
    for (const preset of ['seedance', 'wan3'] as const) {
      const summary = summarizeVideoCoverage(applyVideoPreset([], preset));
      expect(summary.text.length).toBeGreaterThan(0);
      expect(summary.allCardsReady).toBe(true);
    }
    expect(applyVideoPreset(covered, 'clear')).toEqual([]);
  });

  it('文本积分试算使用 BigInt 百分之一单位与单次向上取整，保持 0.00 精度', () => {
    expect(
      estimateTextCredits(
        { inputPerMillion: '0.50', cachedInputPerMillion: '0.25', outputPerMillion: '1.00' },
        12_000,
        4_000,
        4_000,
      ),
    ).toBe('0.01');
    expect(
      estimateTextCredits(
        { inputPerMillion: '10.00', cachedInputPerMillion: '2.50', outputPerMillion: '30.00' },
        2_000,
        0,
        1_000,
      ),
    ).toBe('0.05');
    expect(
      estimateTextCredits(
        { inputPerMillion: '10.00', cachedInputPerMillion: '2.50', outputPerMillion: '30.00' },
        15_000,
        7_500,
        3_000,
      ),
    ).toBe('0.19');
    expect(
      estimateTextCredits(
        { inputPerMillion: '0', cachedInputPerMillion: '0.00', outputPerMillion: '0' },
        50_000,
        10_000,
        10_000,
      ),
    ).toBe('0.00');
    expect(
      estimateTextCredits(
        { inputPerMillion: '1.001', cachedInputPerMillion: '0', outputPerMillion: '0' },
        1000,
        0,
        0,
      ),
    ).toBeNull();
  });

  it('平台调用标识建议值始终符合 /^[a-z][a-z0-9-]{1,99}$/', () => {
    const pattern = /^[a-z][a-z0-9-]{1,99}$/;
    for (const raw of [
      'doubao-seedance-2-5-flash-261115',
      'GPT_4o.2026',
      '2026-video-model',
      'a',
      '___',
    ]) {
      expect(suggestPlatformSlug(raw)).toMatch(pattern);
    }
  });
});
