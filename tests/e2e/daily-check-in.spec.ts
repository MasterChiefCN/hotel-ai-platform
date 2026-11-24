import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type {
  AdminPlanView,
  DailyCheckInReceipt,
  OrderView,
} from '../../packages/contracts/src/billing';
import { fixturePassword } from '../support/constants';

const webOrigin = 'http://127.0.0.1:3000';
const adminOrigin = 'http://127.0.0.1:3001';

test('管理员开启签到后，有效订阅用户可在手机端领取，余额和明细更新且后台可查', async ({
  browser,
}) => {
  test.setTimeout(90000);
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const adminContext = await browser.newContext();
  const userContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  try {
    const port = await new Promise<number>((done, reject) => {
      const timeout = setTimeout(() => reject(new Error('签到测试 API 启动超时')), 30000);
      server.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      server.once('message', (value: { port?: number }) => {
        clearTimeout(timeout);
        if (value.port) done(value.port);
        else reject(new Error('签到测试 API 启动失败'));
      });
    });
    const target = 'http://127.0.0.1:' + port;
    for (const context of [adminContext, userContext]) {
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const headers = route.request().headers();
        if (url.origin === adminOrigin) headers['x-hotel-client'] = 'admin';
        const response = await route.fetch({ url: target + url.pathname + url.search, headers });
        await route.fulfill({ response });
      });
    }

    async function post<T>(page: Page, path: string, data: object) {
      const api = target + '/api/v1';
      const token = await (await page.request.get(api + '/auth/csrf')).json();
      const response = await page.request.post(api + path, {
        headers: { Origin: webOrigin, 'x-csrf-token': token.csrfToken },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json() as Promise<T>;
    }

    const manager = await adminContext.newPage();
    const member = await userContext.newPage();
    await post(manager, '/auth/setup', { username: 'checkin_admin', password: fixturePassword });
    await post(member, '/auth/register', { username: 'checkin_member', password: fixturePassword });

    await manager.goto(adminOrigin + '/#billing/check-in');
    await expect(manager.getByRole('tab', { name: '签到设置' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const toggle = manager.getByRole('switch', { name: '开启每日签到' });
    const amount = manager.getByLabel('每日奖励积分');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(amount).toHaveValue('10.00');
    await toggle.click();
    await amount.fill('10.25');
    await manager.getByRole('button', { name: '保存签到设置' }).click();
    await expect(manager.getByRole('status').filter({ hasText: '签到设置已保存' })).toBeVisible();

    await member.goto(webOrigin + '/dashboard/billing');
    await expect(member.getByRole('heading', { name: '订阅与积分' })).toBeVisible();
    await expect(member.getByText('暂未开通周期额度')).toBeVisible();
    const checkIn = member.getByRole('region', { name: '每日签到' });
    await expect(checkIn).toHaveCount(0);

    const plans = await post<AdminPlanView[]>(manager, '/admin/billing/plans', {
      code: 'daily-membership',
      name: '签到月卡',
      periodCredits: '100.00',
      priceMinor: '9900',
      enabled: true,
    });
    const order = await post<OrderView>(member, '/billing/orders', {
      planId: plans[0]!.id,
      planRevision: plans[0]!.revision,
      idempotencyKey: 'checkin_purchased_plan',
      acceptBillingRules: true,
    });
    await post(manager, '/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '9900',
      reason: '线下实际收款已核对',
    });
    await member.getByRole('button', { name: '刷新积分' }).click();
    await expect(member.getByTestId('available-credits')).toHaveText('100.00');
    const receiptResponse = member.waitForResponse(
      (response) =>
        response.url().endsWith('/billing/check-in') && response.request().method() === 'POST',
    );
    await checkIn.getByRole('button', { name: '领取 10.25 积分' }).click();
    const response = await receiptResponse;
    expect(response.ok()).toBe(true);
    const receipt: DailyCheckInReceipt = await response.json();
    await expect(checkIn).toContainText('今日已领取 10.25 积分');
    await expect(member.getByTestId('available-credits')).toHaveText('110.25');
    const entry = member.getByRole('row').filter({ hasText: '每日签到奖励' });
    await expect(entry).toContainText('+10.25');
    await expect(entry.locator('time')).toHaveAttribute('datetime', receipt.expiresAt);
    await member.reload();
    await expect(checkIn).toContainText('今日已领取');
    await expect(checkIn.getByRole('button')).toHaveCount(0);

    await member.goto(webOrigin + '/dashboard');
    await expect(member.getByTestId('available-credits')).toHaveText('110.25');
    await expect(member.locator('.ov-credits-total')).toHaveText('积分');

    await manager.getByLabel('用户名', { exact: true }).fill('checkin_member');
    await manager.getByLabel('签到日期').fill(receipt.businessDate);
    await manager.getByRole('button', { name: '查询记录' }).click();
    const row = manager.getByRole('row').filter({ hasText: 'checkin_member' });
    await expect(row).toContainText('签到月卡');
    await expect(row).toContainText('10.25');
    await expect(row).toContainText('已发放');
  } finally {
    await Promise.all([adminContext.close(), userContext.close()]);
    if (server.connected) server.send('close');
    if (server.exitCode === null) {
      await new Promise<void>((done) => {
        const timer = setTimeout(() => {
          server.kill();
          done();
        }, 1000);
        server.once('exit', () => {
          clearTimeout(timer);
          done();
        });
      });
    }
  }
});
