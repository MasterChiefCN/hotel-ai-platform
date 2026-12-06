import { test, expect } from '@playwright/test';
import type { VisualCatalog } from '../../packages/contracts/src/visual-factory';

test('视图工厂批量历史上限、跳转及按实际张数提交', async ({ page }, info) => {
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
  const batchNames = [
    '白天补光',
    '婚宴宣传',
    '去除杂物',
    '更换菜品背景',
    '智能扩图',
    '门前清场',
    '专业摄影精修',
    '天空修正',
  ];
  const batches = batchNames.map((name, index) => ({
    id: 'review-batch-' + index,
    name,
    createdAt: new Date(Date.UTC(2026, 10, 19, 1, 30 - index * 3)).toISOString(),
    itemCount: 2 + (index % 3),
  }));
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
    if (path.endsWith('/visual-factory/creations')) json = { page: 1, total: 0, items: [] };
    if (path.endsWith('/visual-factory/batches')) json = batches;
    const batch = batches.find(({ id }) => path.endsWith('/visual-factory/batches/' + id));
    if (batch) json = { id: batch.id, template: { name: batch.name }, form: {}, items: [] };
    await route.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('http://127.0.0.1:3000/dashboard/visual-factory');
  const recent = page.getByRole('region', { name: '批量修图记录' });
  const entries = recent.getByRole('button', { name: / · \d+ 张 · / });
  const expand = recent.getByRole('button', { name: '查看全部批次（8）', exact: true });
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText(/^白天补光 · 2 张 · /);
  await expect(expand).toHaveCount(0);
  const scenes = await page.locator('.vf-bento-grid').boundingBox();
  const list = await recent.boundingBox();
  expect(scenes && list ? list.y - (scenes.y + scenes.height) : 0).toBeGreaterThanOrEqual(24);
  await page.locator('.vf-page').screenshot({ path: info.outputPath('start-batches.png') });
  await page.getByRole('button', { name: '创作记录', exact: true }).click();
  await expect(entries).toHaveCount(6);
  await expect(entries.last()).toContainText(/^门前清场 · 4 张 · /);
  await recent.screenshot({ path: info.outputPath('history-batches.png') });
  await expand.click();
  await expect(entries).toHaveCount(8);
  await recent.getByRole('button', { name: '收起批次', exact: true }).click();
  await expect(entries).toHaveCount(6);
  await expand.click();
  await entries.last().click();
  await expect(page.locator('h1')).toHaveText('天空修正 · 批量结果');
  await page.goBack();
  await expect(page).toHaveURL(/history=1/);
  await expect(page.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/batch=review-batch-7$/);
  await expect(page.locator('h1')).toHaveText('天空修正 · 批量结果');
  await page.getByRole('button', { name: '返回创作记录' }).click();
  await expect(page).toHaveURL(/history=1/);
  await expect(page.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();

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
  const batch = page.getByRole('button', { name: '批量修图（2张）', exact: true });
  await expect(batch).toBeEnabled();
  await batch.click();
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
