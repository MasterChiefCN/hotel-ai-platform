import { useMemo, useState } from 'react';
import { Button, Space } from 'antd';
import {
  MAX_VIDEO_PROFILES,
  videoDurations,
  videoRatios,
  type VideoProfile,
} from '../../../../../packages/contracts/src/video-tools';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import {
  VIDEO_MODE_ITEMS,
  applyRefMaxToMode,
  applyVideoModeBatch,
  applyVideoPreset,
  stepVideoRefImages,
  summarizeVideoCoverage,
  toggleVideoCell,
  toggleVideoDurationRow,
  toggleVideoRatioColumn,
  type VideoMode,
} from './channel-helpers';

const MODE_LABELS: Record<VideoMode, string> = {
  text: '文生视频',
  first_frame: '首帧图生',
  reference: '多图参考',
};

export function VideoProfileFields({
  profiles,
  disabled,
  onChange,
}: {
  profiles: VideoProfile[];
  disabled: boolean;
  onChange(profiles: VideoProfile[]): void;
}) {
  const [activeMode, setActiveMode] = useState<VideoMode>('first_frame');
  const [defaultRefImages, setDefaultRefImages] = useState<number>(5);
  const [showRawList, setShowRawList] = useState(false);

  const coverage = useMemo(() => summarizeVideoCoverage(profiles), [profiles]);
  const activeMeta =
    VIDEO_MODE_ITEMS.find((item) => item.key === activeMode) ?? VIDEO_MODE_ITEMS[1]!;

  const modeCounts = useMemo(
    () => ({
      text: profiles.filter((p) => p.mode === 'text').length,
      first_frame: profiles.filter((p) => p.mode === 'first_frame').length,
      reference: profiles.filter((p) => p.mode === 'reference').length,
    }),
    [profiles],
  );

  return (
    <div className="video-matrix-wrap">
      <div className="video-matrix-head">
        <div>
          <div className="video-matrix-title-row">
            <strong>二维规格矩阵配置</strong>
            <StatusBadge tone={profiles.length > 0 ? 'success' : 'warning'}>
              已选 {profiles.length} / {MAX_VIDEO_PROFILES}
            </StatusBadge>
          </div>
          <p className="settings-note" style={{ marginTop: 4 }}>
            点击单元格开关规格，点击行头（时长）或列头（画幅）可整排勾选。
          </p>
        </div>
        <Space size={6} wrap>
          <Button
            size="small"
            disabled={disabled}
            onClick={() => onChange(applyVideoPreset(profiles, 'seedance'))}
          >
            火山 Seedance 常用
          </Button>
          <Button
            size="small"
            disabled={disabled}
            onClick={() => onChange(applyVideoPreset(profiles, 'wan3'))}
          >
            百炼万相 3 常用
          </Button>
          <Button
            size="small"
            disabled={disabled}
            onClick={() => onChange(applyVideoPreset(profiles, 'cover_all_cards'))}
          >
            一键补齐 3 张视频卡必需档位
          </Button>
          <Button
            size="small"
            disabled={disabled || profiles.length === 0}
            onClick={() => onChange(applyVideoPreset(profiles, 'clear'))}
          >
            清空全部
          </Button>
        </Space>
      </div>

      <div className="video-mode-tabs" role="tablist" aria-label="视频输入模式">
        {VIDEO_MODE_ITEMS.map((item) => {
          const selected = item.key === activeMode;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={disabled}
              className={`video-mode-tab${selected ? ' is-active' : ''}`}
              onClick={() => setActiveMode(item.key)}
            >
              <div className="video-mode-tab-top">
                <strong>{item.label}</strong>
                <span className="video-mode-count">{modeCounts[item.key]}</span>
              </div>
              <span className="settings-note">{item.shortHint}</span>
            </button>
          );
        })}
      </div>

      <div className="video-matrix-panel">
        <div className="video-matrix-toolbar">
          <span className="settings-note">{activeMeta.description}</span>
          <Space size={6} wrap>
            <Button
              size="small"
              disabled={disabled}
              onClick={() =>
                onChange(applyVideoModeBatch(profiles, activeMode, 'common', defaultRefImages))
              }
            >
              选横竖屏（16:9 / 9:16）
            </Button>
            <Button
              size="small"
              disabled={disabled}
              onClick={() =>
                onChange(applyVideoModeBatch(profiles, activeMode, 'all', defaultRefImages))
              }
            >
              全选本模式（18）
            </Button>
            <Button
              size="small"
              disabled={disabled || modeCounts[activeMode] === 0}
              onClick={() =>
                onChange(applyVideoModeBatch(profiles, activeMode, 'clear', defaultRefImages))
              }
            >
              清空本模式
            </Button>
          </Space>
        </div>

        {activeMode === 'reference' && (
          <div className="video-ref-bar">
            <div className="video-ref-bar-left">
              <span>新勾选参考图默认上限：</span>
              <Space size={4} wrap>
                {[1, 3, 5, 7].map((count) => (
                  <Button
                    key={count}
                    size="small"
                    type={defaultRefImages === count ? 'primary' : 'default'}
                    disabled={disabled}
                    onClick={() => setDefaultRefImages(count)}
                  >
                    {count} 张
                  </Button>
                ))}
              </Space>
            </div>
            <Button
              size="small"
              disabled={disabled || modeCounts.reference === 0}
              onClick={() => onChange(applyRefMaxToMode(profiles, defaultRefImages))}
            >
              应用到本模式已选格
            </Button>
          </div>
        )}

        <div className="video-matrix-scroll">
          <table className="video-matrix-table" aria-label={`${activeMeta.label} 规格矩阵`}>
            <thead>
              <tr>
                <th scope="col">时长 \ 画幅</th>
                {videoRatios.map((ratio) => (
                  <th key={ratio} scope="col">
                    <button
                      type="button"
                      className="video-matrix-axis-btn"
                      disabled={disabled}
                      title={`整列切换 ${ratio}`}
                      onClick={() =>
                        onChange(
                          toggleVideoRatioColumn(profiles, activeMode, ratio, defaultRefImages),
                        )
                      }
                    >
                      {ratio}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {videoDurations.map((duration) => (
                <tr key={duration}>
                  <th scope="row">
                    <button
                      type="button"
                      className="video-matrix-axis-btn"
                      disabled={disabled}
                      title={`整行切换 ${duration} 秒`}
                      onClick={() =>
                        onChange(
                          toggleVideoDurationRow(profiles, activeMode, duration, defaultRefImages),
                        )
                      }
                    >
                      {duration} 秒
                    </button>
                  </th>
                  {videoRatios.map((ratio) => {
                    const current = profiles.find(
                      (p) => p.mode === activeMode && p.duration === duration && p.ratio === ratio,
                    );
                    const active = Boolean(current);
                    return (
                      <td key={ratio}>
                        <div className={`video-matrix-cell${active ? ' is-on' : ''}`}>
                          <button
                            type="button"
                            className="video-matrix-toggle"
                            disabled={disabled}
                            aria-pressed={active}
                            aria-label={`${activeMeta.label} ${duration}秒 ${ratio}`}
                            onClick={() =>
                              onChange(
                                toggleVideoCell(
                                  profiles,
                                  activeMode,
                                  duration,
                                  ratio,
                                  defaultRefImages,
                                ),
                              )
                            }
                          >
                            <strong>{active ? '支持' : '未选'}</strong>
                            {!active && <span className="settings-note">点击启用</span>}
                            {active && activeMode !== 'reference' && (
                              <span className="settings-note">
                                {activeMode === 'text' ? '0 张图' : '1 张图'}
                              </span>
                            )}
                          </button>
                          {active && activeMode === 'reference' && current && (
                            <div className="video-matrix-stepper">
                              <button
                                type="button"
                                disabled={disabled || current.maxImages <= 1}
                                aria-label={`减少 ${duration}秒 ${ratio} 参考图上限`}
                                onClick={() =>
                                  onChange(stepVideoRefImages(profiles, duration, ratio, -1))
                                }
                              >
                                -
                              </button>
                              <span className="tabular-nums">≤{current.maxImages}</span>
                              <button
                                type="button"
                                disabled={disabled || current.maxImages >= 7}
                                aria-label={`增加 ${duration}秒 ${ratio} 参考图上限`}
                                onClick={() =>
                                  onChange(stepVideoRefImages(profiles, duration, ratio, 1))
                                }
                              >
                                +
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="video-coverage-panel">
        <div className="video-coverage-head">
          <strong>实时用户端视频工具覆盖检测</strong>
          {coverage.allCardsReady ? (
            <StatusBadge tone="success">三张视频卡核心档位已就绪</StatusBadge>
          ) : (
            <Button
              size="small"
              disabled={disabled}
              onClick={() => onChange(applyVideoPreset(profiles, 'cover_all_cards'))}
            >
              补齐缺失档位
            </Button>
          )}
        </div>
        <div className="video-coverage-grid">
          <div className={`video-coverage-card${coverage.text.length ? ' is-ready' : ''}`}>
            <div className="video-coverage-card-top">
              <span>文生视频</span>
              <StatusBadge tone={coverage.text.length ? 'success' : 'neutral'}>
                {coverage.text.length ? `${coverage.text.length} 档可用` : '未启用'}
              </StatusBadge>
            </div>
            <span className="settings-note">
              {coverage.text.length
                ? coverage.text.map((o) => `${o.duration}秒 ${o.ratio}`).join('、')
                : '需在「文生视频」模式勾选至少 1 格'}
            </span>
          </div>
          <div className={`video-coverage-card${coverage.prompt.length ? ' is-ready' : ''}`}>
            <div className="video-coverage-card-top">
              <span>提示词全能视频</span>
              <StatusBadge tone={coverage.prompt.length ? 'success' : 'warning'}>
                {coverage.prompt.length ? `${coverage.prompt.length} 档可用` : '不可用'}
              </StatusBadge>
            </div>
            <span className="settings-note">
              {coverage.prompt.length
                ? coverage.prompt
                    .slice(0, 4)
                    .map((o) => `${o.duration}秒 ${o.ratio}(≤${o.maxImages})`)
                    .join('、') +
                  (coverage.prompt.length > 4 ? ` 等 ${coverage.prompt.length} 档` : '')
                : '需勾选首帧或参考图模式'}
            </span>
          </div>
          <div className={`video-coverage-card${coverage.roomComplete ? ' is-ready' : ''}`}>
            <div className="video-coverage-card-top">
              <span>单图房型视频</span>
              <StatusBadge tone={coverage.roomComplete ? 'success' : 'warning'}>
                {coverage.room.length ? `${coverage.room.length} 档可用` : '不可用'}
              </StatusBadge>
            </div>
            <span className="settings-note">
              {coverage.room.length
                ? coverage.room.map((o) => `${o.duration}秒 ${o.ratio}`).join('、')
                : '需勾选 10 秒或 15 秒的首帧或参考图规格'}
            </span>
          </div>
          <div className={`video-coverage-card${coverage.highlightsComplete ? ' is-ready' : ''}`}>
            <div className="video-coverage-card-top">
              <span>列表／亮点视频</span>
              <StatusBadge tone={coverage.highlightsComplete ? 'success' : 'warning'}>
                {coverage.highlights.length}/2 档
              </StatusBadge>
            </div>
            <span className="settings-note">
              {coverage.highlights.length
                ? coverage.highlights
                    .map((o) => `${o.duration}秒 ${o.ratio}(需${o.maxImages}图)`)
                    .join('、')
                : '需「多图参考」16:9：10秒需 ≥5 张，15秒需 ≥7 张'}
            </span>
          </div>
        </div>

        <div>
          <button
            type="button"
            className="text-link-button"
            onClick={() => setShowRawList((prev) => !prev)}
          >
            {showRawList ? '收起' : '查看'}已选 {profiles.length} 条底层规格明细
          </button>
          {showRawList && (
            <div className="video-raw-list">
              {profiles.length === 0 ? (
                <span>暂未勾选任何视频规格</span>
              ) : (
                profiles.map((p, index) => (
                  <div key={`${p.mode}:${p.duration}:${p.ratio}`}>
                    #{index + 1} {MODE_LABELS[p.mode]} · {p.duration} 秒 · {p.ratio} · maxImages=
                    {p.maxImages}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
