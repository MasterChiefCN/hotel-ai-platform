import { readApi } from '../support/read-api';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { fixturePassword } from '../support/constants';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';

const web = 'http://127.0.0.1:3000';
const admin = 'http://127.0.0.1:3001';

test('酒店资料与偏好在助手和运营间共享、并发保护、清空及窄屏编辑', async ({ browser }, info) => {
  test.setTimeout(120000);
  // 独立后端与临时库；只把本次浏览器上下文的 API 请求送到它，不重建正在预览的数据库。
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const port = await new Promise<number>((resolve, reject) => {
    const timeout = setTimeout(() => {
      server.kill();
      reject(new Error('隔离测试服务启动超时'));
    }, 60000);
    server.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    server.once('exit', (code) => {
      clearTimeout(timeout);
      if (code) reject(new Error('隔离测试服务启动失败'));
    });
    server.once('message', (message) => {
      clearTimeout(timeout);
      const ready = message as { port?: number };
      if (ready.port) resolve(ready.port);
      else reject(new Error('隔离测试服务启动失败'));
    });
  });
  const api = 'http://127.0.0.1:' + port;
  const contexts: BrowserContext[] = [];
  async function pageFor() {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    contexts.push(context);
    await context.route('**/api/v1/**', async (route) => {
      const original = new URL(route.request().url());
      const headers = { ...route.request().headers() };
      if (original.port === '3001') headers['x-hotel-client'] = 'admin';
      const response = await route.fetch({
        url: api + original.pathname + original.search,
        headers,
      });
      await route.fulfill({ response });
    });
    return context.newPage();
  }
  async function write(page: Page, path: string, data: object, origin = web) {
    const clientHeaders: Record<string, string> =
      origin === admin ? { 'x-hotel-client': 'admin' } : {};
    const token = await (
      await readApi(page.request, api + '/api/v1/auth/csrf', {
        headers: { Origin: origin, ...clientHeaders },
      })
    ).json();
    const response = await page.request.post(api + '/api/v1' + path, {
      headers: { Origin: origin, 'x-csrf-token': token.csrfToken, ...clientHeaders },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  try {
    const manager = await pageFor(),
      user = await pageFor(),
      other = await pageFor();
    await write(manager, '/auth/setup', {
      username: 'hotel_profile_admin',
      password: fixturePassword,
    });
    await write(user, '/auth/register', {
      username: 'hotel_profile_user',
      password: fixturePassword,
    });
    await write(other, '/auth/register', {
      username: 'hotel_profile_other',
      password: fixturePassword,
    });
    await user.goto(web + '/dashboard/agent');
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    const editor = user.getByRole('dialog', { name: '酒店资料与偏好', exact: true });
    await expect(editor).toContainText('智能助手与运营策划共用');
    await editor.getByLabel('酒店名称与位置', { exact: true }).fill('共享庭院酒店，杭州');
    await editor.getByLabel('品牌语气、常用风格或禁用词，每行一项').fill('自然可信，不夸张');
    await editor.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(editor).toBeHidden();
    await user.goto(web + '/dashboard/operations');
    await expect(user.getByRole('button', { name: '常用资料', exact: true })).toHaveCount(0);
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(editor.getByLabel('已有资料与其他信息')).toHaveValue(
      '酒店名称与位置：共享庭院酒店，杭州',
    );
    await expect(editor.getByLabel('品牌语气、常用风格或禁用词，每行一项')).toHaveValue(
      '自然可信，不夸张',
    );
    await editor.getByLabel('已有资料与其他信息').fill('共享庭院酒店，杭州；提供双早');
    await editor.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(editor).toBeHidden();
    await user.goto(web + '/dashboard/agent');
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(editor.getByLabel('已有资料与其他信息')).toHaveValue(
      '共享庭院酒店，杭州；提供双早',
    );
    const mirror = await user.context().newPage();
    await mirror.goto(web + '/dashboard/operations');
    await mirror.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    const mirrorEditor = mirror.getByRole('dialog', { name: '酒店资料与偏好', exact: true });
    await mirrorEditor
      .getByLabel('品牌语气、常用风格或禁用词，每行一项')
      .fill('自然可信，避免极限词');
    await mirrorEditor.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(mirrorEditor).toBeHidden();
    await editor.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(editor.getByRole('alert')).toContainText('资料已更新');
    await user.keyboard.press('Escape');
    await expect(editor).toBeHidden();
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(editor.getByLabel('品牌语气、常用风格或禁用词，每行一项')).toHaveValue(
      '自然可信，避免极限词',
    );
    for (const width of [390, 768, 1440]) {
      await user.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await expect(editor.getByRole('button', { name: '保存资料', exact: true })).toBeVisible();
      await user.screenshot({
        path: info.outputPath('shared-hotel-profile-' + width + '.png'),
        fullPage: true,
      });
    }
    await editor.getByRole('button', { name: '清空长期资料与偏好', exact: true }).click();
    await expect(editor).toBeHidden();
    await mirror.reload();
    await mirror.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(mirrorEditor.getByLabel('已有资料与其他信息')).toHaveValue('');
    await expect(mirrorEditor.getByLabel('品牌语气、常用风格或禁用词，每行一项')).toHaveValue('');
    await other.goto(web + '/dashboard/operations');
    await other.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    const otherEditor = other.getByRole('dialog', { name: '酒店资料与偏好', exact: true });
    await expect(otherEditor.getByLabel('已有资料与其他信息')).toHaveValue('');
    await expect(otherEditor.getByLabel('品牌语气、常用风格或禁用词，每行一项')).toHaveValue('');
    const requests = await new Promise<number>((resolve) => {
      server.once('message', (message) => resolve((message as { requests: number }).requests));
      server.send('counts');
    });
    expect(requests).toBe(0);
  } finally {
    await Promise.allSettled(contexts.map((context) => context.close()));
    const closed = new Promise<void>((resolve) => server.once('exit', () => resolve()));
    if (server.connected) server.send('close');
    else server.kill();
    await closed;
  }
});
