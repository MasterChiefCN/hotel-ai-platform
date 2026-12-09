import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { VideoTaskView, VideoToolView } from '../../packages/contracts/src/video-tools';

test('视频失败在创作页显示，刷新仍查询原任务', async ({ page }) => {
  const materialId = randomUUID();
  const jobId = randomUUID();
  const settings: VideoToolView = {
    id: 'prompt',
    prices: { 5: '2.00' },
    modelRevision: 1,
    settingsRevision: 1,
    promptOptions: [],
    options: [{ duration: 5, ratio: '16:9', maxImages: 1 }],
  };
  const task: VideoTaskView = {
    id: jobId,
    tool: 'prompt',
    duration: 5,
    ratio: '16:9',
    status: 'RUNNING',
    errorCode: null,
    createdAt: '2026-12-09T06:07:00.000Z',
    charged: '0.00',
    materialId: null,
  };
  let submissions = 0;
  let lookups = 0;

  await page.route('**/api/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const path = pathname.replace('/api/v1', '');
    let json: unknown = {};
    if (path === '/video-jobs' && route.request().method() === 'POST') {
      submissions++;
      return route.fulfill({ status: 202, json: task });
    }
    if (path === `/video-jobs/${jobId}`) {
      lookups++;
      json = task;
    }
    if (path === '/auth/me')
      json = { id: 'video-result-review', username: 'video_result_review', platformRole: 'USER' };
    if (path === '/auth/csrf') json = { csrfToken: 'video-result-review-csrf' };
    if (path === '/billing/summary')
      json = {
        available: '10.00',
        held: '0.00',
        periodUsed: '0.00',
        grants: [],
        subscription: { features: { batchRetouchLimit: null, videoEnabled: true } },
      };
    if (path === '/visual-factory/video-tools') json = [settings];
    if (path === `/materials/${materialId}`)
      json = {
        id: materialId,
        state: 'READY',
        contentType: 'image/webp',
        sizeBytes: '100',
        width: 700,
        height: 500,
        thumbnailUrl: '/visual-factory/room.webp',
      };
    return route.fulfill({ json });
  });

  const composerUrl =
    'http://127.0.0.1:3000/dashboard/visual-factory?board=video&tool=prompt&material=' + materialId;
  await page.goto(composerUrl);
  const prompt = page.getByRole('textbox', { name: '提示词（必填）' });
  await prompt.fill('镜头缓缓推进');
  await page.getByRole('button', { name: '生成视频', exact: true }).click();
  const result = page.getByRole('region', { name: '视频结果' });
  await expect(result.getByText('生成中', { exact: true })).toBeVisible();
  await expect(prompt).toHaveValue('镜头缓缓推进');
  const resultUrl = composerUrl + '&job=' + jobId;
  await expect(page).toHaveURL(resultUrl);

  const requestsBeforeReload = lookups;
  await page.reload();
  await expect(result.getByText('生成中', { exact: true })).toBeVisible();
  expect(lookups).toBeGreaterThan(requestsBeforeReload);

  task.status = 'FAILED';
  task.errorCode = 'VIDEO_OUTPUT_COPYRIGHT';
  const reason = result.getByText(
    '生成的视频可能涉及版权限制。请尝试修改提示词或更换参考图，再重新生成。',
    { exact: true },
  );
  await expect(reason).toBeVisible({ timeout: 12_000 });
  await expect(result.getByText('本次未扣积分。', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(resultUrl);
  await expect(reason).toBeVisible();
  expect(submissions).toBe(1);

  await result.getByRole('button', { name: '返回构图' }).click();
  await expect(page).toHaveURL(composerUrl);
  await expect(page.getByRole('heading', { name: '构图预览' })).toBeVisible();
});
