import { test, expect } from '@playwright/test';
test('用户可以从首页访问注册与登录页面', async ({ page }, testInfo) => {
  await page.goto('http://127.0.0.1:3000');
  await page.screenshot({ path: testInfo.outputPath('home.png'), fullPage: true });
  await page.getByRole('link', { name: '创建账号', exact: true }).click();
  await expect(page.getByRole('heading', { name: '创建 Hotel AI 账号' })).toBeVisible();
  await expect(page.getByRole('button', { name: '注册（即将开放）' })).toBeDisabled();
  await page.getByRole('link', { name: '已有账号？前往登录' }).click();
  await expect(page.getByRole('heading', { name: '登录 Hotel AI' })).toBeVisible();
});
test('后台导航显示真实实现状态', async ({ page }, testInfo) => {
  await page.goto('http://127.0.0.1:3001');
  await page.getByRole('menuitem', { name: '套餐与积分' }).click();
  await expect(page.getByRole('heading', { name: '套餐与积分' })).toBeVisible();
  await expect(page.getByText('待实现', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('admin.png'), fullPage: true });
});
