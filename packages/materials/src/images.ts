import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { BillingError } from '../../billing/src/calendar';
import { MATERIAL_IMAGE_MAX_BYTES, MATERIAL_THUMB_MAX_BYTES } from '../../contracts/src/materials';
import { normalizeReferenceImage } from '../../storage/src/reference-image';

export const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export async function inspectImage(bytes: Buffer, trustedRender = false) {
  if (!bytes.length || bytes.length > (trustedRender ? 20000000 : MATERIAL_IMAGE_MAX_BYTES))
    throw new BillingError(400, '图片不能超过 16 MiB');
  try {
    const image = sharp(bytes, { limitInputPixels: 16777216, failOn: 'warning', animated: true });
    const meta = await image.metadata();
    if (
      !['png', 'jpeg', 'webp'].includes(meta.format ?? '') ||
      !meta.width ||
      !meta.height ||
      meta.width > 8192 ||
      meta.height > (trustedRender ? 9000 : 8192) ||
      (trustedRender && meta.width !== 1000) ||
      (meta.pages ?? 1) !== 1
    )
      throw new Error();
    // 完整解码，不能只根据扩展名或文件头认定模型返回的是有效图片。
    await image.clone().raw().toBuffer();
    const thumbnail = await image
      .clone()
      .rotate()
      .resize(480, 360, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 76 })
      .toBuffer();
    if (thumbnail.length > MATERIAL_THUMB_MAX_BYTES) throw new Error();
    return {
      bytes,
      width: meta.width,
      height: meta.height,
      thumbnail,
      contentType: `image/${meta.format}`,
      extension: meta.format === 'jpeg' ? 'jpg' : meta.format!,
      sha256: digest(bytes),
    };
  } catch {
    throw new BillingError(400, '图片须为有效的静态 JPEG、PNG 或 WebP，最多 1600 万像素');
  }
}
export async function prepareUpload(bytes: Buffer) {
  const normalized = await normalizeReferenceImage(bytes);
  return inspectImage(normalized.bytes);
}
export async function referenceRendition(bytes: Buffer) {
  const output = await sharp(bytes, { limitInputPixels: 16777216, failOn: 'warning' })
    .rotate()
    .resize(4096, 4096, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 90 })
    .toBuffer();
  return normalizeReferenceImage(output);
}
