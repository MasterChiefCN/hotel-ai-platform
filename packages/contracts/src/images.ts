// 1K 输出规格由平台统一定义，不允许通过管理接口加入更高分辨率。
export const IMAGE_SIZES = [
  { ratio: '1:1', size: '1024x1024' },
  { ratio: '16:9', size: '1824x1024' },
  { ratio: '9:16', size: '1024x1824' },
  { ratio: '4:3', size: '1360x1024' },
  { ratio: '3:4', size: '1024x1360' },
  { ratio: '3:2', size: '1536x1024' },
  { ratio: '2:3', size: '1024x1536' },
  { ratio: '4:5', size: '1024x1280' },
  { ratio: '5:4', size: '1280x1024' },
  { ratio: '21:9', size: '2048x878' },
] as const;
export const defaultImageSizes = IMAGE_SIZES.map((item) => item.size);
export function imageSizeLabel(size: string) {
  if (size === 'auto') return '自动';
  const preset = IMAGE_SIZES.find((item) => item.size === size);
  return preset ? `${preset.ratio} · ${size.replace('x', ' × ')} · 1K` : size;
}
