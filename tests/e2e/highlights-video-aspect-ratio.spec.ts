import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import type { VideoToolView } from '../../packages/contracts/src/video-tools';

test('列表／亮点视频切换竖屏时预览和生成参数同步', async ({ page }) => {
  const materialIds = Array.from({ length: 5 }, () => randomUUID());
  let uploaded = 0;
  const settings: VideoToolView = {
    id: 'highlights',
    prices: { 10: '2.00', 15: '3.00' },
    modelRevision: 2,
    settingsRevision: 1,
    options: [
      { duration: 10, ratio: '16:9', maxImages: 5 },
      { duration: 10, ratio: '9:16', maxImages: 5 },
      { duration: 15, ratio: '16:9', maxImages: 7 },
      { duration: 15, ratio: '9:16', maxImages: 7 },
    ],
  };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let json: unknown = {};
    if (path.endsWith('/auth/me'))
      json = { id: 'highlights-preview', username: 'highlights_preview', platformRole: 'USER' };
    if (path.endsWith('/auth/csrf')) json = { csrfToken: 'highlights-preview' };
    if (path.endsWith('/billing/summary'))
      json = {
        available: '10.00',
        held: '0.00',
        periodUsed: '0.00',
        grants: [],
        subscription: { features: { videoEnabled: true } },
      };
    if (path.endsWith('/visual-factory/video-tools')) json = [settings];
    if (path.endsWith('/video-jobs') && request.method() === 'POST')
      return route.fulfill({ status: 422, json: { message: '已捕获生成参数' } });
    if (path.endsWith('/materials') && request.method() === 'POST')
      json = {
        id: materialIds[uploaded++],
        state: 'READY',
        contentType: 'image/webp',
        sizeBytes: '100',
        width: 700,
        height: 500,
        thumbnailUrl: '/visual-factory/room.webp',
      };
    await route.fulfill({ json });
  });
  await page.goto('http://127.0.0.1:3000/dashboard/visual-factory?board=video&tool=highlights');
  const ratio = page.getByRole('combobox', { name: '视频画幅' });
  const frame = page.locator('.video-preview-frame');
  await expect(ratio).toHaveValue('16:9');
  await expect(ratio.getByRole('option')).toHaveText(['16:9 横屏', '9:16 竖屏']);
  await expect(frame).toHaveCSS('aspect-ratio', '16 / 9');
  await ratio.selectOption('9:16');
  await expect(frame).toHaveCSS('aspect-ratio', '9 / 16');

  await page.getByRole('radio', { name: '10 秒', exact: true }).check();
  await expect(ratio).toHaveValue('9:16');
  await page
    .getByLabel('上传场景图片', { exact: true })
    .setInputFiles(materialIds.map(() => 'apps/web/public/visual-factory/room.webp'));
  const generate = page.getByRole('button', { name: '生成视频', exact: true });
  await expect(generate).toBeEnabled();
  const submitted = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/video-jobs'),
  );
  await generate.click();
  expect((await submitted).postDataJSON()).toMatchObject({
    tool: 'highlights',
    duration: 10,
    ratio: '9:16',
    materialIds,
  });
  await expect(page.getByText('已捕获生成参数', { exact: true })).toBeVisible();

  settings.options = settings.options!.filter(
    ({ duration, ratio }) => duration !== 10 || ratio === '16:9',
  );
  await page.reload();
  await ratio.selectOption('9:16');
  await page.getByRole('radio', { name: '10 秒', exact: true }).check();
  await expect(ratio.getByRole('option')).toHaveText(['16:9 横屏']);
  await expect(ratio).toHaveValue('16:9');
});
