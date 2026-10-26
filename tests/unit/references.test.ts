import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { normalizeReferenceImage } from '../../packages/storage/src/reference-image';
import { budget, generationInput } from '../../packages/generation/src/pricing';
import { creditRatesSchema } from '../../packages/contracts/src/prices';

describe('参考图格式和预算边界', () => {
  it('JPEG/PNG/WebP 均完整解码并去除 EXIF，方向归一化', async () => {
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      const bytes = await sharp({
        create: { width: 10, height: 20, channels: 3, background: 'white' },
      })
        .toFormat(format)
        .withMetadata({ orientation: 6 })
        .toBuffer();
      const ref = await normalizeReferenceImage(bytes);
      expect(ref).toMatchObject({ width: 20, height: 10, contentType: `image/${format}` });
      expect((await sharp(ref.bytes).metadata()).exif).toBeUndefined();
    }
  });
  it('拒绝非图片、SVG、截断数据、超过像素限制的图片', async () => {
    const valid = await sharp({
      create: { width: 10, height: 20, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    const huge = await sharp({
      create: { width: 8193, height: 2, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    const pixels = await sharp({
      create: { width: 5000, height: 5000, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    for (const bytes of [
      Buffer.from('<svg/>'),
      valid.subarray(0, 30),
      Buffer.from('not an image'),
      huge,
      pixels,
    ])
      await expect(normalizeReferenceImage(bytes)).rejects.toThrow('参考图');
  });
  it('按张计价不区分参考图，文本图片预算由真实尺寸自动估算', () => {
    const input = generationInput.parse({
      modelId: '12345678-1234-4234-9234-123456789012',
      prompt: '酒店',
      referenceIds: ['12345678-1234-4234-9234-123456789013'],
    });
    const images = creditRatesSchema.parse({
      schemaVersion: 2,
      kind: 'image-generation',
      creditsPerImage: '5',
    });
    expect(budget(images, input)).toBe(5n);
    expect(budget(images, { ...input, referenceIds: [] })).toBe(5n);
    const text = creditRatesSchema.parse({
      schemaVersion: 1,
      kind: 'text',
      inputPerMillion: '1000000',
      cachedInputPerMillion: '500000',
      outputPerMillion: '1000000',
    });
    expect(budget(text, input, [{ width: 32, height: 24 }]) - budget(text, input)).toBe(1280n);
    expect(budget(text, input, [{ width: 1024, height: 1024 }]) - budget(text, input)).toBe(2048n);
  });
});
