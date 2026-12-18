import { test, expect } from '@playwright/test';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fixturePassword } from '../support/constants';

test('新账号可跳过空白资料，刷新后可使用快捷卡片、发送消息和补填资料', async ({ page }) => {
  test.setTimeout(90000);
  const origin = process.env.AGENT_TEST_WEB_ORIGIN ?? 'http://127.0.0.1:3000';
  const server = fork(
    resolve(__dirname, '../support/agent-proposals-server.ts'),
    ['--without-profile'],
    { execArgv: ['--import', 'tsx'], silent: true, windowsHide: true },
  );
  try {
    const port = await new Promise<number>((done, reject) => {
      const timer = setTimeout(() => reject(new Error('隔离助手服务启动超时')), 30000);
      server.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      server.once('message', ({ port }: { port?: number }) => {
        clearTimeout(timer);
        if (port) done(port);
        else reject(new Error('隔离助手服务启动失败'));
      });
    });
    const api = 'http://127.0.0.1:' + port;
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const events = url.pathname.endsWith('/events');
      const response = await route.fetch({
        url: api + (events ? url.pathname.replace(/\/events$/, '') : url.pathname + url.search),
        headers: route.request().headers(),
        maxRetries: route.request().method() === 'GET' ? 2 : 0,
      });
      if (events) {
        const task = await response.json();
        await route.fulfill({
          contentType: 'text/event-stream',
          body: 'retry: 300\nevent: state\ndata: ' + JSON.stringify(task) + '\n\n',
        });
      } else {
        await route.fulfill({ response });
      }
    });

    await page.goto(origin + '/login');
    await page.getByLabel('用户名或邮箱').fill('onboarding_browser');
    await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page).toHaveURL(origin + '/dashboard/agent');

    const dialog = page.getByRole('dialog', { name: '酒店资料与偏好', exact: true });
    const startChat = dialog.getByRole('button', { name: '先开始聊天', exact: true });
    const next = dialog.getByRole('button', { name: '下一步', exact: true });
    const composer = page.getByLabel('创作需求', { exact: true });
    await expect(dialog.getByLabel(/^酒店名称/)).toHaveValue('');
    await expect(dialog.getByRole('button', { name: /^关闭(资料设置|窗口)$/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 860 });
      await expect(startChat).toBeInViewport();
      await expect(next).toBeInViewport();
      expect((await startChat.boundingBox())!.x).toBeLessThan((await next.boundingBox())!.x);
    }
    await startChat.click();
    await expect(dialog).toBeHidden();
    await expect(composer).toBeFocused();
    const memoryResponse = await page.evaluate(async () =>
      (await fetch('/api/v1/agent/memory')).json(),
    );
    expect(memoryResponse).toMatchObject({
      onboardingSkipped: true,
      readiness: 'NEEDS_SETUP',
      hotelProfile: null,
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await expect(page.getByText('可随时补充酒店资料与创作偏好')).toBeVisible();
    await expect(dialog).toBeHidden();
    const shortcuts = page.getByRole('region', { name: '快捷卡片' });
    await shortcuts.hover();
    const firstCard = shortcuts.getByRole('button').first();
    await firstCard.click();
    await expect(composer).toHaveValue((await firstCard.getAttribute('title'))!);
    await composer.fill('请写一句入住欢迎语。');
    await page.getByRole('button', { name: '开始创作', exact: true }).click();
    await expect(page.getByText('欢迎入住，祝您旅途愉快。', { exact: true })).toBeVisible({
      timeout: 20000,
    });
    await page.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(dialog.getByLabel(/^酒店名称/)).toHaveValue('');
    await dialog.getByRole('button', { name: '关闭资料设置', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/dashboard\/agent(?:\?|$)/u);
  } finally {
    await page.close();
    if (server.connected) {
      await new Promise<void>((done) => {
        const timer = setTimeout(() => {
          server.kill();
          done();
        }, 5000);
        server.once('exit', () => {
          clearTimeout(timer);
          done();
        });
        server.send({ type: 'close' });
      });
    }
  }
});
