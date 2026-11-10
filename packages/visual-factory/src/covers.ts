import sharp from 'sharp';
import { createHash, randomUUID } from 'node:crypto';
import { BillingError } from '../../billing/src/calendar';
import type { VisualCoverSlot } from '../../contracts/src/visual-factory';

// 卡片图框是 1.4 的横版（前台约 328×234），这里按两倍出 700×500，居中裁掉竖屏图多余的上、下。
export const CARD_COVER_WIDTH = 700;
export const CARD_COVER_HEIGHT = 500;
export const CARD_COVER_MAX_BYTES = 10 * 1024 * 1024;

/** 平台卡面保存在共享本地持久卷，不随个人素材的 COS 配置切换。每次上传独立键，冲突请求不能覆盖现用图。 */
export function coverKey(templateKey: string, slot: VisualCoverSlot) {
  return `hotel-ai/users/card-covers/${templateKey}-${slot}-${randomUUID()}.webp`;
}

export async function prepareCardCover(bytes: Buffer) {
  if (!bytes.length || bytes.length > CARD_COVER_MAX_BYTES)
    throw new BillingError(400, '卡面图不能超过 10 MiB');
  try {
    const image = sharp(bytes, { limitInputPixels: 16777216, failOn: 'warning', animated: true });
    const metadata = await image.metadata();
    if (
      !['jpeg', 'png', 'webp'].includes(metadata.format ?? '') ||
      !metadata.width ||
      !metadata.height ||
      metadata.width > 8192 ||
      metadata.height > 8192 ||
      (metadata.pages ?? 1) !== 1
    )
      throw new Error();
    const { data, info } = await image
      .rotate()
      .resize({
        width: CARD_COVER_WIDTH,
        height: CARD_COVER_HEIGHT,
        fit: 'cover',
        position: 'centre',
      })
      .webp({ quality: 78 })
      .toBuffer({ resolveWithObject: true });
    if (!data.length) throw new Error();
    return {
      bytes: data,
      width: info.width,
      height: info.height,
      contentType: 'image/webp',
      sha256: createHash('sha256').update(data).digest('hex'),
    };
  } catch {
    throw new BillingError(
      400,
      '卡面图须为有效的静态 JPEG、PNG 或 WebP，最长边 8192 像素、最多 1600 万像素',
    );
  }
}
