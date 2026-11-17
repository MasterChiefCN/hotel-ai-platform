import { test, expect } from '@playwright/test';

test('批量结果与创作记录在浏览器前进、后退后同步恢复', async ({ page }) => {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    if (path.endsWith('/auth/me'))
      json = { id: 'review-user', username: 'review_user', platformRole: 'USER' };
    if (path.endsWith('/billing/summary'))
      json = {
        available: '0.00',
        periodUsed: '0.00',
        held: '0.00',
        periodEndsAt: null,
        subscription: null,
        grants: [],
      };
    if (path.endsWith('/visual-factory/templates')) json = { templates: [], generation: null };
    if (path.endsWith('/visual-factory/cards')) json = [];
    if (path.endsWith('/visual-factory/creations')) json = { page: 1, total: 0, items: [] };
    if (path.endsWith('/visual-factory/batches'))
      json = [
        {
          id: 'review-batch',
          name: 'Review batch',
          createdAt: '2026-11-17T00:00:00Z',
          itemCount: 0,
        },
      ];
    if (path.endsWith('/visual-factory/batches/review-batch'))
      json = { id: 'review-batch', template: { name: 'Review batch' }, form: {}, items: [] };
    await route.fulfill({ json });
  });
  await page.goto('http://127.0.0.1:3000/dashboard/visual-factory?history=1');
  await page.getByRole('region', { name: '批量修图记录' }).getByRole('button').click();
  await expect(page.locator('h1')).toHaveText('Review batch · 批量结果');
  await page.goBack();
  await expect(page).toHaveURL(/history=1/);
  await expect(page.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/batch=review-batch/);
  await expect(page.locator('h1')).toHaveText('Review batch · 批量结果');
  await page.getByRole('button', { name: '返回创作记录' }).click();
  await expect(page).toHaveURL(/history=1/);
  await expect(page.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();
});
