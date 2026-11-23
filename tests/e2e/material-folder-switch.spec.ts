import { expect, test } from '@playwright/test';
import type { MaterialSummary, MaterialView } from '../../packages/contracts/src/materials';

const room = { id: 'b2848ccb-e1c1-4cc0-8615-479520301c39', name: '客房' };
const dining = { id: 'af3ded01-803b-41ab-800d-8075ed79432f', name: '餐饮' };
const roomPhoto: MaterialView = {
  id: '809dc6d8-2492-43ba-ad0e-29ed031d902a',
  name: '客房图片.jpg',
  source: 'UPLOAD',
  state: 'READY',
  folderId: room.id,
  width: 320,
  height: 240,
  contentType: 'image/jpeg',
  sizeBytes: '1024',
  totalBytes: '1024',
  createdAt: '2026-11-22T00:00:00.000Z',
  requestId: null,
  thumbnailUrl: null,
  cleanupError: null,
};
const diningPhoto: MaterialView = {
  ...roomPhoto,
  id: '7db45d39-4253-454d-816a-90cab258681c',
  name: '餐饮图片.jpg',
  folderId: dining.id,
};
const summary: MaterialSummary = {
  quotaBytes: '1073741824',
  usedBytes: '2048',
  reservedBytes: '0',
  availableBytes: '1073739776',
  uploadBytes: '2048',
  generatedBytes: '0',
  count: 2,
  revision: 1,
  quotaOverride: null,
  countsBySource: { all: 2, UPLOAD: 2, AIGC: 0, OTA_RENDER: 0 },
};

test('切换文件夹加载中和失败后不能操作旧素材，重试后只选择当前文件夹的图片', async ({ page }) => {
  let releaseFailure!: () => void;
  const delayedFailure = new Promise<void>((resolve) => {
    releaseFailure = resolve;
  });
  let failDining = true;
  const materialsPath = '/api/v1/materials';
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === materialsPath) {
      const folder = url.searchParams.get('folder');
      if (folder === dining.id && failDining) {
        await delayedFailure;
        return route.fulfill({ status: 503, json: { message: '餐饮文件夹加载失败' } });
      }
      const items = [roomPhoto, diningPhoto].filter((item) => !folder || item.folderId === folder);
      return route.fulfill({ json: { items, total: items.length, page: 1, pageSize: 20 } });
    }
    const fixtures: Record<string, unknown> = {
      '/api/v1/auth/me': { id: 'folder-user', username: 'folder_user', platformRole: 'USER' },
      '/api/v1/billing/summary': {
        available: '0.00',
        periodUsed: '0.00',
        held: '0.00',
        subscription: null,
        grants: [],
      },
      '/api/v1/materials/folders': [room, dining],
      '/api/v1/materials/summary': summary,
    };
    const json = fixtures[url.pathname];
    return route.fulfill({ status: json ? 200 : 404, json: json ?? {} });
  });

  await page.goto('http://127.0.0.1:3000/dashboard/materials');
  await page.getByRole('button', { name: room.name, exact: true }).click();
  const dock = page.getByRole('region', { name: '批量操作栏' });
  const selectAll = dock.getByRole('button', { name: '全选本页' });
  const deleteSelected = dock.getByRole('button', { name: '删除所选' });
  await expect(page.getByText(roomPhoto.name, { exact: true })).toBeVisible();
  await expect(page.getByText(diningPhoto.name, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '批量选择', exact: true }).click();
  await selectAll.click();
  await expect(deleteSelected).toBeEnabled();

  const diningRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === materialsPath && url.searchParams.get('folder') === dining.id;
  });
  try {
    const diningFilter = page.getByRole('button', { name: dining.name, exact: true });
    await diningFilter.click();
    await diningRequest;
    await expect(diningFilter).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(roomPhoto.name, { exact: true })).toHaveCount(0);
    await expect(selectAll).toHaveCount(0);
    await expect(deleteSelected).toBeDisabled();
  } finally {
    releaseFailure();
  }

  const failure = page.getByRole('alert').filter({ hasText: '餐饮文件夹加载失败' });
  await expect(failure).toBeVisible();
  await expect(page.getByText(roomPhoto.name, { exact: true })).toHaveCount(0);
  await expect(selectAll).toHaveCount(0);
  await expect(deleteSelected).toBeDisabled();

  failDining = false;
  await failure.getByRole('button', { name: '重试' }).click();
  await expect(failure).toHaveCount(0);
  await expect(page.getByText(diningPhoto.name, { exact: true })).toBeVisible();
  await selectAll.click();
  await deleteSelected.click();
  const confirmation = page.getByRole('dialog', { name: '确认删除素材' });
  await expect(confirmation.getByTitle(diningPhoto.name)).toBeVisible();
  await expect(confirmation.getByTitle(roomPhoto.name)).toHaveCount(0);
});
