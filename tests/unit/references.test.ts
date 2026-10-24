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
  it('参考图生成使用独立价格；未配置时拒绝；图片预算按张数加入文本输入', () => {
    const input = generationInput.parse({
      modelId: '12345678-1234-4234-9234-123456789012',
      prompt: '酒店',
      referenceIds: ['12345678-1234-4234-9234-123456789013'],
    });
    const images = creditRatesSchema.parse({
      schemaVersion: 1,
      kind: 'image-generation',
      images: [{ size: '1024x1024', quality: 'low', credits: '5', editCredits: '9' }],
    });
    expect(budget(images, input)).toBe(9n);
    expect(budget(images, { ...input, referenceIds: [] })).toBe(5n);
    expect(() =>
      budget(
        {
          schemaVersion: 1,
          kind: 'image-generation',
          images: [{ size: '1024x1024', quality: 'low', credits: '5' }],
        },
        input,
      ),
    ).toThrow('参考图生成价格');
    const text = creditRatesSchema.parse({
      schemaVersion: 1,
      kind: 'text',
      inputPerMillion: '1000000',
      cachedInputPerMillion: '500000',
      outputPerMillion: '1000000',
    });
    expect(budget(text, input, 16384) - budget(text, { ...input, referenceIds: [] }, 16384)).toBe(
      16384n,
    );
  });
});
