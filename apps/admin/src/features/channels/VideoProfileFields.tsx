import { Button, InputNumber, Select, Space } from 'antd';
import {
  videoDurations,
  videoRatios,
  type VideoProfile,
} from '../../../../../packages/contracts/src/video-tools';

const modes = [
  { value: 'text', label: '文生视频' },
  { value: 'first_frame', label: '首帧' },
  { value: 'reference', label: '参考图' },
] satisfies { value: VideoProfile['mode']; label: string }[];

export function VideoProfileFields({
  profiles,
  disabled,
  onChange,
}: {
  profiles: VideoProfile[];
  disabled: boolean;
  onChange(profiles: VideoProfile[]): void;
}) {
  function update(index: number, profile: VideoProfile) {
    onChange(profiles.map((current, position) => (position === index ? profile : current)));
  }
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <p className="settings-note">
        每行配置一个上游支持的输入模式、时长和画幅组合。文生视频无需图片，首帧固定一张图。
      </p>
      {profiles.map((profile, i) => (
        <Space wrap key={i}>
          <Select
            aria-label={`规格 ${i + 1} 输入模式`}
            disabled={disabled}
            value={profile.mode}
            options={modes}
            onChange={(mode) =>
              update(i, {
                ...profile,
                mode,
                maxImages:
                  mode === 'text' ? 0 : Math.max(1, mode === 'first_frame' ? 1 : profile.maxImages),
              })
            }
          />
          <Select
            aria-label={`规格 ${i + 1} 时长`}
            disabled={disabled}
            value={profile.duration}
            options={videoDurations.map((duration) => ({
              value: duration,
              label: `${duration} 秒`,
            }))}
            onChange={(duration) => update(i, { ...profile, duration })}
          />
          <Select
            aria-label={`规格 ${i + 1} 画幅`}
            disabled={disabled}
            value={profile.ratio}
            options={videoRatios.map((ratio) => ({ value: ratio, label: ratio }))}
            onChange={(ratio) => update(i, { ...profile, ratio })}
          />
          {profile.mode !== 'text' && (
            <InputNumber
              aria-label={`规格 ${i + 1} 最多参考图`}
              disabled={disabled || profile.mode === 'first_frame'}
              min={1}
              max={7}
              precision={0}
              value={profile.maxImages}
              onChange={(maxImages) => {
                if (maxImages) update(i, { ...profile, maxImages });
              }}
            />
          )}
          <Button
            aria-label={`移除规格 ${i + 1}`}
            disabled={disabled}
            onClick={() => onChange(profiles.filter((_, position) => position !== i))}
          >
            移除
          </Button>
        </Space>
      ))}
      <Button
        disabled={disabled || profiles.length >= 36}
        onClick={() =>
          onChange([...profiles, { duration: 5, ratio: '16:9', maxImages: 1, mode: 'first_frame' }])
        }
      >
        添加视频规格
      </Button>
    </Space>
  );
}
