import { join } from 'node:path';
import { toBuffer } from 'qrcode';
import sharp from 'sharp';

const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="980">
  <rect width="720" height="980" fill="#f7f6f1"/>
  <rect x="36" y="36" width="648" height="908" rx="22" fill="none" stroke="#d5d3c8"/>
  <rect x="60" y="65" width="600" height="422" rx="16" fill="#202823"/>
  <g opacity=".35" fill="none" stroke="#a8bea8" stroke-width="2">
    <path d="M411 446V281l71-45v210h-71Zm71 0V192l82-49v303h-82Zm82 0V239l52 38v169h-52Z"/>
    <path d="M360 446h270M448 424V301m71 123V206m71 218V273"/>
  </g>
  <g fill="none" stroke="#c8ddc8" stroke-width="2" transform="translate(100 108)">
    <path d="M3 39V13L15 6v33H3Zm12 0V6l12-4v37H15Zm12 0V11l7 4v24h-7Z"/>
  </g>
  <rect x="200" y="523" width="320" height="320" rx="16" fill="#fff"/>
</svg>`);

export async function renderPromotionPoster(url: string) {
  const fontfile = join(
    process.cwd(),
    'packages',
    'ota',
    'assets',
    'fonts',
    'NotoSansSC-Regular.otf',
  );
  const labels = [
    { text: '智宿AI', size: 27, color: '#f8f7f2', left: 151, top: 112, width: 160 },
    { text: '让酒店运营', size: 61, color: '#f8f7f2', left: 101, top: 209, width: 500 },
    { text: '更简单', size: 61, color: '#c8ddc8', left: 101, top: 300, width: 500 },
    { text: '酒店人的智能运营工作台', size: 23, color: '#d5dfd5', left: 104, top: 408, width: 440 },
    { text: '扫码注册智宿AI', size: 25, color: '#202823', left: 268, top: 871, width: 280 },
  ];
  const overlays = await Promise.all(
    labels.map(async ({ text, size, color, left, top, width }) => ({
      top,
      left,
      input: await sharp({
        text: {
          text: `<span foreground="${color}">${text}</span>`,
          font: `Noto Sans SC ${size}`,
          fontfile,
          width,
          rgba: true,
          dpi: 72,
        },
      })
        .png()
        .toBuffer(),
    })),
  );
  const qr = await toBuffer(url, { width: 300, margin: 4, errorCorrectionLevel: 'M' });
  return sharp(background)
    .composite([...overlays, { input: qr, top: 533, left: 210 }])
    .png()
    .toBuffer();
}
