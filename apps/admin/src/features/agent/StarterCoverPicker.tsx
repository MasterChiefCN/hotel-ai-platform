import { useRef } from 'react';
import { Button, Radio } from 'antd';
import {
  agentStarterLimits,
  isStarterImage,
  starterCovers,
  starterImagePrefix,
  starterPresets,
  type AgentStarterCover,
  type StarterImage,
} from '../../../../../packages/contracts/src/agent-starters';
import { Icon } from '../../design-system/icons';
import { toast } from '../../shared/toast';

export function StarterThumbnail({ cover }: { cover: AgentStarterCover }) {
  if (cover === 'icon') return <Icon name="image" size={22} />;
  const src = isStarterImage(cover)
    ? cover
    : new URL(`../../../../web/public/agent-starters/${cover}.webp`, import.meta.url).href;
  return <img src={src} alt="" width={56} height={42} className="starter-thumbnail" />;
}

// Store only a small thumbnail in the shared settings, never the original file.
async function makeThumbnail(file: File): Promise<StarterImage> {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw new Error('请选择 10 MB 以内的 PNG、JPEG 或 WebP 图片');
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 400 / image.width, 300 / image.height);
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (context) {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.9, 0.75, 0.55, 0.35, 0.18]) {
        const url = canvas.toDataURL('image/webp', quality);
        if (url.startsWith(starterImagePrefix) && url.length <= agentStarterLimits.coverLength)
          return url as StarterImage;
      }
    }
    throw new Error('无法压缩配图，请选择更小的图片');
  } finally {
    image.close();
  }
}

export function StarterCoverPicker({
  value = 'icon',
  onChange,
  onBusy,
  busy,
}: {
  value?: AgentStarterCover;
  onChange?: (value: AgentStarterCover) => void;
  onBusy: (busy: boolean) => void;
  busy: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const custom = isStarterImage(value);
  async function upload(file: File) {
    onBusy(true);
    try {
      onChange?.(await makeThumbnail(file));
    } catch (e) {
      toast.error(
        e instanceof Error && !(e instanceof DOMException) ? e.message : '图片读取失败，请更换图片',
      );
    } finally {
      onBusy(false);
    }
  }
  return (
    <>
      <Radio.Group
        className="agent-starter-icon-picker starter-cover-picker"
        aria-label="卡片配图"
        value={custom ? 'custom' : value}
        onChange={(event) => onChange?.(event.target.value)}
      >
        {starterPresets.map((key) => (
          <Radio.Button key={key} value={key}>
            <span className="agent-starter-icon-option">
              <StarterThumbnail cover={key} />
              {starterCovers[key].title}
            </span>
          </Radio.Button>
        ))}
        <Radio.Button value="icon">
          <span className="agent-starter-icon-option">
            <Icon name="image" size={24} />
            使用图标
          </span>
        </Radio.Button>
        {custom && (
          <Radio.Button value="custom">
            <span className="agent-starter-icon-option">
              <StarterThumbnail cover={value} />
              自定义
            </span>
          </Radio.Button>
        )}
      </Radio.Group>
      <input
        type="file"
        style={{ display: 'none' }}
        aria-label="自定义配图"
        ref={input}
        accept="image/jpeg,image/png,image/webp"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }}
      />
      <Button loading={busy} onClick={() => input.current?.click()}>
        {custom ? '更换配图' : '上传配图'}
      </Button>
    </>
  );
}
