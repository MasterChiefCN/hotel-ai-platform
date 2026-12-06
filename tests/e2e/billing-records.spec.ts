import { test, expect, type Page } from '@playwright/test';
import {
  DEFAULT_PLAN_FEATURES,
  type BillingSummary,
  type LedgerView,
  type OrderView,
} from '../../packages/contracts/src/billing';

const web = 'http://127.0.0.1:3000';
const summary: BillingSummary = {
  available: '6439.04',
  periodUsed: '60.96',
  held: '0.00',
  periodEndsAt: '2026-12-09T07:15:00Z',
  subscription: {
    id: 'subscription',
    planId: 'advanced',
    planName: '进阶套餐',
    paidThrough: '2027-01-08T07:15:00Z',
    periodCredits: '6500.00',
    priceMinor: '19900',
    orderAmountMinor: '19900',
    features: DEFAULT_PLAN_FEATURES,
    startsAt: '2026-11-09T07:15:00Z',
    endsAt: '2026-12-09T07:15:00Z',
    source: 'PURCHASE',
    nextPeriod: {
      planName: '进阶套餐',
      periodCredits: '6500.00',
      startsAt: '2026-12-09T07:15:00Z',
      endsAt: '2027-01-08T07:15:00Z',
      source: 'PURCHASE',
    },
  },
  grants: [],
};

async function openBilling(page: Page, count = 68) {
  const ledger: LedgerView[] = Array.from({ length: count }, (_, index) => ({
    id: `ledger-${index}`,
    kind: index % 15 === 0 ? 'GRANT' : 'SETTLE',
    deltaRemaining: index % 15 === 0 ? '6500.00' : '-0.30',
    deltaHeld: '0.00',
    reason: `积分记录 ${index + 1}`,
    createdAt: '2026-11-14T00:40:00Z',
  }));
  const orders: OrderView[] = Array.from({ length: count }, (_, index) => ({
    id: `order-${index}`,
    orderNo: `BILLING${String(index + 1).padStart(4, '0')}`,
    userId: 'billing-user',
    username: 'billing_user',
    planName: '进阶套餐',
    planId: 'advanced-plan',
    amountMinor: '19900',
    currency: 'CNY',
    periodCredits: '6500.00',
    status: 'PAID',
    kind: 'RENEW',
    scheduleConfirmed: true,
    terminatedAt: null,
    startsAt: '2026-11-09T07:15:00Z',
    endsAt: '2026-12-09T07:15:00Z',
    expiresAt: '2026-11-09T07:30:00Z',
    createdAt: '2026-11-09T07:00:00Z',
    paidAt: '2026-11-09T07:15:00Z',
    paymentProvider: null,
  }));
  const ledgerRequests: string[] = [];
  let gate: Promise<void> | undefined;
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    let json: unknown;
    switch (url.pathname) {
      case '/api/v1/auth/me':
        json = { id: 'billing-user', username: 'billing_user', platformRole: 'USER' };
        break;
      case '/api/v1/billing/summary':
        json = summary;
        break;
      case '/api/v1/billing/payments':
        json = {
          wechat: { enabled: false, implemented: true, mode: 'NATIVE' },
          manualConfirmation: true,
        };
        break;
      case '/api/v1/billing/ledger': {
        if (gate) await gate;
        ledgerRequests.push(url.search);
        const rawKind = url.searchParams.get('kind');
        const allowedKinds = rawKind ? new Set(rawKind.split(',')) : null;
        const items = allowedKinds ? ledger.filter((row) => allowedKinds.has(row.kind)) : ledger;
        const pageNum = Number(url.searchParams.get('page') || 1);
        const pageSize = Number(url.searchParams.get('pageSize') || 20);
        json = {
          items: items.slice((pageNum - 1) * pageSize, pageNum * pageSize),
          page: pageNum,
          pageSize,
          total: items.length,
        };
        break;
      }
      case '/api/v1/billing/orders': {
        if (gate) await gate;
        const pageNum = Number(url.searchParams.get('page') || 1);
        const pageSize = Number(url.searchParams.get('pageSize') || 20);
        json = {
          items: orders.slice((pageNum - 1) * pageSize, pageNum * pageSize),
          page: pageNum,
          pageSize,
          total: orders.length,
        };
        break;
      }
      default:
        await route.fulfill({ status: 404, json: { message: 'Unexpected fixture API' } });
        return;
    }
    await route.fulfill({ json });
  });
  await page.goto(web + '/dashboard/billing');
  await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-busy', 'false');
  return {
    ledgerRequests,
    hold() {
      let release!: () => void;
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        gate = undefined;
        release();
      };
    },
  };
}

test('桌面账单采用整页自然纵向滚动、悬浮规则无跳动、服务端类型筛选及各页签进度保留', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await openBilling(page);
  const panel = page.getByRole('tabpanel');
  const scroll = page.getByRole('region', { name: '积分明细列表' });
  const rows = panel.locator('tbody tr');
  const size = panel.getByRole('combobox', { name: '每页条数' });
  const next = panel.getByRole('button', { name: '下一页' });

  // 计费规则悬浮弹出，不顶推下方概览卡片
  const overviewTopBefore = (await page.locator('.billing-overview').boundingBox())!.y;
  const rulesBtn = page.getByRole('button', { name: '计费规则', exact: true });
  await rulesBtn.click();
  await expect(page.getByRole('region', { name: '计费规则说明' })).toBeVisible();
  expect((await page.locator('.billing-overview').boundingBox())!.y).toBe(overviewTopBefore);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: '计费规则说明' })).toBeHidden();
  await expect(rulesBtn).toBeFocused();

  await expect(size).toHaveValue('10');
  await expect(size).toHaveCSS('appearance', 'none');
  await expect(size).toHaveCSS('border-radius', '7px');
  await expect(size).toHaveCSS('border-top-color', 'rgb(212, 212, 205)');
  const [sizeBox, nextBox] = await Promise.all([size.boundingBox(), next.boundingBox()]);
  expect(Math.abs(sizeBox!.height - nextBox!.height)).toBeLessThanOrEqual(1);
  await expect(rows).toHaveCount(10);
  await expect(panel.getByLabel('第 1 页，共 7 页', { exact: true })).toBeVisible();
  // 桌面取消固定高度内部滚动，改为整页自然纵向滚动
  expect(
    await scroll.evaluate((element) => element.scrollHeight - element.clientHeight),
  ).toBeLessThanOrEqual(1);

  const release = fixture.hold();
  await next.click();
  await expect(panel).toHaveAttribute('aria-busy', 'true');
  await expect(next).toBeDisabled();
  await expect(size).toBeDisabled();
  release();
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await expect(rows.first()).toContainText('积分记录 11');
  await expect(panel.getByLabel('第 2 页，共 7 页', { exact: true })).toBeVisible();

  // 服务端类型筛选：点击「发放」回到第 1 页并传递 kind=GRANT
  const filters = page.getByRole('group', { name: '流水类型筛选' });
  await filters.getByRole('button', { name: '发放', exact: true }).click();
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('积分记录 1');
  expect(fixture.ledgerRequests.some((q) => q.includes('kind=GRANT') && q.includes('page=1'))).toBe(
    true,
  );

  // 空筛选结果提示并可一键恢复全部
  await filters.getByRole('button', { name: '调整与作废', exact: true }).click();
  await expect(panel.getByRole('heading', { name: '当前筛选下暂无流水记录' })).toBeVisible();
  await panel.getByRole('button', { name: '查看全部记录', exact: true }).click();
  await expect(rows).toHaveCount(10);
  await expect(panel.getByLabel('第 1 页，共 7 页', { exact: true })).toBeVisible();

  // 切至第 2 页后验证切页签进度独立保留
  await next.click();
  await expect(rows.first()).toContainText('积分记录 11');

  await page.getByRole('tab', { name: '订阅订单', exact: true }).click();
  await expect(rows).toHaveCount(10);
  await expect(size).toHaveValue('10');
  await size.selectOption('20');
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await expect(rows).toHaveCount(20);
  await next.click();
  await expect(rows.first()).toContainText('BILLING0021');
  await page.getByRole('tab', { name: '积分明细', exact: true }).click();
  await expect(size).toHaveValue('10');
  await expect(rows.first()).toContainText('积分记录 11');
  await page.getByRole('tab', { name: '订阅订单', exact: true }).click();
  await expect(size).toHaveValue('20');
  await expect(rows.first()).toContainText('BILLING0021');
  await size.selectOption('50');
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText('BILLING0001');
  await next.click();
  await expect(rows).toHaveCount(18);
  await expect(rows.first()).toContainText('BILLING0051');
  await expect(rows.last()).toContainText('BILLING0068');
  await expect(next).toBeDisabled();

  for (const width of [768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  await page.locator('.billing-records').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('billing-desktop.png'), fullPage: true });
});

test('手机账单使用自然纵向滚动，翻页回到列表顶部，窄屏分页可操作', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBilling(page);
  const panel = page.getByRole('tabpanel');
  const scroll = page.getByRole('region', { name: '积分明细列表' });
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(10);
  expect(
    await scroll.evaluate((element) => element.scrollHeight - element.clientHeight),
  ).toBeLessThanOrEqual(1);
  await panel.getByRole('button', { name: '下一页' }).click();
  await expect(rows.first()).toContainText('积分记录 11');
  await expect
    .poll(async () => (await page.locator('.billing-records').boundingBox())!.y)
    .toBeGreaterThanOrEqual(-1);
  expect((await page.locator('.billing-records').boundingBox())!.y).toBeLessThan(60);
  for (const width of [320, 390, 600]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    for (const control of [
      panel.getByRole('button', { name: '下一页' }),
      panel.getByRole('combobox'),
    ]) {
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('billing-mobile.png'), fullPage: true });
});

test('空记录仍有独立空状态，前后翻页禁用', async ({ page }) => {
  await openBilling(page, 0);
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('heading', { name: '暂无积分记录' })).toBeVisible();
  await expect(panel.getByRole('button', { name: '上一页' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: '下一页' })).toBeDisabled();
  await page.getByRole('tab', { name: '订阅订单', exact: true }).click();
  await expect(panel.getByRole('heading', { name: '暂无订阅订单' })).toBeVisible();
});
