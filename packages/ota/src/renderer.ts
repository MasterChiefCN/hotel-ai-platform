import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp, { type OverlayOptions } from 'sharp';
import { z } from 'zod';
import { requireActiveSubscription, lockAccount } from '../../billing/src/credits';
import { listingSchema, listingMaterialIds, type ListingForm } from '../../contracts/src/ota';
import { Ota, otaFail } from './service';
import { MATERIAL_IMAGE_MAX_BYTES } from '../../contracts/src/materials';
import { BillingError } from '../../billing/src/calendar';
import { digest } from '../../materials/src/images';

type Rect = [number, number, number, number];
const rect = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const runtimeSchema = z.object({
  canvas_width: z.literal(1000),
  hero: z.object({
    height: z.number(),
    background: z.string(),
    overlay: z.string(),
    photo_rect: rect,
    text_rect: rect,
  }),
  gallery: z.object({
    height: z.number(),
    assets: z.record(z.string(), z.string()),
    photo_windows: z.record(z.string(), z.array(rect)),
  }),
  section: z.object({
    variant_heights: z.record(z.string(), z.record(z.string(), z.number())),
    mode_sequence: z.array(z.string()),
    assets: z.record(z.string(), z.record(z.string(), z.string())),
    photo_windows: z.record(z.string(), z.record(z.string(), z.array(rect))),
    text_rects: z.record(z.string(), z.record(z.string(), rect)),
  }),
  footer: z.object({ height: z.number(), asset: z.string(), text_rect: rect }),
});
const assets = resolve(process.cwd(), 'packages/ota/assets');
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
const palette = {
  business: {
    page: '#F4EFE4',
    title: '#0B2232',
    body: '#536068',
    accent: '#B89552',
    hero: '#FFF9EE',
  },
  couple: {
    page: '#FFF2EC',
    title: '#7A2F25',
    body: '#654D47',
    accent: '#D97861',
    hero: '#FFF9F3',
  },
  fashion: {
    page: '#F4E8DF',
    title: '#201817',
    body: '#665A54',
    accent: '#B97055',
    hero: '#FFF7F0',
  },
};

const sectionLabels = {
  accommodation: '住宿',
  dining: '餐饮',
  leisure: '玩乐',
  meetings: '会议宴会',
  family: '亲子',
  features: '特色展示',
} satisfies Record<ListingForm['sections'][number]['type'], string>;

async function rasterText(
  value: string,
  width: number,
  size: number,
  color: string,
  options: {
    serif?: boolean;
    align?: 'left' | 'centre';
    weight?: 'semibold' | 'bold';
    spacing?: number;
  } = {},
) {
  const { serif = false, align = 'left', weight, spacing = Math.round(size * 0.38) } = options;
  const family = serif ? 'Noto Serif SC' : 'Noto Sans SC';
  const fontfile = join(
    assets,
    'fonts',
    serif ? 'NotoSerifSC-Variable.ttf' : 'NotoSansSC-Regular.otf',
  );
  return sharp({
    text: {
      text: `<span foreground="${color}"${weight ? ` weight="${weight}"` : ''}>${escape(value)}</span>`,
      font: `${family} ${size}`,
      fontfile,
      width,
      rgba: true,
      spacing,
      align,
      wrap: 'word-char',
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

async function sectionHeading(
  value: string,
  width: number,
  size: number,
  color: string,
  weight: 'semibold' | 'bold',
) {
  const options = { serif: true, weight, spacing: 6 } as const;
  let heading = await rasterText(value, width, size, color, options);
  if (heading.info.height < size * 1.45 || /[\r\n]/.test(value)) return heading;
  // Narrow wrapped headings until another line would be needed. Keep the font size and wording.
  const maxHeight = heading.info.height + Math.round(size / 3);
  let narrow = Math.ceil(width / 2);
  let wide = width;
  while (wide - narrow > 12) {
    const candidateWidth = Math.floor((narrow + wide) / 2);
    const candidate = await rasterText(value, candidateWidth, size, color, options);
    if (candidate.info.height > maxHeight) {
      narrow = candidateWidth;
    } else {
      wide = candidateWidth;
      heading = candidate;
    }
  }
  return heading;
}

function highlightMark(style: ListingForm['style'], index: number, accent: string) {
  const shapes = [
    style === 'couple' ? 'M17 24 10 17C6 12 13 8 17 14 21 8 28 12 24 17Z' : 'M10 17 15 22 24 12',
    'M17 9 24 17 17 25 10 17Z',
    'M12 17h10M17 12v10',
  ];
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34"><g fill="none" stroke="${accent}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><circle cx="17" cy="17" r="15.5"/><path d="${shapes[index]}"/></g></svg>`,
  );
}

async function sectionText(
  section: ListingForm['sections'][number],
  box: Rect,
  style: ListingForm['style'],
  dark: boolean,
  ordinal: number,
) {
  const [left, top, right, bottom] = box;
  const width = right - left;
  const colors = palette[style];
  const title = dark ? colors.hero : colors.title;
  const body = dark ? (style === 'fashion' ? '#F2E3D9' : '#E7EDF0') : colors.body;
  const accent = dark ? (style === 'fashion' ? '#E3AB93' : '#E1C492') : colors.accent;
  const labelColor = dark
    ? accent
    : { business: '#795D2D', couple: '#9B4D40', fashion: '#8E4A38' }[style];
  const overlays: OverlayOptions[] = [];
  let cursor = 0;

  const label = sectionLabels[section.type];
  const kicker = await rasterText(
    style === 'fashion' ? `${String(ordinal + 1).padStart(2, '0')} / ${label}` : label,
    width,
    24,
    labelColor,
    { weight: 'semibold' },
  );
  overlays.push({ input: kicker.data, left, top: cursor });
  cursor += kicker.info.height + (style === 'couple' ? 25 : 19);

  const heading = await sectionHeading(
    section.title,
    width,
    { business: 50, couple: 51, fashion: 54 }[style],
    title,
    style === 'business' ? 'bold' : 'semibold',
  );
  overlays.push({ input: heading.data, left, top: cursor });
  cursor += heading.info.height + 12;
  overlays.push({
    input: {
      create: { width: style === 'fashion' ? 42 : 68, height: 3, channels: 4, background: accent },
    },
    left,
    top: cursor,
  });
  cursor += 3;

  if (section.description) {
    cursor += 20;
    const paragraph = await rasterText(section.description, width, 35, body, { spacing: 8 });
    overlays.push({ input: paragraph.data, left, top: cursor });
    cursor += paragraph.info.height;
  }

  if (section.highlights.length) cursor += section.description ? 26 : 22;
  const markSize = 34;
  const labelInset = 49;
  for (const [index, value] of section.highlights.entries()) {
    const item = await rasterText(value, width - labelInset, 31, title, { spacing: 6 });
    const rowHeight = Math.max(markSize, item.info.height);
    overlays.push(
      {
        input: highlightMark(style, index, accent),
        left,
        top: cursor + Math.floor((rowHeight - markSize) / 2),
      },
      {
        input: item.data,
        left: left + labelInset,
        top: cursor + Math.floor((rowHeight - item.info.height) / 2),
      },
    );
    cursor += rowHeight;
    if (index < section.highlights.length - 1) cursor += 15;
  }

  const spare = bottom - top - cursor;
  const inset = Math.min(30, Math.floor(Math.max(0, spare) / 5));
  return {
    extraHeight: Math.max(0, -spare),
    overlays: overlays.map((overlay) => ({ ...overlay, top: top + inset + overlay.top! })),
  };
}

// Add space below the photo windows so the original frames and bottom ornaments keep their shape.
async function sectionLayer(
  input: Buffer,
  height: number,
  box: Rect,
  windows: Rect[],
  extraHeight: number,
  top: number,
): Promise<OverlayOptions[]> {
  if (!extraHeight) return [{ input, left: 0, top }];
  const end = box[3];
  const start = Math.max(end - 32, ...windows.map((window) => window[3] + 2));
  const band = end - start;
  const [upper, middle, lower] = await Promise.all([
    sharp(input).extract({ left: 0, top: 0, width: 1000, height: start }).png().toBuffer(),
    sharp(input)
      .extract({ left: 0, top: start, width: 1000, height: band })
      .resize(1000, band + extraHeight, { fit: 'fill', kernel: 'cubic' })
      .png()
      .toBuffer(),
    sharp(input)
      .extract({ left: 0, top: end, width: 1000, height: height - end })
      .png()
      .toBuffer(),
  ]);
  return [
    { input: upper, left: 0, top },
    { input: middle, left: 0, top: top + start },
    { input: lower, left: 0, top: top + end + extraHeight },
  ];
}

/** Original V5 transparent image layers and exact photo windows, rendered in Node. */
export async function renderListing(
  input: ListingForm,
  format: 'jpg' | 'png',
  image: (id: string) => Promise<Buffer>,
): Promise<Buffer> {
  const form = listingSchema.parse(input),
    folder = join(assets, 'listing_templates', form.style),
    layout = runtimeSchema.parse(
      JSON.parse(await readFile(join(folder, 'template-assets.json'), 'utf8')),
    ),
    colors = palette[form.style];
  const composite: OverlayOptions[] = [];
  let y = 0;
  const readLayer = (name: string) => {
    if (!/^[a-z0-9-]+\.png$/.test(name)) throw new Error('Invalid bundled layer');
    return readFile(join(folder, name));
  };
  const layer = async (name: string, top: number) => {
    composite.push({ input: await readLayer(name), left: 0, top });
  };
  const cover = async (id: string, box: Rect, offset: number, hero = false) => {
    const [left, top, right, bottom] = box,
      w = right - left,
      h = bottom - top;
    let bytes = await sharp(await image(id), { limitInputPixels: 16777216 })
      .rotate()
      .resize(w, h, { fit: 'cover' })
      .png()
      .toBuffer();
    if (hero) {
      const mask = Buffer.from(
        `<svg width="${w}" height="${h}"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="white" stop-opacity="0.85"/><stop offset="0.62" stop-color="white" stop-opacity="0.75"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#fade)"/></svg>`,
      );
      bytes = await sharp(bytes)
        .ensureAlpha()
        .composite([{ input: mask, blend: 'dest-in' }])
        .png()
        .toBuffer();
    }
    composite.push({ input: bytes, left, top: offset + top });
  };
  const drawText = async (
    value: string,
    x: number,
    top: number,
    width: number,
    maxHeight: number,
    size: number,
    color: string,
    serif = false,
    align: 'left' | 'centre' = 'left',
  ) => {
    if (!value.trim()) return 0;
    let fontSize = size;
    while (fontSize >= Math.max(14, Math.ceil(size * 0.7))) {
      const rendered = await rasterText(value, width, fontSize, color, { serif, align });
      if (rendered.info.height > maxHeight) {
        fontSize -= 2;
        continue;
      }
      composite.push({
        input: rendered.data,
        left: align === 'centre' ? x + Math.floor((width - rendered.info.width) / 2) : x,
        top,
      });
      return rendered.info.height;
    }
    otaFail('文案超出当前版式，请精简标题或描述');
  };
  const heroText = async (box: Rect, kicker: string) => {
    const [left, top, right, bottom] = box,
      w = right - left;
    let cursor = top;
    cursor += (await drawText(kicker, left, cursor, w, 35, 15, '#D5BFA5')) + 40;
    cursor += (await drawText(form.title, left, cursor, w, 245, 56, colors.hero, true)) + 28;
    await drawText(
      form.description,
      left,
      cursor,
      w,
      Math.max(30, bottom - cursor - 60),
      22,
      '#FFF3E7',
    );
  };
  await layer(layout.hero.background, y);
  if (form.heroId) await cover(form.heroId, layout.hero.photo_rect, y, true);
  await layer(layout.hero.overlay, y);
  await heroText(
    layout.hero.text_rect,
    {
      business: '品质商务 · 安然入宿',
      couple: '温柔时光 · 相伴而行',
      fashion: '城市漫游 · 自在停留',
    }[form.style],
  );
  y += layout.hero.height;
  if (form.galleryIds.length) {
    const windows = layout.gallery.photo_windows[String(form.galleryIds.length)]!;
    for (const [i, id] of form.galleryIds.entries()) await cover(id, windows[i]!, y);
    await layer(layout.gallery.assets[String(form.galleryIds.length)]!, y);
    y += layout.gallery.height;
  }
  let ordinal = 0;
  for (const section of form.sections) {
    if (!section.description && !section.materialIds.length && !section.highlights.length) continue;
    const chapter =
      form.style === 'business' && section.type === 'features'
        ? 'chapter-6'
        : layout.section.mode_sequence[ordinal % layout.section.mode_sequence.length]!;
    const variant =
      section.materialIds.length < 3
        ? String(section.materialIds.length)
        : ordinal % 2 === 0
          ? '3-left'
          : '3-right';
    const height = layout.section.variant_heights[chapter]![variant]!,
      windows = layout.section.photo_windows[chapter]![variant]!,
      box = layout.section.text_rects[chapter]![variant]!;
    const number = Number(chapter.split('-').at(-1));
    const dark =
      (form.style === 'business' && number === 6) || (form.style === 'fashion' && number % 2 === 0);
    const { extraHeight, overlays } = await sectionText(section, box, form.style, dark, ordinal);
    if (y + height + extraHeight + layout.footer.height > 9000)
      otaFail('长图超过9000像素，请减少正文内容');
    for (const [i, id] of section.materialIds.entries()) await cover(id, windows[i]!, y);
    composite.push(
      ...(await sectionLayer(
        await readLayer(layout.section.assets[chapter]![variant]!),
        height,
        box,
        windows,
        extraHeight,
        y,
      )),
      ...overlays.map((overlay) => ({ ...overlay, top: y + overlay.top! })),
    );
    y += height + extraHeight;
    ordinal++;
  }
  await layer(layout.footer.asset, y);
  const [footerLeft, footerTop, footerRight, footerBottom] = layout.footer.text_rect;
  await drawText(
    '期待与您相遇',
    footerLeft,
    y + footerTop + 20,
    footerRight - footerLeft,
    footerBottom - footerTop - 25,
    30,
    colors.hero,
    true,
    'centre',
  );
  y += layout.footer.height;
  if (y > 9000) otaFail('长图超过9000像素，请减少正文内容');
  const canvas = sharp({
    create: { width: 1000, height: y, channels: 3, background: colors.page },
  }).composite(composite);
  const bytes =
    format === 'jpg'
      ? await canvas.jpeg({ quality: 92, mozjpeg: true }).toBuffer()
      : await canvas.png({ compressionLevel: 9 }).toBuffer();
  if (bytes.length > 20000000) otaFail('导出超过20MB，请减少图片或改用JPG');
  return bytes;
}

export class OtaRenderer {
  constructor(readonly ota: Ota) {}
  async tick(enqueue: (id: string) => Promise<unknown>) {
    const now = new Date();
    const tasks = await this.ota.db.otaRender.findMany({
      where: { OR: [{ status: 'PENDING' }, { status: 'RUNNING', leaseUntil: { lte: now } }] },
      take: 10,
      orderBy: { createdAt: 'asc' },
    });
    for (const task of tasks) await enqueue(task.id);
  }
  async process(id: string) {
    const token = randomUUID(),
      db = this.ota.db,
      materials = this.ota.engine.materials;
    const task = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "OtaRender" WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.otaRender.findUnique({ where: { id } });
      if (
        !row ||
        !['PENDING', 'RUNNING'].includes(row.status) ||
        (row.status === 'RUNNING' && row.leaseUntil! > new Date())
      )
        return null;
      const completed = await tx.material.findFirst({
        where: { id, userId: row.userId, source: 'OTA_RENDER', state: 'READY' },
      });
      if (completed) {
        await tx.otaRender.update({
          where: { id },
          data: {
            status: 'SUCCEEDED',
            materialId: completed.id,
            leaseUntil: null,
            token: null,
            errorCode: null,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: row.userId,
            action: 'ota.renderRecovered',
            targetType: 'OtaRender',
            targetId: id,
            detail: {},
          },
        });
        return null;
      }
      if (row.attempts >= 3) {
        await tx.otaRender.update({
          where: { id },
          data: {
            status: 'FAILED',
            leaseUntil: null,
            token: null,
            errorCode: 'RENDER_RETRIES_EXHAUSTED',
          },
        });
        return { ...row, exhausted: true };
      }
      return {
        ...(await tx.otaRender.update({
          where: { id },
          data: {
            status: 'RUNNING',
            token,
            leaseUntil: new Date(Date.now() + 300000),
            attempts: { increment: 1 },
            errorCode: null,
          },
        })),
        exhausted: false,
      };
    });
    if (!task) return;
    if (task.exhausted) {
      await this.release(task.userId, id);
      return;
    }
    try {
      await db.$transaction(async (tx) => {
        await lockAccount(tx, task.userId);
        const user = await tx.user.findUniqueOrThrow({ where: { id: task.userId } });
        if (user.status !== 'ACTIVE') otaFail('账号不可用', 403);
        await requireActiveSubscription(tx, task.userId);
      });
      const revision = await db.otaRevision.findUniqueOrThrow({ where: { id: task.revisionId } });
      // Deleted records remain hidden, but already-authorized deterministic jobs can finish.
      const view = await this.ota.revision(task.userId, revision.id, true);
      if (view.formatError || (view.generation && view.generation.status !== 'SUCCEEDED'))
        otaFail('AI文案尚未完成或结构无效');
      const content = view.output?.listing ?? view.form.listing!;
      const allowed = await materials.check(db, task.userId, listingMaterialIds(content));
      const bytes = await renderListing(
        content,
        task.format as 'jpg' | 'png',
        async (materialId) => {
          const material = allowed.find((m) => m.id === materialId);
          if (!material) otaFail('图片不属于本次排版');
          const file = material.files.find((f) => f.role === 'ORIGINAL' && f.state === 'READY');
          if (!file) otaFail('素材原图不可用');
          const store = await this.ota.engine.storage.forAsset(file);
          if (!store.get) otaFail('存储不支持读取');
          const bytes = await store.get(
            file.objectKey,
            material.source === 'OTA_RENDER' ? 20000000 : MATERIAL_IMAGE_MAX_BYTES,
          );
          if (BigInt(bytes.length) !== file.sizeBytes || file.sha256 !== digest(bytes))
            otaFail('素材原图不完整或已损坏');
          return bytes;
        },
      );
      const materialId = await materials.saveOtaRender(task.userId, id, token, bytes);
      await db.$transaction(async (tx) => {
        await materials.lock(tx, task.userId);
        const changed = await tx.otaRender.updateMany({
          where: { id, status: 'RUNNING', token },
          data: { status: 'SUCCEEDED', materialId, leaseUntil: null, token: null, errorCode: null },
        });
        if (changed.count)
          await tx.auditLog.create({
            data: {
              actorId: task.userId,
              action: 'ota.rendered',
              targetType: 'OtaRender',
              targetId: id,
              detail: { format: task.format, sizeBytes: bytes.length },
            },
          });
      });
    } catch (error) {
      const final = error instanceof BillingError || task.attempts >= 3;
      const errorCode =
        error instanceof BillingError
          ? error.status === 402 || error.status === 403
            ? 'RENDER_ACCESS_EXPIRED'
            : error.message.includes('文案')
              ? 'RENDER_TEXT_OVERFLOW'
              : error.message.includes('20MB')
                ? 'RENDER_OUTPUT_TOO_LARGE'
                : error.message.includes('素材') || error.message.includes('图片')
                  ? 'RENDER_MATERIAL_UNAVAILABLE'
                  : 'RENDER_INVALID_INPUT'
          : 'RENDER_FAILED';
      const changed = await db.otaRender.updateMany({
        where: { id, status: 'RUNNING', token },
        data: {
          status: final ? 'FAILED' : 'PENDING',
          leaseUntil: null,
          token: null,
          errorCode,
        },
      });
      if (changed.count && final) await this.release(task.userId, id);
    }
  }
  private async release(userId: string, id: string) {
    await this.ota.db.$transaction(async (tx) => {
      await this.ota.engine.materials.lock(tx, userId);
      const material = await tx.material.findUnique({ where: { id } });
      if (material?.state === 'UPLOADING')
        await tx.material.update({
          where: { id },
          data: { state: 'DELETING', leaseUntil: null, cleanupError: 'RENDER_FAILED' },
        });
      else if (!material) await this.ota.engine.materials.resolve(tx, 'ota-render:' + id, 0n);
    });
  }
}
