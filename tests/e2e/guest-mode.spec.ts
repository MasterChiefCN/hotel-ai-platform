import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { fixturePassword } from '../support/constants';

const web = 'http://127.0.0.1:3000';
const admin = 'http://127.0.0.1:3001';

test('管理员配置游客开关与助手示例后，游客免登录预览控制台并在注册后自动回到原页恢复草稿', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const server = fork(resolve(__dirname, '../support/agent-proposals-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const managerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const guestContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });

  try {
    const port = await new Promise<number>((resolvePort, reject) => {
      const timer = setTimeout(() => reject(new Error('游客模式测试 API 启动超时')), 45_000);
      server.once('error', (cause) => {
        clearTimeout(timer);
        reject(cause);
      });
      server.once('message', (message: { port?: number }) => {
        clearTimeout(timer);
        if (message.port) resolvePort(message.port);
        else reject(new Error('游客模式测试 API 启动失败'));
      });
    });

    const target = 'http://127.0.0.1:' + port;
    for (const context of [managerContext, guestContext]) {
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const headers = route.request().headers();
        if (url.origin === admin) headers['x-hotel-client'] = 'admin';
        const response = await route.fetch({ url: target + url.pathname + url.search, headers });
        await route.fulfill({ response });
      });
    }

    async function write(page: Page, path: string, data: object, method = 'POST', origin = admin) {
      const apiBase = target + '/api/v1';
      const client: Record<string, string> = origin === admin ? { 'x-hotel-client': 'admin' } : {};
      const { csrfToken } = await (
        await page.request.get(apiBase + '/auth/csrf', { headers: client })
      ).json();
      const response = await page.request.fetch(apiBase + path, {
        method,
        headers: { Origin: origin, 'x-csrf-token': csrfToken, ...client },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
    }

    // 1. Default OFF: unauthenticated /dashboard redirects to /login
    const guest = await guestContext.newPage();
    await guest.goto(web + '/dashboard');
    await expect(guest).toHaveURL(/auth=login/);

    await guest.goto(web + '/suppliers');
    await expect(guest).toHaveURL(web + '/dashboard/suppliers');
    await expect(
      guest.getByRole('main').getByRole('heading', { name: '酒店供应链' }),
    ).toBeVisible();
    const supplierNav = guest.getByRole('navigation', { name: '控制台导航' });
    await expect(supplierNav.getByRole('link', { name: '酒店供应链' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await supplierNav.getByRole('link', { name: '视图工厂' }).click();
    await expect(guest).toHaveURL(/auth=login/);

    // 2. Admin signs in, turns ON Guest Mode in 平台设置, and configures Agent Guest Showcase
    const manager = await managerContext.newPage();
    await write(manager, '/auth/login', {
      identifier: 'proposal_browser',
      password: fixturePassword,
    });
    await manager.goto(admin + '/#platform-settings');
    await manager.getByRole('switch', { name: '允许游客预览控制台' }).click();
    await expect(manager.getByText('已开启', { exact: true })).toBeVisible();

    await manager.goto(admin + '/#agent/guest-showcase');
    await manager.getByRole('switch', { name: '启用配置示例' }).click();
    await manager.getByLabel('示例标题').fill('E2E 商务酒店淡季促活示例');
    await manager.getByRole('button', { name: '保存游客示例配置' }).click();
    await expect(manager.getByText('游客示例配置已保存')).toBeVisible();

    // 3. Guest opens /dashboard directly, browses multiple modules and Agent Welcome + native sample chat
    await guest.goto(web + '/dashboard');
    await expect(guest).toHaveURL(web + '/dashboard/agent');
    await expect(guest.getByRole('region', { name: '智能助手工作区' })).toBeVisible();
    const nav = guest.getByRole('navigation', { name: '控制台导航' });
    await expect(nav.getByRole('link').first()).toHaveText('智能助手');
    await expect(nav.getByRole('link', { name: '概览', exact: true })).toHaveCount(0);
    await expect(guest.getByRole('link', { name: '注册', exact: true })).toBeVisible();

    await guest.goto(web + '/dashboard/visual-factory');
    await expect(guest.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();

    await guest.goto(web + '/dashboard/ota');
    await expect(guest.getByRole('heading', { name: 'OTA 运营', exact: true })).toBeVisible();

    await guest.goto(web + '/dashboard/agent');
    await expect(guest.getByText('今天，为酒店创造些什么？')).toBeVisible();
    const examples = guest.locator('.agent-toolbar-btn', { hasText: '示范对话' });
    await examples.click();
    await guest.getByRole('button', { name: /E2E 商务酒店淡季促活示例/ }).click();
    await expect(guest.getByRole('heading', { name: 'E2E 商务酒店淡季促活示例' })).toBeVisible();
    await examples.click();
    await guest.getByRole('button', { name: /周末亲子度假套餐策划与全渠道营销方案/ }).click();
    await expect(
      guest.getByRole('heading', { name: '周末亲子度假套餐策划与全渠道营销方案' }),
    ).toBeVisible();
    await guest.locator('.agent-toolbar-btn', { hasText: '新建对话' }).click();
    await expect(guest.getByText('今天，为酒店创造些什么？')).toBeVisible();

    // 4. Guest drafts a prompt in Agent composer -> AuthGateModal -> Register -> Auto-return with draft restored
    const draftText = '帮我写一份清明小长假亲子家庭房预热方案';
    await guest.getByLabel('创作需求').fill(draftText);
    await guest.getByRole('button', { name: '开始创作' }).click();
    const dialog = guest.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('link', { name: /注册/ }).click();

    await expect(guest).toHaveURL(/auth=register/);
    expect(new URL(guest.url()).searchParams.get('returnTo')).toBe('/dashboard/agent');
    await guest.getByLabel('用户名', { exact: true }).fill('e2e_guest_converted');
    await guest.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await guest.getByRole('button', { name: '注册并进入控制台', exact: true }).click();

    await expect(guest).toHaveURL(/\/dashboard\/agent/);
    await expect(guest.getByLabel('创作需求')).toHaveValue(draftText);

    // 5. Admin turns OFF Guest Mode -> new anonymous browser redirects back to /login
    await manager.goto(admin + '/#platform-settings');
    await manager.getByRole('switch', { name: '允许游客预览控制台' }).click();
    await expect(manager.getByText('已关闭', { exact: true })).toBeVisible();

    const freshGuestContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const freshGuest = await freshGuestContext.newPage();
      await freshGuest.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const response = await route.fetch({
          url: target + url.pathname + url.search,
          headers: route.request().headers(),
        });
        await route.fulfill({ response });
      });
      await freshGuest.goto(web + '/dashboard');
      await expect(freshGuest).toHaveURL(/auth=login/);
    } finally {
      await freshGuestContext.close();
    }
  } finally {
    await managerContext.close();
    await guestContext.close();
    server.kill();
  }
});
