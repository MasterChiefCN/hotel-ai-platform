import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import type { VideoToolView } from '../../packages/contracts/src/video-tools';

test('单图房型视频预览和提交使用当前时长的所选画幅', async ({ page }) => {
  const materialId = randomUUID();
  let videoEnabled = true;
  const settings: VideoToolView = {
    id: 'room',
    modelRevision: 2,
    prices: { 10: '3.25', 15: '4.50' },
    disclaimer: '发布前核对房型。',
    options: [
      { duration: 10, ratio: '4:3', maxImages: 1 },
      { duration: 10, ratio: '9:16', maxImages: 1 },
      { duration: 10, ratio: '16:9', maxImages: 1 },
      { duration: 15, ratio: '1:1', maxImages: 1 },
      { duration: 15, ratio: '16:9', maxImages: 1 },
      { duration: 15, ratio: '9:16', maxImages: 1 },
    ],
  };
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/video-jobs') && route.request().method() === 'POST')
      return route.fulfill({ status: 422, json: { message: '已捕获生成参数' } });
    let json: unknown = {};
    if (path.endsWith('/auth/me'))
      json = { id: 'room-video-review', username: 'room_video_review', platformRole: 'USER' };
    if (path.endsWith('/auth/csrf')) json = { csrfToken: 'room-video-review-csrf' };
    if (path.endsWith('/billing/summary'))
      json = {
        available: '10.00',
        held: '0.00',
        periodUsed: '0.00',
        grants: [],
        subscription: { features: { batchRetouchLimit: null, videoEnabled } },
      };
    if (path.endsWith('/visual-factory/video-tools')) json = [settings];
    if (path.endsWith('/materials') && route.request().method() === 'POST')
      json = {
        id: materialId,
        state: 'READY',
        contentType: 'image/webp',
        sizeBytes: '100',
        width: 700,
        height: 500,
        thumbnailUrl: '/visual-factory/room.webp',
      };
    await route.fulfill({ json });
  });
  await page.goto('http://127.0.0.1:3000/dashboard/visual-factory?board=video&tool=room');
  const ten = page.getByRole('radio', { name: '10 秒', exact: true });
  const fifteen = page.getByRole('radio', { name: '15 秒', exact: true });
  const ratio = page.getByRole('combobox', { name: '视频画幅' });
  const frame = page.locator('.video-preview-frame');
  const generate = page.getByRole('button', { name: '生成视频', exact: true });
  await expect(ten).toBeChecked();
  await expect(ratio).toHaveValue('16:9');
  await expect(ratio.getByRole('option')).toHaveText(['4:3', '9:16', '16:9']);
  await expect(frame).toHaveCSS('aspect-ratio', '16 / 9');

  await ratio.selectOption('9:16');
  await fifteen.check();
  await expect(ratio).toHaveValue('9:16');
  await expect(ratio.getByRole('option')).toHaveText(['1:1', '16:9', '9:16']);
  await expect(frame).toHaveCSS('aspect-ratio', '9 / 16');
  await expect(page.getByRole('textbox', { name: '视频分镜数量', exact: true })).toHaveValue(
    '7 个',
  );
  await ten.check();
  await ratio.selectOption('4:3');
  await fifteen.check();
  await expect(ratio).toHaveValue('16:9');
  await ten.check();
  await expect(ratio).toHaveValue('16:9');

  settings.options = [
    { duration: 15, ratio: '1:1', maxImages: 1 },
    { duration: 15, ratio: '9:16', maxImages: 1 },
  ];
  await page.reload();
  await expect(ten).toBeChecked();
  await expect(page.getByText('当前全平台视频模型不支持 10 秒单图房型视频')).toBeVisible();
  await expect(ratio).toBeDisabled();
  await expect(generate).toBeDisabled();
  await expect(frame).toHaveCount(0);
  await fifteen.check();
  await expect(ratio).toHaveValue('1:1');
  await expect(frame).toHaveCSS('aspect-ratio', '1 / 1');
  await ratio.selectOption('9:16');
  await page
    .getByLabel('上传客房广角图', { exact: true })
    .setInputFiles('apps/web/public/visual-factory/room.webp');
  await page.getByLabel('客房光线').selectOption('no-window');
  await expect(frame.getByRole('img')).toBeVisible();
  await expect(frame).toHaveCSS('aspect-ratio', '9 / 16');
  await expect(generate).toBeEnabled();
  await ten.check();
  await expect(generate).toBeDisabled();
  await fifteen.check();
  await expect(ratio).toHaveValue('9:16');
  const submitted = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/video-jobs'),
  );
  await generate.click();
  expect((await submitted).postDataJSON()).toMatchObject({
    tool: 'room',
    duration: 15,
    ratio: '9:16',
    materialIds: [materialId],
    lighting: 'no-window',
    expectedCredits: '4.50',
    modelRevision: 2,
  });

  videoEnabled = false;
  await page.reload();
  await fifteen.check();
  await page
    .getByLabel('上传客房广角图', { exact: true })
    .setInputFiles('apps/web/public/visual-factory/room.webp');
  await page.getByLabel('客房光线').selectOption('no-window');
  await expect(frame.getByRole('img')).toBeVisible();
  await expect(page.getByText('当前套餐未开放视频生成')).toBeVisible();
  await expect(generate).toBeDisabled();
});
