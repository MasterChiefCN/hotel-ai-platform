import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fixturePassword } from '../support/constants';

test('后台保存生成参数，用户端同步有限和不限字数，窄屏布局可用', async ({ browser }, info) => {
  test.setTimeout(120000);
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const contexts: BrowserContext[] = [];
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('隔离服务启动超时')), 60000);
      server.once('message', (raw) => {
        clearTimeout(timeout);
        const value = raw as { port?: number };
        if (value.port) resolve(value.port);
        else reject(new Error('隔离服务启动失败'));
      });
      server.once('error', reject);
    });
    const api = 'http://127.0.0.1:' + port;
    async function pageFor() {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      contexts.push(context);
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const headers = { ...route.request().headers() };
        if (url.port === '3001') headers['x-hotel-client'] = 'admin';
        const response = await route.fetch({
          url: api + url.pathname + url.search,
          headers,
          maxRetries: route.request().method() === 'GET' ? 2 : 0,
        });
        await route.fulfill({ response });
      });
      return context.newPage();
    }
    async function write(page: Page, path: string, body: object, admin = false) {
      const headers: Record<string, string> = {
        Origin: admin ? 'http://127.0.0.1:3001' : 'http://127.0.0.1:3000',
      };
      if (admin) headers['x-hotel-client'] = 'admin';
      const token = await (await page.request.get(api + '/api/v1/auth/csrf', { headers })).json();
      const response = await page.request.post(api + '/api/v1' + path, {
        headers: { ...headers, 'x-csrf-token': token.csrfToken },
        data: body,
      });
      expect(response.ok(), await response.text()).toBe(true);
    }
    const manager = await pageFor(),
      user = await pageFor();
    await write(manager, '/auth/setup', { username: 'limits_admin', password: fixturePassword });
    await write(
      manager,
      '/auth/login',
      { identifier: 'limits_admin', password: fixturePassword },
      true,
    );
    await write(user, '/auth/register', { username: 'limits_user', password: fixturePassword });
    await manager.goto('http://127.0.0.1:3001/#channels');
    await manager.getByRole('tab', { name: '全平台模型', exact: true }).click();
    await expect(
      manager.getByRole('spinbutton', { name: '最大输出 Token', exact: true }),
    ).toHaveValue('4096');
    await manager.getByRole('spinbutton', { name: '最大输出 Token', exact: true }).fill('8192');
    await manager.getByRole('switch', { name: '创作描述字符数限制', exact: true }).click();
    const save = async () => {
      const done = manager.waitForResponse(
        (r) =>
          r.url().endsWith('/admin/generation-settings') &&
          r.request().method() === 'PATCH' &&
          r.status() === 200,
        { timeout: 15000 },
      );
      await manager.getByRole('button', { name: '保存设置', exact: true }).click();
      await done;
    };
    await save();
    await manager.reload();
    await manager.getByRole('tab', { name: '全平台模型', exact: true }).click();
    await expect(
      manager.getByRole('spinbutton', { name: '最大输出 Token', exact: true }),
    ).toHaveValue('8192');
    await expect(
      manager.getByRole('switch', { name: '创作描述字符数限制', exact: true }),
    ).not.toBeChecked();
    await manager.screenshot({
      path: info.outputPath('generation-settings-1440.png'),
      fullPage: true,
    });
    await user.goto('http://127.0.0.1:3000/dashboard/visual-factory?board=free');
    await user.getByRole('button', { name: /新建自定义卡片/ }).click();
    const description = user.getByLabel('创作描述', { exact: true });
    await expect(description).not.toHaveAttribute('maxlength');
    await description.fill('字'.repeat(3000));
    await expect(description).toHaveValue('字'.repeat(3000));
    await expect(user.getByText('3000 字', { exact: true })).toBeVisible();
    await manager.getByRole('switch', { name: '创作描述字符数限制', exact: true }).click();
    await manager.getByRole('spinbutton', { name: '创作描述字符数', exact: true }).fill('7');
    await save();
    await user.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(description).toHaveAttribute('maxlength', '7');
    await description.fill('酒店周末创作');
    await expect(user.getByText('6 / 7 字', { exact: true })).toBeVisible();
    await manager.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await manager.screenshot({
      path: info.outputPath('generation-settings-390.png'),
      fullPage: true,
    });
    await user.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await user.screenshot({ path: info.outputPath('generation-input-390.png'), fullPage: true });
  } finally {
    await Promise.allSettled(contexts.map((context) => context.close()));
    if (server.connected) server.send('close');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        server.kill();
        resolve();
      }, 10000);
      server.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
});
