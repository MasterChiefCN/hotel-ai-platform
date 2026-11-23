import { expect, test } from '@playwright/test';
import type { MaterialView } from '../../packages/contracts/src/materials';

const web = process.env.MATERIAL_TEST_WEB_ORIGIN ?? 'http://127.0.0.1:3000';
const room = { id: 'b2848ccb-e1c1-4cc0-8615-479520301c39', name: '客房' };
const item: MaterialView = {
  id: '809dc6d8-2492-43ba-ad0e-29ed031d902a',
  name: '上传图片 2026-11-22',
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

test('文件夹请求失败仍能浏览素材，恢复后确认拍照才上传', async ({ page }) => {
  let saved = false;
  let foldersAvailable = false;
  const uploads: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    let json: unknown;
    switch (url.pathname) {
      case '/api/v1/auth/me':
        json = { id: 'camera-user', username: 'camera_user', platformRole: 'USER' };
        break;
      case '/api/v1/auth/csrf':
        json = { csrfToken: 'camera-fixture' };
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
      case '/api/v1/materials/folders':
        if (!foldersAvailable) {
          await route.fulfill({ status: 400, json: { message: ': Invalid UUID' } });
          return;
        }
        json = [room, { id: 'dining', name: '餐饮' }, { id: 'ota', name: 'OTA差评' }];
        break;
      case '/api/v1/materials/summary':
        json = {
          quotaBytes: '1073741824',
          usedBytes: saved ? '1024' : '0',
          reservedBytes: '0',
          availableBytes: '1073740800',
          uploadBytes: saved ? '1024' : '0',
          generatedBytes: '0',
          count: Number(saved),
          revision: 1,
          quotaOverride: null,
        };
        break;
      case '/api/v1/materials': {
        if (request.method() === 'POST') {
          uploads.push(request.postDataBuffer()!.toString());
          saved = true;
          await route.fulfill({ status: 201, json: item });
          return;
        }
        const items = saved || !url.searchParams.has('folder') ? [item] : [];
        json = { items, total: items.length, page: 1, pageSize: 20 };
        break;
      }
      default:
        await route.fulfill({ status: 404, json: { message: 'Unexpected fixture API' } });
        return;
    }
    await route.fulfill({ json });
  });
  await page.addInitScript(() => {
    const modes: string[] = [];
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { cameraFixture: { modes, tracks } });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async ({ video }: MediaStreamConstraints) => {
        const constraint = (video as MediaTrackConstraints)
          .facingMode as ConstrainDOMStringParameters;
        const mode = String(constraint.exact ?? constraint.ideal);
        modes.push(mode);
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const drawing = canvas.getContext('2d')!;
        drawing.fillStyle = '#b39b82';
        const stream = canvas.captureStream(15);
        const [track] = stream.getVideoTracks();
        tracks.push(track!);
        const refresh = setInterval(() => drawing.fillRect(0, 0, 320, 240), 50);
        const stop = track!.stop.bind(track);
        Object.defineProperties(track!, {
          getSettings: { value: () => ({ facingMode: mode }) },
          stop: {
            value: () => {
              clearInterval(refresh);
              stop();
            },
          },
        });
        return stream;
      },
    });
  });

  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(web + '/dashboard/materials');
  const grid = page.locator('.mat-grid');
  await expect(grid.locator('.mat-card')).toHaveCount(1);
  const folderWarning = page.getByRole('alert').filter({ hasText: '文件夹暂不可用' });
  await expect(folderWarning).toBeVisible();
  await expect(page.getByText('Invalid UUID')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '新建文件夹' })).toBeDisabled();
  foldersAvailable = true;
  await folderWarning.getByRole('button', { name: '重试' }).click();
  await expect(page.getByRole('button', { name: '客房', exact: true })).toBeVisible();
  await expect(grid).toHaveCSS('grid-template-columns', /^(\d+(?:\.\d+)?px ){3}\d+(?:\.\d+)?px$/);
  const title = await page.getByRole('heading', { name: '素材库', exact: true }).boundingBox();
  const capacityBox = await page
    .getByRole('button', { name: '展开存储空间明细', exact: true })
    .boundingBox();
  const uploadLabelBox = await page.locator('.mat-upload-split .mat-upload-btn').boundingBox();
  const upload = await page.getByRole('button', { name: '拍照上传', exact: true }).boundingBox();
  expect(upload!.x).toBeGreaterThan(title!.x + 650);
  expect(Math.round(capacityBox!.height)).toBeGreaterThanOrEqual(38);
  expect(Math.round(capacityBox!.height)).toBeLessThanOrEqual(42);
  expect(Math.abs(uploadLabelBox!.height - capacityBox!.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(upload!.height - uploadLabelBox!.height)).toBeLessThanOrEqual(2);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(grid).toHaveCSS('grid-template-columns', /^\d+(?:\.\d+)?px \d+(?:\.\d+)?px$/);
  const layout = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    main: [...document.querySelectorAll('.console-main, .mat-page, .mat-page > *')].map((node) => [
      node.className,
      Math.round(node.getBoundingClientRect().right),
      node.scrollWidth,
    ]),
  }));
  expect(layout.width, JSON.stringify(layout.main)).toBe(390);
  await page.getByRole('button', { name: '客房', exact: true }).click();
  await expect(page.getByRole('heading', { name: '没有匹配的素材' })).toBeVisible();
  await page.getByRole('button', { name: '拍照上传', exact: true }).click();

  await expect(page.getByText('后置摄像头', { exact: true })).toBeVisible();
  await expect(page.getByText('存入：客房', { exact: true })).toBeVisible();
  const video = page.getByLabel('摄像头预览');
  await expect(video).toHaveJSProperty('disablePictureInPicture', true);
  const gridToggle = page.getByRole('button', { name: '构图辅助线', exact: true });
  await expect(gridToggle).toHaveAttribute('aria-pressed', 'false');
  await gridToggle.click();
  await expect(gridToggle).toHaveAttribute('aria-pressed', 'true');
  const mirrorToggle = page.getByRole('button', { name: '镜像预览', exact: true });
  await expect(mirrorToggle).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: '切换镜头' }).click();
  await expect(page.getByText('前置摄像头', { exact: true })).toBeVisible();
  await expect(mirrorToggle).toHaveAttribute('aria-pressed', 'true');
  await mirrorToggle.click();
  await expect(mirrorToggle).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: '拍摄照片' }).click();
  const preview = page.getByRole('dialog', { name: '确认照片' });
  await expect(preview.getByRole('img', { name: '拍摄照片预览' })).toBeVisible();
  await expect(preview.getByText(/320 × 240 · /u)).toBeVisible();
  expect(uploads).toEqual([]);
  await preview.getByRole('button', { name: '重新拍摄' }).click();
  await expect(page.getByText('前置摄像头', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '拍摄照片' }).click();
  await expect(preview).toBeVisible();
  expect(uploads).toEqual([]);
  await preview.getByRole('button', { name: '确认入库' }).click();
  await expect(preview).toBeHidden();
  await expect(page.getByText(item.name, { exact: true })).toBeVisible();
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toContain('filename="blob"');
  expect(uploads[0]).toContain(room.id);
  expect(uploads[0]).toContain('Content-Type: image/jpeg');
  const camera = await page.evaluate(() => {
    const { modes, tracks } = (
      window as unknown as {
        cameraFixture: { modes: string[]; tracks: MediaStreamTrack[] };
      }
    ).cameraFixture;
    return { modes, states: tracks.map(({ readyState }) => readyState) };
  });
  expect(camera.modes[0]).toBe('environment');
  expect(camera.modes.slice(-2)).toEqual(['user', 'user']);
  expect(camera.states.every((state) => state === 'ended')).toBe(true);
});

test('摄像头权限被拒绝时提供重试和改用本地上传', async ({ page }) => {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const fixtures: Record<string, unknown> = {
      '/api/v1/auth/me': { id: 'denied-user', username: 'denied_user', platformRole: 'USER' },
      '/api/v1/billing/summary': {
        available: '0.00',
        periodUsed: '0.00',
        held: '0.00',
        subscription: null,
        grants: [],
      },
      '/api/v1/materials/folders': [room],
      '/api/v1/materials/summary': {
        quotaBytes: '1073741824',
        usedBytes: '0',
        reservedBytes: '0',
        availableBytes: '1073741824',
        uploadBytes: '0',
        generatedBytes: '0',
        count: 0,
        revision: 1,
        quotaOverride: null,
      },
      '/api/v1/materials': { items: [], total: 0, page: 1, pageSize: 20 },
    };
    const json = fixtures[url.pathname];
    await route.fulfill({ status: json ? 200 : 404, json: json ?? {} });
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        throw new DOMException('Permission denied', 'NotAllowedError');
      },
    });
  });

  await page.goto(web + '/dashboard/materials');
  await page.getByRole('button', { name: '拍照上传', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '拍照上传' });
  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('请在浏览器中允许使用摄像头，然后重试。');
  await expect(alert.getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await expect(alert.getByRole('button', { name: '改用本地上传', exact: true })).toBeVisible();
  await alert.getByRole('button', { name: '改用本地上传', exact: true }).click();
  await expect(dialog).toBeHidden();
});
