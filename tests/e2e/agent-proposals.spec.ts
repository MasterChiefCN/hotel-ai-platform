import { test, expect } from '@playwright/test';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fixturePassword } from '../support/constants';

test('对话内创作建议：编辑、刷新、批准响应丢失恢复、聊天批准和跳过', async ({ browser }, info) => {
  test.setTimeout(120000);
  const server = fork(resolve(__dirname, '../support/agent-proposals-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  server.stderr?.on('data', (chunk: Buffer) => process.stderr.write(chunk));
  const port = await new Promise<number>((done, reject) => {
    const timer = setTimeout(() => reject(new Error('建议测试服务启动超时')), 60000);
    server.once('error', reject);
    server.once('message', (message: { port?: number }) => {
      clearTimeout(timer);
      if (message.port) done(message.port);
      else reject(new Error('建议测试服务启动失败'));
    });
  });
  async function rpc(type: string) {
    const token = randomUUID();
    return new Promise<{ imageCalls: number; plannerCalls: number }>((done, reject) => {
      const timer = setTimeout(() => {
        server.off('message', receive);
        reject(new Error('建议测试消息超时'));
      }, 10000);
      function receive(value: { token?: string; imageCalls: number; plannerCalls: number }) {
        if (value.token === token) {
          clearTimeout(timer);
          server.off('message', receive);
          done({ imageCalls: value.imageCalls, plannerCalls: value.plannerCalls });
        }
      }
      server.on('message', receive);
      server.send({ type, token });
    });
  }
  const api = 'http://127.0.0.1:' + port;
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/events')) {
      // Bridge authoritative snapshots for the isolated backend; native EventSource reconnects.
      // Production SSE itself is covered by the existing full Agent browser flow.
      const response = await route.fetch({
        url: api + url.pathname.replace(/\/events$/, ''),
        headers: route.request().headers(),
      });
      const task = await response.json();
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body:
          'retry: 300\nid: ' +
          task.revision +
          '\nevent: state\ndata: ' +
          JSON.stringify(task) +
          '\n\n',
      });
    } else {
      const response = await route.fetch({
        url: api + url.pathname + url.search,
        headers: route.request().headers(),
      });
      await route.fulfill({ response });
    }
  });
  const page = await context.newPage();
  try {
    await page.goto('http://127.0.0.1:3000/login');
    await page.getByLabel('邮箱或用户名').fill('proposal_browser');
    await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const agentLink = page
      .getByRole('navigation', { name: '控制台导航' })
      .getByRole('link', { name: '智能助手', exact: true });
    await expect(agentLink).toBeVisible();
    await agentLink.click();
    async function suggest() {
      await rpc('suggest');
      await page.getByLabel('创作需求', { exact: true }).fill('帮我改善周末宣传效果');
      await page.getByRole('button', { name: '开始创作', exact: true }).click();
      await expect(page.getByRole('button', { name: '批准生成', exact: true })).toBeEnabled();
    }
    await suggest();
    const card = page.getByRole('region', { name: '创作建议：制作周末庭院宣传图', exact: true });
    const feedback = page.getByRole('region', { name: '任务反馈', exact: true });
    await expect(card).toContainText('5.00');
    await expect(feedback).toHaveCount(0);
    expect((await rpc('counts')).imageCalls).toBe(0);
    await card.getByRole('button', { name: '调整方向', exact: true }).click();
    await page.getByLabel('调整画面方向', { exact: true }).fill('自然温暖，保留庭院实景，减少装饰');
    await card.getByRole('button', { name: '更新方案', exact: true }).click();
    await expect(page.getByLabel('调整画面方向', { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(card.getByRole('button', { name: '批准生成', exact: true })).toBeEnabled();
    await card.getByText('查看画面描述', { exact: true }).click();
    await expect(card).toContainText('自然温暖，保留庭院实景，减少装饰');
    for (const width of [1440, 768, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await card.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath('agent-proposal-' + width + '.png') });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const counts = await rpc('counts');
    await page.route(
      '**/api/v1/agent/tasks/*/proposals/*/approve',
      async (route) => {
        await route.fetch({
          url: api + new URL(route.request().url()).pathname,
          headers: route.request().headers(),
        });
        await route.abort('failed');
      },
      { times: 1 },
    );
    await card.getByRole('button', { name: '批准生成', exact: true }).click();
    await expect(card.locator('.agent-proposal-status')).toHaveText('已完成');
    await expect(page.locator('.agent-artifact-card')).toHaveCount(1);
    await expect(feedback).toBeVisible();
    await expect(
      page.locator('.agent-action-proposal button', { hasText: '批准生成' }),
    ).toHaveCount(0);
    expect(await rpc('counts')).toEqual({ ...counts, imageCalls: 1 });
    await page.screenshot({ path: info.outputPath('agent-proposal-completed.png') });

    await page.getByRole('button', { name: '新建对话', exact: true }).click();
    await suggest();
    await page.getByLabel('创作需求', { exact: true }).fill('可以');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.locator('.agent-artifact-card')).toHaveCount(1);
    expect((await rpc('counts')).imageCalls).toBe(2);

    await page.getByRole('button', { name: '新建对话', exact: true }).click();
    await suggest();
    await page.getByRole('button', { name: '暂不需要', exact: true }).click();
    await expect(page.getByText('已略过这次图片建议', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('已略过这次图片建议', { exact: true })).toBeVisible();
    expect((await rpc('counts')).imageCalls).toBe(2);
  } finally {
    await context.close();
    server.send({ type: 'close' });
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        server.kill();
        done();
      }, 5000);
      server.once('exit', () => {
        clearTimeout(timer);
        done();
      });
    });
  }
});

test('套餐到期且有签到余额时，智能助手提示保留积分并打开套餐列表', async ({ browser }) => {
  test.setTimeout(90000);
  const server = fork(
    resolve(__dirname, '../support/agent-proposals-server.ts'),
    ['--expired-check-in'],
    {
      execArgv: ['--import', 'tsx'],
      silent: true,
      windowsHide: true,
    },
  );
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
  try {
    const port = await new Promise<number>((done, reject) => {
      const timer = setTimeout(() => reject(new Error('签到续订测试服务启动超时')), 45000);
      server.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      server.once('message', (result: { port?: number }) => {
        clearTimeout(timer);
        if (result.port) done(result.port);
        else reject(new Error('签到续订测试服务启动失败'));
      });
    });
    await context.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({
        url: 'http://127.0.0.1:' + port + url.pathname + url.search,
      });
      await route.fulfill({ response });
    });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:3000/login');
    await page.getByLabel('邮箱或用户名').fill('proposal_browser');
    await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const draft = page.getByLabel('创作需求', { exact: true });
    await draft.fill('帮我写一段客房文案');
    const start = page.getByRole('button', { name: '开始创作', exact: true });
    await start.click();
    const notice = page.getByRole('dialog', { name: '开通订阅后继续' });
    await expect(notice).toContainText('签到积分仍为你保留');
    await expect(notice).toContainText('续订后可使用仍在有效期内的余额');
    await notice.getByRole('button', { name: '关闭窗口' }).click();
    await expect(draft).toHaveValue('帮我写一段客房文案');
    await start.click();
    await notice.getByRole('link', { name: '去开通套餐' }).click();
    await expect(page).toHaveURL(/\/dashboard\/billing\?plans=1$/);
    await expect(
      page.getByRole('dialog').getByRole('article', { name: '建议交互测试' }),
    ).toBeVisible();
    await expect(page.getByTestId('available-credits')).toHaveText('10.00');
  } finally {
    await context.close();
    if (server.connected) server.send({ type: 'close' });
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
