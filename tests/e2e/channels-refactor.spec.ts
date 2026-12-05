import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fixturePassword } from '../support/constants';

test('渠道与模型重构：54项视频二维矩阵、批量配置、一键发布与顶部三槽位总览', async ({
  browser,
}) => {
  test.setTimeout(120000);
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const contexts: BrowserContext[] = [];
  try {
    const port = await new Promise<number>((resolvePort, reject) => {
      const timeout = setTimeout(() => reject(new Error('隔离服务启动超时')), 60000);
      server.once('message', (raw) => {
        clearTimeout(timeout);
        const value = raw as { port?: number };
        if (value.port) resolvePort(value.port);
        else reject(new Error('隔离服务启动失败'));
      });
      server.once('error', reject);
    });
    const api = 'http://127.0.0.1:' + port;

    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    contexts.push(context);
    await context.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const headers = { ...route.request().headers() };
      if (url.port === '3001') headers['x-hotel-client'] = 'admin';
      const response = await route.fetch({ url: api + url.pathname + url.search, headers });
      await route.fulfill({ response });
    });
    const page: Page = await context.newPage();

    async function write(path: string, body: object) {
      const headers: Record<string, string> = {
        Origin: 'http://127.0.0.1:3001',
        'x-hotel-client': 'admin',
      };
      const token = await (await page.request.get(api + '/api/v1/auth/csrf', { headers })).json();
      const response = await page.request.post(api + '/api/v1' + path, {
        headers: { ...headers, 'x-csrf-token': token.csrfToken },
        data: body,
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    }

    await write('/auth/setup', { username: 'channels_admin', password: fixturePassword });
    await write('/auth/login', { identifier: 'channels_admin', password: fixturePassword });

    await page.goto('http://127.0.0.1:3001/#channels');
    await expect(page.getByRole('heading', { name: '渠道与模型', exact: true })).toBeVisible();
    await expect(page.getByLabel('当前线上生效调度')).toBeVisible();

    // 1. 新建渠道
    await page.getByRole('button', { name: '新增渠道', exact: true }).click();
    await page.getByLabel('渠道名称', { exact: true }).fill('火山方舟测试');
    await page.getByLabel('渠道 API 地址', { exact: true }).fill('https://ark.example.com/api/v3');
    await page.getByLabel('API 密钥', { exact: true }).fill('sk-ark-test-key');
    await page.getByRole('switch', { name: '启用渠道', exact: true }).click();
    await page.getByRole('button', { name: '保存渠道', exact: true }).click();
    await expect(page.getByText('渠道配置已保存，可点击拉取模型后选择添加。')).toBeVisible();

    // 2. 手动添加视频模型：三模式全选共 54 条，并一键发布为全平台视频模型
    await page.getByRole('button', { name: '手动添加模型', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: '上游模型配置', exact: true });
    await expect(drawer).toBeVisible();
    await drawer.getByLabel('上游模型标识', { exact: true }).fill('doubao-seedance-2-5-flash');
    await drawer.getByLabel('模型协议与能力', { exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    await page.getByText('火山方舟 · 视频生成', { exact: true }).last().click();

    await expect(drawer.getByText('已选 0 / 54')).toBeVisible();
    await drawer.getByRole('tab', { name: /文生视频/ }).click();
    await drawer.getByRole('button', { name: '全选本模式（18）', exact: true }).click();
    await drawer.getByRole('tab', { name: /首帧图生/ }).click();
    await drawer.getByRole('button', { name: '全选本模式（18）', exact: true }).click();
    await drawer.getByRole('tab', { name: /多图参考/ }).click();
    await drawer.getByRole('button', { name: '全选本模式（18）', exact: true }).click();

    await expect(drawer.getByText('已选 54 / 54')).toBeVisible();
    await drawer.getByRole('button', { name: '补齐缺失档位', exact: true }).click();
    await expect(drawer.getByText('三张视频卡核心档位已就绪')).toBeVisible();

    await drawer.getByRole('switch', { name: '启用上游模型', exact: true }).click();
    await drawer.getByRole('switch', { name: '同时发布为平台模型', exact: true }).click();
    await drawer.getByLabel('发布平台模型名称', { exact: true }).fill('豆包视频全规格');
    await drawer.getByLabel('发布平台调用标识', { exact: true }).fill('hotel-video-54');
    await drawer.getByRole('switch', { name: '发布后设为全平台默认', exact: true }).click();
    await drawer.getByRole('button', { name: '保存并一键发布', exact: true }).click();

    await expect(drawer).toBeHidden();
    await expect(page.getByText(/已保存并发布平台模型「豆包视频全规格」/)).toBeVisible();

    // 顶部三槽位总览与平台模型列表均实时联动
    const strip = page.getByLabel('当前线上生效调度');
    await expect(strip).toContainText('豆包视频全规格');
    await expect(strip).toContainText('doubao-seedance-2-5-flash');

    // 3. 测试批量配置未启用/待配置模型 + 图片可视化比例 + 文本积分试算
    const channelsList = await (
      await page.request.get(api + '/api/v1/admin/channels', {
        headers: { Origin: 'http://127.0.0.1:3001', 'x-hotel-client': 'admin' },
      })
    ).json();
    const channel = channelsList[0] as { id: string; configurationVersion: number };
    await write(`/admin/channels/${channel.id}/models`, {
      configurationVersion: channel.configurationVersion,
      model: {
        upstreamId: 'batch-text-1',
        protocol: 'unconfigured',
        capabilities: [],
        imageInput: 'none',
        enabled: false,
      },
    });
    await write(`/admin/channels/${channel.id}/models`, {
      configurationVersion: channel.configurationVersion + 1,
      model: {
        upstreamId: 'batch-text-2',
        protocol: 'unconfigured',
        capabilities: [],
        imageInput: 'none',
        enabled: false,
      },
    });
    await write(`/admin/channels/${channel.id}/models`, {
      configurationVersion: channel.configurationVersion + 2,
      model: {
        upstreamId: 'gpt-image-visual',
        protocol: 'images_generations',
        capabilities: ['image-generation'],
        imageInput: 'auto',
        maxReferenceImages: 9,
        enabled: true,
      },
    });

    await page.reload();
    await page.getByRole('button', { name: /^待配置/ }).click();
    await page.getByRole('checkbox', { name: /Select all/i }).check();
    await page.getByRole('button', { name: '批量设为文本（看图≤9）并启用', exact: true }).click();
    await expect(page.getByText(/已批量更新 2 个模型/)).toBeVisible();

    // 打开图片模型抽屉校验 10 个比例框与一键发布
    await page.getByRole('button', { name: /^全部/ }).click();
    await page.getByRole('button', { name: '配置 gpt-image-visual', exact: true }).click();
    await expect(drawer.getByRole('checkbox')).toHaveCount(10);
    await drawer.getByRole('button', { name: '仅横屏', exact: true }).click();
    await expect(drawer).toContainText('已选 5 / 10 种 1K 比例');
    await drawer.getByRole('button', { name: '保存模型配置', exact: true }).click();
    await expect(drawer).toBeHidden();

    // 检查平台模型页签与路由设置抽屉，以及 390px/1440px 响应式宽度不溢出
    await page.getByRole('tab', { name: '平台模型与价格', exact: true }).click();
    await expect(page.getByText('全平台默认', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: '全平台模型', exact: true }).click();
    await expect(page.getByText('三张图生视频卡均已覆盖')).toBeVisible();

    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
    }
  } finally {
    await Promise.allSettled(contexts.map((context) => context.close()));
    if (server.connected) server.send('close');
    await new Promise<void>((resolveExit) => {
      const timer = setTimeout(() => {
        server.kill();
        resolveExit();
      }, 10000);
      server.once('exit', () => {
        clearTimeout(timer);
        resolveExit();
      });
    });
  }
});
