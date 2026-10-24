import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { REFERENCE_MAX_BYTES } from '../../contracts/src/references';
import { BillingError } from '../../billing/src/calendar';

// 完整解码再编码，拒绝伪造格式/压缩炸弹/动画，去除 EXIF 等元数据。
export async function normalizeReferenceImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > REFERENCE_MAX_BYTES)
    throw new BillingError(400, '参考图不能超过 10 MiB');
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
    const { data, info } = await image.rotate().toBuffer({ resolveWithObject: true });
    if (!data.length || data.length > REFERENCE_MAX_BYTES) throw new Error();
    return {
      bytes: data,
      width: info.width,
      height: info.height,
      contentType: `image/${metadata.format}`,
      extension: metadata.format === 'jpeg' ? 'jpg' : metadata.format!,
      sha256: createHash('sha256').update(data).digest('hex'),
    };
  } catch {
    throw new BillingError(
      400,
      '参考图须为有效的静态 JPEG、PNG 或 WebP，最长边 8192 像素、最多 1600 万像素',
    );
  }
}
