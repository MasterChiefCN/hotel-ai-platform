import { test, expect, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const web = 'http://127.0.0.1:3000';
const images = new Map<string, { bytes: Buffer; type: string }>();
const requests: { cookie?: string; origin?: string; referer?: string }[] = [];
let cdn: string;
const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://localhost');
  const failure = url.searchParams.get('failure');
  if (url.searchParams.has('download')) {
    requests.push({
      cookie: req.headers.cookie,
      origin: req.headers.origin,
      referer: req.headers.referer,
    });
  }
  if (failure !== 'cors') res.setHeader('Access-Control-Allow-Origin', web);
  res.setHeader('Cache-Control', 'no-store');
  if (failure === 'status') {
    res.writeHead(503).end('Unavailable');
    return;
  }
  if (failure === 'html') {
    res.setHeader('Content-Type', 'text/html');
    res.end('<h1>CDN error</h1>');
    return;
  }
  const image = images.get(url.pathname)!;
  res.setHeader('Content-Type', image.type);
  // Deliberately no Content-Disposition: reproduce a CDN that displays images inline.
  res.end(failure === 'empty' ? undefined : image.bytes);
});

test.beforeAll(async () => {
  for (const format of ['png', 'jpeg', 'webp'] as const) {
    const bytes = await sharp({
      create: { width: 9, height: 7, channels: 3, background: '#6688aa' },
    })
      .toFormat(format)
      .toBuffer();
    images.set('/original.' + format, { bytes, type: 'image/' + format });
  }
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing CDN test port');
  cdn = 'http://127.0.0.1:' + address.port;
});

test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

async function openMaterial(page: Page, format: string) {
  const image = images.get('/original.' + format)!;
  const material = {
    id: 'download-fixture',
    name: '酒店素材.' + format,
    source: 'UPLOAD',
    state: 'READY',
    width: 9,
    height: 7,
    contentType: image.type,
    sizeBytes: String(image.bytes.length),
    totalBytes: String(image.bytes.length),
    createdAt: '2026-11-11T08:00:00Z',
    requestId: null,
    thumbnailUrl: cdn + '/original.' + format,
    cleanupError: null,
  };
  let downloadUrl = material.thumbnailUrl;
  let links = 0;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown;
    switch (path) {
      case '/api/v1/auth/me':
        json = { id: 'download-user', username: 'download_user', platformRole: 'USER' };
        break;
      case '/api/v1/billing/summary':
        json = {
          available: '0.00',
          periodUsed: '0.00',
          held: '0.00',
          subscription: null,
          grants: [],
        };
        break;
      case '/api/v1/materials':
        json = { items: [material], total: 1, page: 1 };
        break;
      case '/api/v1/materials/summary':
        json = {
          quotaBytes: '1073741824',
          usedBytes: material.totalBytes,
          reservedBytes: '0',
          availableBytes: '1073740000',
          uploadBytes: material.totalBytes,
          generatedBytes: '0',
          count: 1,
          revision: 1,
          quotaOverride: null,
        };
        break;
      case '/api/v1/materials/download-fixture/download':
        links++;
        json = { url: downloadUrl, expiresIn: null };
        break;
      default:
        await route.fulfill({ status: 404, json: { message: 'Unexpected fixture API' } });
        return;
    }
    await route.fulfill({ json });
  });
  await page.goto(web + '/dashboard/materials');
  await page.getByRole('button', { name: '预览与下载', exact: true }).click();
  const preview = page.getByRole('dialog', { name: '素材预览', exact: true });
  await expect(preview.getByRole('img')).toBeVisible();
  return {
    preview,
    image,
    links: () => links,
    setUrl: (query = '') => {
      downloadUrl = material.thumbnailUrl + '?download=1' + query;
    },
  };
}

for (const format of ['png', 'jpeg', 'webp']) {
  test(`跨域${format}原图下载保留完整字节、文件名和当前页面`, async ({ page, context }) => {
    await context.addCookies([{ name: 'session-fixture', value: 'private', url: web }]);
    const fixture = await openMaterial(page, format);
    fixture.setUrl();
    const pageCount = context.pages().length;
    const incoming = page.waitForEvent('download');
    await fixture.preview.getByRole('button', { name: '下载原图', exact: true }).click();
    const download = await incoming;
    expect(download.suggestedFilename()).toBe('酒店素材.' + (format === 'jpeg' ? 'jpg' : format));
    expect(await readFile((await download.path())!)).toEqual(fixture.image.bytes);
    expect(fixture.links()).toBe(2);
    expect(requests.at(-1)).toEqual({ cookie: undefined, origin: web, referer: undefined });
    await expect(page).toHaveURL(web + '/dashboard/materials');
    await expect(fixture.preview).toBeVisible();
    expect(context.pages()).toHaveLength(pageCount);
  });
}

test('CDN错误、空图片和CORS失败不跳转，显示错误后可以重试下载', async ({ page, context }) => {
  const fixture = await openMaterial(page, 'png');
  const button = fixture.preview.getByRole('button', { name: '下载原图', exact: true });
  const downloads: unknown[] = [];
  page.on('download', (download) => downloads.push(download));
  for (const failure of ['status', 'empty', 'html', 'cors']) {
    fixture.setUrl('&failure=' + failure);
    await button.click();
    await expect(fixture.preview.getByRole('alert')).toContainText('图片下载失败');
    await expect(button).toBeEnabled();
    await expect(page).toHaveURL(web + '/dashboard/materials');
    expect(context.pages()).toHaveLength(1);
    expect(downloads).toHaveLength(0);
  }
  fixture.setUrl();
  const incoming = page.waitForEvent('download');
  await button.click();
  const download = await incoming;
  expect(await readFile((await download.path())!)).toEqual(fixture.image.bytes);
  await expect(fixture.preview.getByRole('alert')).toHaveCount(0);
});
