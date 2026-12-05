import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { fixturePassword } from '../support/constants';

const webOrigin = 'http://127.0.0.1:3000';
const adminOrigin = 'http://127.0.0.1:3001';

test('后台赠送即时订阅和下一期，用户可查看并在撤销后恢复续订入口', async ({ browser }) => {
  test.setTimeout(90_000);
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const managerContext = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const memberContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  try {
    const port = await new Promise<number>((done, reject) => {
      const timeout = setTimeout(() => reject(new Error('赠送订阅测试 API 启动超时')), 30_000);
      server.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      server.once('message', (message: { port?: number }) => {
        clearTimeout(timeout);
        if (message.port) done(message.port);
        else reject(new Error('赠送订阅测试 API 启动失败'));
      });
    });
    const target = `http://127.0.0.1:${port}`;
    for (const context of [managerContext, memberContext]) {
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const headers = route.request().headers();
        if (url.origin === adminOrigin) headers['x-hotel-client'] = 'admin';
        await route.fulfill({
          response: await route.fetch({
            url: target + url.pathname + url.search,
            headers,
            maxRetries: route.request().method() === 'GET' ? 2 : 0,
          }),
        });
      });
    }
    async function post(page: Page, path: string, data: object) {
      const api = target + '/api/v1';
      const { csrfToken } = await (await page.request.get(api + '/auth/csrf')).json();
      const response = await page.request.post(api + path, {
        headers: { Origin: webOrigin, 'x-csrf-token': csrfToken },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
    }
    const manager = await managerContext.newPage();
    const member = await memberContext.newPage();
    await post(manager, '/auth/setup', { username: 'gift_admin', password: fixturePassword });
    await post(member, '/auth/register', { username: 'gift_member', password: fixturePassword });
    await post(manager, '/admin/billing/plans', {
      code: 'gift-starter',
      name: '体验套餐',
      periodCredits: '100.25',
      priceMinor: '1500',
      enabled: true,
    });

    await manager.goto(adminOrigin + '/#users');
    await manager
      .getByRole('button', { name: /gift_member/ })
      .first()
      .click();
    const archive = manager.getByRole('dialog', { name: /用户档案 · gift_member/ });
    const form = manager.getByRole('dialog', { name: '赠送订阅', exact: true });
    for (const [preview, reason] of [
      ['提交成功后立即生效', '后台即时体验赠送'],
      ['当前期满后生效', '后台赠送下一期'],
    ] as const) {
      await archive.getByRole('button', { name: '赠送订阅' }).click();
      await expect(form).toContainText(preview);
      await expect(form).toContainText('发放 100.25 积分');
      await form.getByLabel('赠送原因（仅后台可见）').fill(reason);
      await form.getByRole('button', { name: '赠送订阅', exact: true }).click();
      await expect(form).toBeHidden();
    }
    await expect(archive).toContainText('下期已获赠');

    await member.goto(webOrigin + '/dashboard/billing');
    await expect(member.getByTestId('available-credits')).toHaveText('100.25');
    await expect(member.getByText('管理员赠送', { exact: true })).toBeVisible();
    await expect(member.getByRole('button', { name: '下期已获赠' })).toBeDisabled();
    await member.getByRole('tab', { name: '赠送记录' }).click();
    const records = member.getByRole('tabpanel');
    await expect(records.getByRole('row').filter({ hasText: '体验套餐' })).toHaveCount(2);
    await expect(records).toContainText('待生效');
    await expect(records).not.toContainText('后台赠送下一期');
    expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await archive.getByRole('button', { name: '关闭', exact: true }).click();
    await manager.goto(adminOrigin + '/#billing/gifts');
    const scheduled = manager.getByRole('row').filter({ hasText: '待生效' });
    await scheduled.getByRole('button', { name: '撤销赠送' }).click();
    const revoke = manager.getByRole('dialog', { name: '撤销待生效赠送' });
    await revoke.getByLabel('撤销原因（仅后台可见）').fill('取消原续期安排');
    await revoke.getByRole('button', { name: '撤销赠送' }).click();
    await expect(manager.getByRole('row').filter({ hasText: '取消原续期安排' })).toContainText(
      '已撤销',
    );

    await member.getByRole('button', { name: '刷新积分' }).click();
    await expect(records).toContainText('已撤销');
    await expect(member.getByRole('button', { name: '续订下一期' })).toBeEnabled();
    await expect(member.getByTestId('available-credits')).toHaveText('100.25');
  } finally {
    await Promise.all([managerContext.close(), memberContext.close()]);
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
