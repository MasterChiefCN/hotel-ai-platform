import { expect, test } from '@playwright/test';

test('长图编辑预览按板块跟随，浏览预览不移动表单，点击才展开定位', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/options') {
      await route.fulfill({ json: { guestModeEnabled: true } });
    } else if (path === '/api/v1/public/ota/catalog') {
      await route.fulfill({
        json: {
          templates: [{ scene: 'listing', versionId: 'test', config: {} }],
          generation: null,
        },
      });
    } else {
      await route.fulfill({ status: 401, json: { message: '请登录' } });
    }
  });
  await page.goto(new URL('/dashboard/ota?tab=listing', baseURL ?? 'http://127.0.0.1:3000').href);
  const block = (name: string) =>
    page.locator('.ota-listing-block').filter({ has: page.getByRole('checkbox', { name }) });
  const preview = page.getByRole('region', { name: '长图编辑预览' });
  const jump = (name: string) => preview.getByRole('button', { name: '定位到' + name });
  await expect(page.getByText('长图就绪清单')).toBeVisible();
  await page.getByLabel('酒店标题', { exact: true }).fill('海岸酒店');
  for (const name of ['酒店住宿', '酒店餐饮', '酒店玩乐', '亲子活动', '特色展示']) {
    await page.getByRole('checkbox', { name, exact: true }).check();
    await block(name)
      .getByLabel('描述', { exact: true })
      .fill(name + '的介绍');
  }
  await block('酒店玩乐').getByRole('button', { name: '收起' }).click();
  await block('酒店住宿').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect
    .poll(() =>
      jump('酒店住宿').evaluate((el) =>
        Math.abs(el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top),
      ),
    )
    .toBeLessThan(2);
  await expect(preview).toBeInViewport({ ratio: 1 });
  const pageY = await page.evaluate(() => window.scrollY);
  const previewY = await preview.evaluate((el) => el.scrollTop);
  await preview.hover();
  await page.mouse.wheel(0, 900);
  await expect.poll(() => preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(previewY);
  await page.mouse.wheel(0, 900);
  await expect(block('酒店玩乐').getByRole('button', { name: '展开' })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(pageY);
  await jump('酒店玩乐').click();
  await expect(block('酒店玩乐').getByLabel('模块标题')).toBeFocused();
  await expect(block('酒店玩乐').getByLabel('描述')).toHaveValue('酒店玩乐的介绍');
  await jump('酒店概览').click();
  await expect(page.getByLabel('酒店标题', { exact: true })).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '结果与版本' }).click();
  await jump('酒店餐饮').click();
  await expect(block('酒店餐饮').getByLabel('模块标题')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
