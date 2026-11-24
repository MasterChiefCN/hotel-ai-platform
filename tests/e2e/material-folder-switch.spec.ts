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
  quotaSource: 'PLATFORM_DEFAULT',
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

test('显示单张归属，混合批量选择默认只移动未分类图片', async ({ page }) => {
  const unfiledPhoto = {
    ...roomPhoto,
    id: '4e81c2ed-0f1b-4e91-8cb9-6ba3e9a01162',
    name: '未分类图片.jpg',
    folderId: null,
  };
  const moves: {
    ids: string[];
    folderId: string | null;
    expectedFolderIds: Record<string, string | null>;
  }[] = [];
  const conflictMessage = '图片所在文件夹已变化，请重新确认移动预览';
  let items = [roomPhoto, diningPhoto, unfiledPhoto];
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/materials/folder' && route.request().method() === 'PATCH') {
      const move = route.request().postDataJSON() as (typeof moves)[number];
      if (
        items.some(
          ({ id, folderId }) => move.ids.includes(id) && move.expectedFolderIds[id] !== folderId,
        )
      ) {
        return route.fulfill({ status: 409, json: { message: conflictMessage } });
      }
      moves.push(move);
      items = items.map((item) =>
        move.ids.includes(item.id) ? { ...item, folderId: move.folderId } : item,
      );
      return route.fulfill({ json: move });
    }
    const fixtures: Record<string, unknown> = {
      '/api/v1/auth/me': { id: 'folder-user', username: 'folder_user', platformRole: 'USER' },
      '/api/v1/auth/csrf': { csrfToken: 'test-token' },
      '/api/v1/materials': { items, total: items.length, page: 1, pageSize: 20 },
      '/api/v1/materials/folders': [room, dining],
      '/api/v1/materials/summary': summary,
      [`/api/v1/materials/${roomPhoto.id}/download`]: {
        url: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=',
      },
    };
    const json = fixtures[path];
    return route.fulfill({ status: json ? 200 : 404, json: json ?? {} });
  });

  await page.goto('http://127.0.0.1:3000/dashboard/materials');
  const previewButton = page.getByRole('button', { name: `预览 ${roomPhoto.name}`, exact: true });
  const preview = page.getByRole('dialog', { name: '素材预览', exact: true });
  await previewButton.click();
  await expect(preview.getByText('所在文件夹')).toBeVisible();
  await expect(preview.getByText(room.name, { exact: true })).toBeVisible();
  await preview.getByRole('button', { name: '更改', exact: true }).click();
  const single = page.getByRole('dialog', { name: '移动到文件夹' });
  await expect(single.getByRole('radio', { name: '客房 当前位置' })).toBeDisabled();
  await single.getByText(dining.name, { exact: true }).click();
  await expect(single.getByRole('status')).toContainText(/客房.*餐饮/);
  await single.getByRole('button', { name: '取消' }).click();
  await expect(preview.getByText(room.name, { exact: true })).toBeVisible();
  await preview.getByRole('button', { name: '关闭窗口' }).click();
  expect(moves).toEqual([]);

  await page.getByRole('button', { name: '批量选择', exact: true }).click();
  const dock = page.getByRole('region', { name: '批量操作栏' });
  const bulk = page.getByRole('dialog', { name: '批量移动' });
  const moveSummary = bulk.getByLabel('移动预览');
  const moveAnyway = bulk.getByRole('checkbox', { name: '依旧移动', exact: true });
  const moveSelected = dock.getByRole('button', { name: '移动到文件夹' });
  const selectAll = dock.getByRole('button', { name: '全选本页' });
  await selectAll.click();
  await moveSelected.click();
  await bulk.getByText(dining.name, { exact: true }).click();
  await expect(moveSummary.getByText('有 1 张未分类', { exact: true })).toBeVisible();
  await expect(moveSummary.getByText('有 1 张已在其他文件夹中', { exact: true })).toBeVisible();
  await expect(moveSummary.getByText('有 1 张已在「餐饮」中', { exact: true })).toBeVisible();
  await expect(moveSummary.getByRole('checkbox')).toHaveCount(0);
  await expect(moveAnyway).not.toBeChecked();
  await bulk.getByRole('button', { name: '归类 1 张未分类图片' }).click();
  await expect(bulk).toBeHidden();
  expect(moves).toEqual([
    { ids: [unfiledPhoto.id], folderId: dining.id, expectedFolderIds: { [unfiledPhoto.id]: null } },
  ]);

  await page.setViewportSize({ width: 390, height: 700 });
  await selectAll.click();
  await moveSelected.click();
  await bulk.getByText('未分类', { exact: true }).click();
  await expect(moveSummary.getByText(/已在「未分类」中$/)).toHaveCount(0);
  await bulk.getByText(dining.name, { exact: true }).click();
  await expect(moveSummary.getByText('有 2 张已在「餐饮」中', { exact: true })).toBeVisible();
  await expect(moveSummary.getByText(/张未分类$/)).toHaveCount(0);
  await expect(moveSummary.getByText(/^有 0 张/)).toHaveCount(0);
  await expect(bulk.getByRole('button', { name: '确认移动' })).toBeDisabled();
  await moveAnyway.check();
  await bulk.getByRole('button', { name: '移动 1 张' }).click();
  await expect(bulk).toBeHidden();
  expect(moves[1]).toEqual({
    ids: [roomPhoto.id],
    folderId: dining.id,
    expectedFolderIds: { [roomPhoto.id]: room.id },
  });

  await selectAll.click();
  await moveSelected.click();
  await bulk.getByText(dining.name, { exact: true }).click();
  await expect(moveSummary.getByText('有 3 张已在「餐饮」中', { exact: true })).toBeVisible();
  await expect(moveSummary.getByText(/已在其他文件夹中$/)).toHaveCount(0);
  await expect(moveAnyway).toHaveCount(0);
  await expect(bulk.getByRole('button', { name: '确认移动' })).toBeDisabled();
  await bulk.getByRole('button', { name: '取消' }).click();

  await dock.getByRole('button', { name: '退出批量选择' }).click();
  await previewButton.click();
  await expect(preview.getByText(dining.name, { exact: true })).toBeVisible();
  await preview.getByRole('button', { name: '更改', exact: true }).click();
  await single.getByText(room.name, { exact: true }).click();
  await single.getByRole('button', { name: '确认移动' }).click();
  await expect(preview.getByText(room.name, { exact: true })).toBeVisible();
  expect(moves[2]).toEqual({
    ids: [roomPhoto.id],
    folderId: room.id,
    expectedFolderIds: { [roomPhoto.id]: dining.id },
  });

  await preview.getByRole('button', { name: '关闭窗口' }).click();
  await page.getByRole('button', { name: '批量选择', exact: true }).click();
  await selectAll.click();
  await moveSelected.click();
  await bulk.getByText(dining.name, { exact: true }).click();
  await moveAnyway.check();
  items = [
    { ...roomPhoto, folderId: null },
    { ...diningPhoto, folderId: room.id },
    { ...unfiledPhoto, folderId: dining.id },
  ];
  await bulk.getByRole('button', { name: '移动 1 张' }).click();
  await expect(bulk.getByRole('alert')).toHaveText(conflictMessage);
  await expect(moveSummary.getByText('有 1 张未分类', { exact: true })).toBeVisible();
  await expect(moveAnyway).not.toBeChecked();
  expect(moves).toHaveLength(3);
  await bulk.getByRole('button', { name: '归类 1 张未分类图片' }).click();
  await expect(bulk).toBeHidden();
  expect(moves[3]).toEqual({
    ids: [roomPhoto.id],
    folderId: dining.id,
    expectedFolderIds: { [roomPhoto.id]: null },
  });
});
