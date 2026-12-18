import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { fixturePassword } from '../support/constants';

const web = 'http://127.0.0.1:3000';
const admin = 'http://127.0.0.1:3001';

test('后台配置不限体验，新用户在手机创作和签到，并可在桌面开通正式套餐', async ({ browser }) => {
  test.setTimeout(120_000);
  const server = fork(resolve(__dirname, '../support/agent-proposals-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const managerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const userContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('体验测试 API 启动超时')), 45_000);
      server.once('error', (cause) => {
        clearTimeout(timer);
        reject(cause);
      });
      server.once('message', (message: { port?: number }) => {
        clearTimeout(timer);
        if (message.port) resolve(message.port);
        else reject(new Error('体验测试 API 启动失败'));
      });
    });
    const target = 'http://127.0.0.1:' + port;
    for (const context of [managerContext, userContext]) {
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const headers = route.request().headers();
        if (url.origin === admin) headers['x-hotel-client'] = 'admin';
        const response = await route.fetch({ url: target + url.pathname + url.search, headers });
        await route.fulfill({ response });
      });
    }

    async function write(page: Page, path: string, data: object, method = 'POST', origin = admin) {
      const api = target + '/api/v1';
      const client: Record<string, string> = origin === admin ? { 'x-hotel-client': 'admin' } : {};
      const { csrfToken } = await (
        await page.request.get(api + '/auth/csrf', { headers: client })
      ).json();
      const response = await page.request.fetch(api + path, {
        method,
        headers: { Origin: origin, 'x-csrf-token': csrfToken, ...client },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
    }

    const manager = await managerContext.newPage();
    await write(manager, '/auth/login', {
      identifier: 'proposal_browser',
      password: fixturePassword,
    });
    await manager.goto(admin + '/#billing/plans');
    await manager.getByRole('button', { name: '新建套餐' }).click();
    const editor = manager.getByRole('dialog');
    await editor.getByLabel('套餐标识').fill('browser-registration-trial');
    await editor.getByLabel('套餐名称').fill('新用户体验');
    await editor.getByLabel('套餐类型').click();
    await manager.getByText('仅赠送', { exact: true }).click();
    await editor.getByLabel('每期积分').fill('30.00');
    await editor.getByRole('switch', { name: '自动赠送给新注册用户' }).click();
    await expect(editor.getByText('不限', { exact: true })).toBeVisible();
    await editor.getByRole('button', { name: '保存套餐' }).click();
    await expect(editor).toBeHidden();
    await expect(manager.getByText('自动赠送中', { exact: true })).toBeVisible();
    await write(
      manager,
      '/admin/billing/check-in/settings',
      {
        enabled: true,
        rewardAmount: '10.00',
        expectedRevision: 1,
      },
      'PATCH',
    );

    const person = await userContext.newPage();
    await person.goto(web + '/register');
    await person.getByLabel('用户名', { exact: true }).fill('browser_trial_member');
    await person.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await person.getByRole('button', { name: '注册并进入控制台', exact: true }).click();
    await expect(person).toHaveURL(web + '/dashboard/agent');
    await person
      .getByRole('dialog', { name: '酒店资料与偏好' })
      .getByRole('button', { name: '先开始聊天', exact: true })
      .click();
    await person.getByRole('button', { name: '打开导航' }).click();
    const drawerNav = person.getByRole('dialog', { name: '控制台导航' });
    await expect(drawerNav.getByRole('link', { name: '概览', exact: true })).toHaveCount(0);
    await drawerNav.getByRole('link', { name: '订阅与积分' }).click();
    await expect(person.getByText('体验积分已到账', { exact: true })).toBeVisible();
    expect(await person.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await person.getByRole('link', { name: '制作酒店海报' }).click();
    await expect(person.getByLabel('宣传主题')).toHaveValue(/周末住宿优惠海报/);
    await person.getByRole('button', { name: '生成图片' }).click();
    await expect(person.getByRole('img', { name: '本次生成的图片' })).toBeVisible({
      timeout: 30_000,
    });
    await person.goto(web + '/dashboard/billing');
    await expect(person.getByTestId('available-credits')).toHaveText('25.00');
    await expect(person.getByText('体验积分已到账', { exact: true })).toHaveCount(0);

    await expect(person.getByText('注册赠送', { exact: true }).first()).toBeVisible();
    const checkIn = person.getByRole('region', { name: '每日签到' });
    await checkIn.getByRole('button', { name: '领取 10.00 积分' }).click();
    await expect(person.getByTestId('available-credits')).toHaveText('35.00');
    await expect(checkIn).toContainText('今日已领取');

    await person.setViewportSize({ width: 1280, height: 900 });
    await person.goto(web + '/pricing');
    await expect(person.getByRole('article', { name: '建议交互测试' })).toBeVisible();
    await expect(person.getByRole('article', { name: '新用户体验' })).toHaveCount(0);
    await person.goto(web + '/dashboard/billing?plans=1');
    const drawer = person.getByRole('dialog');
    await expect(drawer.getByRole('article', { name: '新用户体验' })).toHaveCount(0);
    await drawer.getByRole('button', { name: '开通此套餐' }).click();
    await expect(person.getByRole('heading', { name: '确认开通正式套餐' })).toBeVisible();
    await person.getByRole('checkbox', { name: /我已了解 30 天有效期/ }).check();
    const created = person.waitForResponse(
      (response) =>
        response.url().endsWith('/billing/orders') && response.request().method() === 'POST',
    );
    await person.getByRole('button', { name: '提交订阅申请' }).click();
    const orderResponse = await created;
    expect(orderResponse.ok()).toBe(true);
    const order = await orderResponse.json();
    await write(manager, '/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: order.amountMinor,
      reason: '浏览器测试核对到账',
    });
    await person.goto(web + '/dashboard/billing');
    await expect(person.getByRole('heading', { name: '建议交互测试' })).toBeVisible();
    await expect(person.getByTestId('available-credits')).toHaveText('1,035.00');
    const creditBatches = person.getByLabel('积分余额和到期时间', { exact: true });
    await expect(creditBatches.getByText('新用户体验积分', { exact: true })).toBeVisible();

    await manager.getByRole('tab', { name: '注册赠送' }).click();
    await expect(
      manager.getByRole('row', { name: /browser_trial_member.*新用户体验/ }),
    ).toBeVisible();
  } finally {
    await Promise.all([managerContext.close(), userContext.close()]);
    if (server.connected) server.send({ type: 'close' });
    if (server.exitCode === null) {
      await new Promise<void>((done) => {
        const timer = setTimeout(() => {
          server.kill();
          done();
        }, 1_000);
        server.once('exit', () => {
          clearTimeout(timer);
          done();
        });
      });
    }
  }
});
