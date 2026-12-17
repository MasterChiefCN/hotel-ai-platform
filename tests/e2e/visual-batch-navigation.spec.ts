import { test, expect } from '@playwright/test';
import type { VisualCatalog, VisualHistoryItem } from '../../packages/contracts/src/visual-factory';

test('批量结果逐张进入创作记录，原进度链接可恢复，并按实际张数提交', async ({ page }, info) => {
  const base = {
    scene: 'room' as const,
    category: '客房',
    version: 1,
    description: '保留原有空间与布局',
    defaultModelId: null,
    requiresReference: true,
    minReferenceImages: 1,
  };
  const catalog: VisualCatalog = {
    templates: [
      {
        ...base,
        id: 'daylight',
        key: 'room-daylight',
        versionId: 'daylight-v1',
        name: '白天补光',
        allowBatch: true,
      },
      {
        ...base,
        id: 'bedding',
        key: 'room-bedding',
        versionId: 'bedding-v1',
        name: '床品铺平',
        allowBatch: false,
      },
    ],
    generation: {
      kind: 'image-generation',
      rates: { kind: 'image-generation', schemaVersion: 2, creditsPerImage: '6.00' },
      maxReferenceImages: 1,
      imageSizes: ['1024x1024'],
      defaultImageSize: 'auto',
    },
  };
  let uploads = 0;
  let batchLimit: number | null = null;
  const submissions: { path: string; materialIds: string[] }[] = [];
  let batchListRequests = 0;
  const title = '白天补光创作 2026-11-19';
  const creations: VisualHistoryItem[] = [1, 2].map((index) => ({
    id: 'review-creation-' + index,
    title,
    scene: 'room',
    updatedAt: '2026-11-19T01:30:00.000Z',
    status: 'SUCCEEDED',
    versionCount: 1,
    thumbnailUrl: '/visual-factory/room-daylight.webp',
  }));
  const batch = {
    id: 'review-batch',
    template: { name: '白天补光' },
    items: creations.map((creation, position) => ({
      id: 'review-item-' + position,
      position,
      creationId: creation.id,
      thumbnailUrl: creation.thumbnailUrl,
      status: 'SUCCEEDED',
      charged: '6.00',
    })),
  };
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST' && path.startsWith('/api/v1/visual-factory/')) {
      submissions.push({ path, materialIds: route.request().postDataJSON().form.materialIds });
      return route.fulfill({ status: 409, json: { message: '验收环境不发起生成' } });
    }
    let json: unknown = {};
    if (path.endsWith('/auth/me'))
      json = { id: 'review-user', username: 'review_user', platformRole: 'USER' };
    if (path.endsWith('/billing/summary'))
      json = {
        available: '0.00',
        periodUsed: '0.00',
        held: '0.00',
        periodEndsAt: null,
        subscription: { features: { batchRetouchLimit: batchLimit, videoEnabled: true } },
        grants: [],
      };
    if (path.endsWith('/auth/csrf')) json = { csrfToken: 'review-csrf' };
    if (path.endsWith('/materials') && route.request().method() === 'POST')
      json = {
        id: 'review-material-' + ++uploads,
        state: 'READY',
        contentType: 'image/png',
        sizeBytes: '100',
        width: 700,
        height: 500,
        thumbnailUrl: '/visual-factory/room-daylight.webp',
      };
    if (path.endsWith('/visual-factory/templates')) json = catalog;
    if (path.endsWith('/visual-factory/cards')) json = [];
    if (path.endsWith('/visual-factory/history'))
      json = { page: 1, total: creations.length, items: creations };
    if (path.endsWith('/visual-factory/batches')) batchListRequests++;
    if (path.endsWith('/visual-factory/batches/' + batch.id)) json = batch;
    const creation = creations.find(({ id }) => path.endsWith('/visual-factory/creations/' + id));
    if (creation) json = { ...creation, revisions: [] };
    await route.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('http://127.0.0.1:3000/dashboard/visual-factory');
  const history = page.getByRole('region', { name: '创作记录' });
  const entries = history.getByRole('article', { name: title });
  const batchSection = page.getByRole('region', { name: '批量修图记录' });
  await expect(history.getByRole('heading', { name: '最近创作' })).toBeVisible();
  await expect(entries).toHaveCount(2);
  await expect(batchSection).toHaveCount(0);
  await entries.nth(1).locator('.vf-work-card').click();
  await expect(page).toHaveURL(/creation=review-creation-2$/);
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await page.goBack();
  await expect(entries).toHaveCount(2);
  await history.getByRole('button', { name: '查看全部（2）' }).click();
  await expect(page).toHaveURL(/history=1/);
  await expect(entries).toHaveCount(2);
  await expect(batchSection).toHaveCount(0);
  expect(batchListRequests).toBe(0);
  await page.goto('http://127.0.0.1:3000/dashboard/visual-factory?batch=' + batch.id);
  await expect(page.locator('h1')).toHaveText('白天补光 · 批量结果');
  await expect(page.getByRole('link', { name: /查看结果/ })).toHaveCount(2);
  await page.goBack();
  await expect(page).toHaveURL(/history=1/);
  await expect(entries).toHaveCount(2);
  await page.goForward();
  await expect(page).toHaveURL(/batch=review-batch$/);
  await expect(page.locator('h1')).toHaveText('白天补光 · 批量结果');
  await page.getByRole('button', { name: '返回创作记录' }).click();
  await expect(page).toHaveURL(/history=1/);
  await expect(entries).toHaveCount(2);

  await page.goto('http://127.0.0.1:3000/dashboard/visual-factory?board=room');
  const wall = page.locator('.vf-action-grid');
  const daylight = wall.getByRole('button', { name: /白天补光/ });
  const bedding = wall.getByRole('button', { name: /床品铺平/ });
  await expect(daylight.getByText('支持批量', { exact: true })).toBeVisible();
  await expect(daylight.getByText('需参考图', { exact: true })).toBeVisible();
  await expect(bedding.getByText('不支持批量', { exact: true })).toBeVisible();
  await wall.screenshot({ path: info.outputPath('batch-badges.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(daylight.getByText('支持批量', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await daylight.click();
  const upload = page.getByLabel('上传参考图', { exact: true });
  const image = {
    name: 'review.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1eJrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC',
      'base64',
    ),
  };
  await upload.setInputFiles(image);
  const single = page.getByRole('button', { name: '生成图片', exact: true });
  await expect(single).toBeEnabled();
  await single.click();
  await expect(page.getByText(/验收环境不发起生成/)).toBeVisible();
  expect(submissions).toEqual([
    { path: '/api/v1/visual-factory/creations', materialIds: ['review-material-1'] },
  ]);
  await upload.setInputFiles({ ...image, name: 'review-second.png' });
  const submitBatch = page.getByRole('button', { name: '批量修图（2张）', exact: true });
  await expect(submitBatch).toBeEnabled();
  await submitBatch.click();
  await expect(page.getByText(/验收环境不发起生成/)).toBeVisible();
  expect(submissions.at(1)).toEqual({
    path: '/api/v1/visual-factory/batches',
    materialIds: ['review-material-1', 'review-material-2'],
  });

  batchLimit = 2;
  await page.reload();
  await expect(page.getByText('当前套餐每批最多处理 2 张原图。')).toBeVisible();
  await upload.setInputFiles([
    image,
    { ...image, name: 'second.png' },
    { ...image, name: 'third.png' },
  ]);
  await expect(page.getByText('本次最多添加 2 张参考图')).toBeVisible();
  expect(uploads).toBe(2);

  batchLimit = 0;
  await page.reload();
  await expect(page.getByText('当前套餐未开放批量修图，可逐张生成。')).toBeVisible();
  await upload.setInputFiles(image);
  await expect(single).toBeEnabled();
  await single.click();
  await expect(page.getByText(/验收环境不发起生成/)).toBeVisible();
  expect(submissions.at(-1)).toEqual({
    path: '/api/v1/visual-factory/creations',
    materialIds: ['review-material-3'],
  });
});
