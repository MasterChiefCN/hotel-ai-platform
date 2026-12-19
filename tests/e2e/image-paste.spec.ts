import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { fixturePassword } from '../support/constants';
import { fixturePng } from '../support/upstream';

const webOrigin = 'http://127.0.0.1:3000';
const adminOrigin = 'http://127.0.0.1:3001';

async function transferImages(target: Locator, type: 'paste' | 'drop', ...names: string[]) {
  return target.evaluate(
    (element, { type, names, png }) => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
      for (const name of names) data.items.add(new File([bytes], name, { type: 'image/png' }));
      const event =
        type === 'paste'
          ? new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true })
          : new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { type, names, png: fixturePng },
  );
}

test('游客粘贴图片看到登录提示，素材图片不上传', async ({ page, baseURL }) => {
  let uploadRequests = 0;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/options') {
      await route.fulfill({ json: { guestModeEnabled: true } });
    } else if (path === '/api/v1/auth/csrf') {
      await route.fulfill({ json: { csrfToken: 'test-only' } });
    } else {
      if (path === '/api/v1/materials' && request.method() === 'POST') uploadRequests++;
      await route.fulfill({ status: 401, json: { message: '请登录' } });
    }
  });
  await page.goto(new URL('/dashboard/materials', baseURL ?? webOrigin).href);
  await expect(page.getByRole('heading', { name: '管理酒店实拍与 AI 生成素材' })).toBeVisible();
  const upload = page.getByRole('button', { name: '上传图片', exact: true }).first();
  await upload.focus();
  expect(await transferImages(upload, 'paste', 'guest.png')).toBe(true);
  const login = page.getByRole('dialog', { name: '登录以继续' });
  await expect(
    login.getByRole('heading', { name: '登录后继续：上传图片至个人素材库' }),
  ).toBeVisible();
  expect(uploadRequests).toBe(0);
});

test('后台图片上传支持拖拽和粘贴，优先选中有焦点的区域', async ({ page }) => {
  test.setTimeout(90_000);
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  try {
    const port = await new Promise<number>((done, reject) => {
      const timer = setTimeout(() => reject(new Error('图片上传测试服务启动超时')), 45_000);
      server.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      server.once('message', (message: { port?: number }) => {
        clearTimeout(timer);
        if (message.port) done(message.port);
        else reject(new Error('图片上传测试服务启动失败'));
      });
    });
    const api = 'http://127.0.0.1:' + port;
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const response = await route.fetch({
        url: api + url.pathname + url.search,
        headers: { ...request.headers(), 'x-hotel-client': 'admin' },
        maxRetries: request.method() === 'GET' ? 2 : 0,
      });
      await route.fulfill({ response });
    });
    const csrf = (await (await page.request.get(api + '/api/v1/auth/csrf')).json()).csrfToken;
    const setup = await page.request.post(api + '/api/v1/auth/setup', {
      headers: { Origin: webOrigin, 'x-csrf-token': csrf },
      data: { username: 'image_paste_admin', password: fixturePassword },
    });
    expect(setup.ok(), await setup.text()).toBe(true);

    function dropzone(label: string) {
      return page
        .locator('.media-dropzone')
        .filter({ has: page.getByLabel(label, { exact: true }) });
    }

    await page.goto(adminOrigin + '/#home-cases');
    await page.getByRole('button', { name: '新增案例', exact: true }).click();
    await transferImages(dropzone('案例图片'), 'drop', 'home-case.png');
    await expect(dropzone('案例图片')).toContainText('home-case.png');

    await page.goto(adminOrigin + '/#hotel-suppliers');
    await page.reload();
    await page.getByRole('button', { name: '新增供应商', exact: true }).click();
    await page
      .getByRole('dialog', { name: '新增供应商' })
      .getByRole('button', { name: /^添加产品/ })
      .click();
    const firstInput = page.getByLabel('产品 1 上传图片', { exact: true });
    const secondZone = dropzone('产品 2 上传图片');
    await firstInput.focus();
    await secondZone.hover();
    expect(await transferImages(firstInput, 'paste', 'front.png', 'detail.png')).toBe(true);
    await expect(page.getByRole('img', { name: '产品 1 图片 2' })).toBeVisible();
    await expect(page.getByRole('img', { name: '产品 2 图片 1' })).toHaveCount(0);
    await transferImages(firstInput, 'paste', 'extra-one.png', 'extra-two.png');
    await expect(page.getByText('每款产品最多上传 3 张图')).toBeVisible();
    const editor = page.getByRole('textbox', { name: '公司／品牌名称' });
    await editor.focus();
    await secondZone.hover();
    expect(await transferImages(editor, 'paste', 'ignored.png')).toBe(false);
    await expect(page.getByRole('img', { name: '产品 2 图片 1' })).toHaveCount(0);
    await editor.blur();
    expect(await transferImages(page.locator('body'), 'paste', 'hover.png')).toBe(true);
    await expect(page.getByRole('img', { name: '产品 2 图片 1' })).toBeVisible();
    await transferImages(secondZone, 'drop', 'dropped.png');
    await expect(page.getByRole('img', { name: '产品 2 图片 2' })).toBeVisible();

    await page.goto(adminOrigin + '/#agent/starters');
    await page.reload();
    await page.getByRole('button', { name: '新增卡片', exact: true }).click();
    const customCover = page.getByLabel('自定义配图', { exact: true });
    await customCover.focus();
    expect(await transferImages(customCover, 'paste', 'starter.png')).toBe(true);
    await expect(page.getByRole('radio', { name: '自定义', exact: true })).toBeChecked();

    await page.goto(adminOrigin + '/#platform-settings');
    await page.reload();
    await transferImages(dropzone('客服二维码图片'), 'drop', 'support.png');
    await expect(page.getByRole('img', { name: '待保存的客服二维码' })).toBeVisible();
  } finally {
    if (server.connected) {
      server.send('close');
      const timer = setTimeout(() => server.kill(), 5_000);
      server.once('exit', () => clearTimeout(timer));
    }
  }
});
