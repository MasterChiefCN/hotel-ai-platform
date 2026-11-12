import { test, expect } from '@playwright/test';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fixturePassword } from '../support/constants';
import { readApi } from '../support/read-api';
import type { AgentMemoryView } from '../../packages/contracts/src/agent';

test('酒店资料强制引导、草稿续填、分区编辑、保存断连恢复与并发冲突', async ({ browser }, info) => {
  test.setTimeout(120000);
  // Reuse the existing generic isolated application fixture, without changing shared test accounts.
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const port = await new Promise<number>((done, reject) => {
    const timer = setTimeout(() => {
      server.kill();
      reject(new Error('隔离资料服务启动超时'));
    }, 60000);
    server.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    server.once('message', (m) => {
      clearTimeout(timer);
      const state = m as { port?: number };
      if (state.port) done(state.port);
      else reject(new Error('隔离资料服务启动失败'));
    });
  });
  const origin = 'http://127.0.0.1:3000',
    api = 'http://127.0.0.1:' + port;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  let dropNextMemorySaveResponse = false;
  let lostSaveResponses = 0;
  let recoveryReads = 0;
  await context.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const dropResponse =
      dropNextMemorySaveResponse &&
      url.pathname === '/api/v1/agent/memory' &&
      route.request().method() === 'PATCH';
    if (dropResponse) dropNextMemorySaveResponse = false;
    if (
      url.pathname === '/api/v1/agent/memory' &&
      route.request().method() === 'GET' &&
      lostSaveResponses > 0
    ) {
      recoveryReads++;
    }
    const response = await route.fetch({
      url: api + url.pathname + url.search,
      headers: route.request().headers(),
    });
    if (dropResponse) {
      expect(response.ok()).toBe(true);
      lostSaveResponses++;
      await route.abort('failed');
    } else {
      await route.fulfill({ response });
    }
  });
  const page = await context.newPage();
  async function write(path: string, data: object, method = 'PATCH') {
    const token = (await (await readApi(page.request, api + '/api/v1/auth/csrf')).json()).csrfToken;
    return page.request.fetch(api + '/api/v1' + path, {
      method,
      headers: { Origin: origin, 'x-csrf-token': token },
      data,
    });
  }
  async function memory() {
    return (await (
      await readApi(page.request, api + '/api/v1/agent/memory')
    ).json()) as AgentMemoryView;
  }
  try {
    expect(
      (
        await write(
          '/auth/setup',
          { username: 'memory_browser_user', password: fixturePassword },
          'POST',
        )
      ).ok(),
    ).toBe(true);
    await page.goto(origin + '/dashboard/agent');
    const modal = page.getByRole('dialog', { name: '酒店资料与偏好', exact: true });
    await expect(modal.getByRole('heading', { name: '先让助手认识你的酒店' })).toBeVisible();
    await modal.getByRole('button', { name: '下一步', exact: true }).click();
    await expect(modal.getByText('请填写或选择酒店名称', { exact: true })).toBeVisible();
    await modal.getByLabel(/^酒店名称/).fill('澄屿花园酒店');
    await modal.getByRole('button', { name: '保存草稿并退出', exact: true }).click();
    await expect(page).toHaveURL(origin + '/dashboard');
    expect((await memory()).readiness).toBe('DRAFT');
    await page.goto(origin + '/dashboard/agent');
    await expect(modal.getByLabel(/^酒店名称/)).toHaveValue('澄屿花园酒店');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: info.outputPath('agent-onboarding-desktop.png') });
    await modal.getByLabel('城市', { exact: true }).fill('杭州市');
    await modal.getByLabel('区/县', { exact: true }).fill('西湖区');
    await modal.getByLabel(/^酒店类型/).selectOption('精品酒店');
    await modal.getByRole('button', { name: '下一步', exact: true }).click();
    await modal.getByLabel(/^已确认卖点/).fill('庭院休闲空间\n提供家庭房');
    await modal.getByRole('button', { name: '亲子家庭', exact: true }).click();
    await modal.getByRole('button', { name: '下一步', exact: true }).click();
    await modal.getByRole('button', { name: '自然可信', exact: true }).click();
    await modal.getByRole('button', { name: '保存并启用 Agent', exact: true }).click();
    await expect(modal.getByText('请填写或选择文案语气', { exact: true })).toBeVisible();
    expect((await memory()).readiness).toBe('DRAFT');
    await modal.getByRole('button', { name: '自然可信', exact: true }).click();
    await modal.getByRole('button', { name: '保存并启用 Agent', exact: true }).click();
    await expect(modal).toBeHidden();
    expect((await memory()).readiness).toBe('READY');
    await page.reload();
    await expect(page.getByText('酒店资料与创作偏好已启用', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(modal.getByLabel(/^酒店名称/)).toHaveValue('澄屿花园酒店');
    await page.screenshot({ path: info.outputPath('agent-profile-desktop.png') });
    await modal.getByLabel(/^酒店名称/).fill('澄屿庭院酒店');
    await expect(modal.locator('.memory-summary h3')).toHaveText('澄屿庭院酒店');
    await modal.getByRole('tab', { name: '创作偏好', exact: true }).click();
    await modal.getByRole('button', { name: '温暖亲切', exact: true }).click();
    await modal.getByLabel(/^禁用词与其他偏好/).fill('避免夸张口号');
    // The server commits, but the save response is lost. The UI must read back the real result.
    // Keep one stable route: removing a one-shot page route can race an in-flight fallback.
    dropNextMemorySaveResponse = true;
    // A background read must not consume the next save's simulated response loss.
    expect(await page.evaluate(async () => (await fetch('/api/v1/agent/memory')).ok)).toBe(true);
    expect(lostSaveResponses).toBe(0);
    await modal.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(modal).toBeHidden();
    expect(lostSaveResponses).toBe(1);
    expect(recoveryReads).toBeGreaterThan(0);
    expect((await memory()).hotelProfile?.name).toBe('澄屿庭院酒店');
    await page.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await modal.getByLabel(/^酒店名称/).fill('本地未保存酒店');
    const current = await memory();
    const response = await write('/agent/memory', {
      ...current,
      hotelProfile: { ...current.hotelProfile, name: '另一处更新的酒店' },
      saveMode: 'complete',
    });
    expect(response.ok()).toBe(true);
    await modal.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(
      modal.getByText('另一处已更新资料。当前输入保留，请核对后再操作。', { exact: true }),
    ).toBeVisible();
    await expect(modal.getByLabel(/^酒店名称/)).toHaveValue('本地未保存酒店');
    await modal.getByRole('button', { name: '放弃本次修改并载入最新资料', exact: true }).click();
    await expect(modal.getByLabel(/^酒店名称/)).toHaveValue('另一处更新的酒店');
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 720 });
      expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await expect(modal.getByRole('button', { name: '保存资料', exact: true })).toBeInViewport();
      await page.screenshot({ path: info.outputPath('agent-profile-' + width + '.png') });
    }
    await modal.getByRole('tab', { name: '品牌素材', exact: true }).click();
    await expect(modal.getByLabel('上传酒店 Logo', { exact: true })).toBeAttached();
    await modal.getByRole('button', { name: '清空长期资料与偏好', exact: true }).click();
    await modal.getByRole('button', { name: '清空资料并暂停 Agent', exact: true }).click();
    await expect(modal.getByRole('heading', { name: '先让助手认识你的酒店' })).toBeVisible();
    expect((await memory()).readiness).toBe('NEEDS_SETUP');
    await modal.getByRole('button', { name: '退出智能助手', exact: true }).click();
    await expect(page).toHaveURL(origin + '/dashboard');
  } finally {
    try {
      await context.close();
    } finally {
      await new Promise<void>((done) => {
        const timer = setTimeout(() => {
          server.kill();
          done();
        }, 10000);
        server.once('exit', () => {
          clearTimeout(timer);
          done();
        });
        server.send('close');
      });
    }
  }
});
