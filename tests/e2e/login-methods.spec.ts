import { expect, test } from '@playwright/test';
import { fixturePassword } from '../support/constants';

test('首页按登录开关显示，两个入口可切换且都保留微信登录', async ({ page }) => {
  const web = 'http://127.0.0.1:3000';
  let loginMethods = { PHONE: false, EMAIL: true };
  await page.route('**/api/v1/auth/options', (route) =>
    route.fulfill({
      json: {
        setupRequired: false,
        emailVerificationRequired: false,
        passwordResetAvailable: true,
        wechatLoginAvailable: true,
        loginMethods,
      },
    }),
  );
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({ json: { csrfToken: 'browser-test' } }),
  );
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({
      status: 401,
      json: { message: '登录失败，请检查账号和密码后重试。' },
    }),
  );
  const email = page.getByLabel('邮箱或用户名', { exact: true });
  const phone = page.getByLabel('手机号或用户名', { exact: true });
  const toEmail = page.getByRole('button', { name: '使用邮箱登录', exact: true });
  const toPhone = page.getByRole('button', { name: '使用手机号登录', exact: true });
  const wechat = page.getByRole('link', { name: '微信登录', exact: true });
  await page.goto(web + '/login');
  await expect(email).toBeVisible();
  await expect(toPhone).toHaveCount(0);
  await expect(wechat).toBeVisible();

  loginMethods = { PHONE: true, EMAIL: false };
  await page.reload();
  await expect(phone).toBeVisible();
  await expect(toEmail).toHaveCount(0);
  await expect(wechat).toBeVisible();

  loginMethods = { PHONE: true, EMAIL: true };
  await page.setViewportSize({ width: 390, height: 850 });
  await page.reload();
  await expect(toEmail).toBeVisible();
  await expect(phone).toBeVisible();
  await toEmail.click();
  await expect(email).toBeVisible();
  await expect(wechat).toBeVisible();
  await email.fill('legacy@example.test');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  const request = page.waitForRequest((req) => req.url().endsWith('/api/v1/auth/login'));
  await page.getByRole('button', { name: '登录', exact: true }).click();
  expect((await request).postDataJSON()).toEqual({
    identifier: 'legacy@example.test',
    password: fixturePassword,
    method: 'EMAIL',
  });
  const error = page.getByText('登录失败，请检查账号和密码后重试。', { exact: true });
  await expect(error).toBeVisible();
  await toPhone.click();
  await expect(phone).toHaveValue('');
  await expect(error).toHaveCount(0);
  await expect(wechat).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  loginMethods = { PHONE: false, EMAIL: false };
  await page.reload();
  await expect(page.getByLabel('用户名', { exact: true })).toBeVisible();
  await expect(toEmail).toHaveCount(0);
  await expect(toPhone).toHaveCount(0);
  await expect(wechat).toBeVisible();
});
