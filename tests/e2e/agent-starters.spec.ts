import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { AgentStarterSettings } from '../../packages/contracts/src/agent-starters';
import { readyMemory } from '../support/agent-memory';
import { fixturePassword } from '../support/constants';

test('后台可调整顺序和配图，用户端逐张循环，点击只预填', async ({ browser }) => {
  test.setTimeout(120000);
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const admin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const user = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const port = await new Promise<number>((done, reject) => {
      const timeout = setTimeout(() => reject(new Error('快捷卡片测试服务启动超时')), 60000);
      server.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      server.once('message', (message: { port?: number }) => {
        clearTimeout(timeout);
        if (message.port) done(message.port);
        else reject(new Error('快捷卡片测试服务启动失败'));
      });
    });
    const api = 'http://127.0.0.1:' + port + '/api/v1';
    const webOrigin = 'http://127.0.0.1:3000';
    const adminOrigin = 'http://127.0.0.1:3001';
    for (const context of [admin, user]) {
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const headers = route.request().headers();
        if (url.origin === adminOrigin) headers['x-hotel-client'] = 'admin';
        const response = await route.fetch({
          url: 'http://127.0.0.1:' + port + url.pathname + url.search,
          headers,
          maxRetries: route.request().method() === 'GET' ? 2 : 0,
        });
        await route.fulfill({ response });
      });
    }
    async function write(page: Page, method: 'POST' | 'PATCH', path: string, data: object) {
      const token = (await (await page.request.get(api + '/auth/csrf')).json()).csrfToken;
      const response = await page.request.fetch(api + path, {
        method,
        headers: { Origin: webOrigin, 'x-csrf-token': token },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
    }
    const manager = await admin.newPage();
    const assistant = await user.newPage();
    await write(manager, 'POST', '/auth/setup', {
      username: 'starter_manager',
      password: fixturePassword,
    });
    await write(assistant, 'POST', '/auth/register', {
      username: 'starter_guest',
      password: fixturePassword,
    });
    const memory = await (await assistant.request.get(api + '/agent/memory')).json();
    await write(assistant, 'PATCH', '/agent/memory', readyMemory(memory));

    const starterPath = '/admin/agent/starters';
    const settings: AgentStarterSettings = await (
      await manager.request.get(api + starterPath)
    ).json();
    await manager.goto(adminOrigin + '/#agent/starters');
    await expect(manager.getByRole('tab', { name: '快捷卡片' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(manager.getByRole('button', { name: /编辑 / })).toHaveCount(10);
    await expect(manager.getByRole('button', { name: '编辑 海报制作' })).toBeVisible();
    await expect(manager.getByRole('button', { name: '编辑 视频生成' })).toBeVisible();

    await assistant.goto(webOrigin + '/dashboard/agent');
    const region = assistant.getByRole('region', { name: '快捷卡片' });
    const cards = region.locator('.agent-starter');
    const shown = cards.locator('strong');
    const composer = assistant.getByLabel('创作需求', { exact: true });
    await expect(region.getByText('换一批')).toHaveCount(0);
    await expect(shown).toHaveText(['活动策划', '内容改写', '图片创作']);
    await expect(cards.first().locator('img')).toHaveAttribute('src', '/agent-starters/plan.webp');
    await expect(shown).toHaveText(['内容改写', '图片创作', '短视频脚本'], { timeout: 8000 });
    await region.getByRole('button', { name: '暂停滚动' }).click();
    await region.getByRole('button', { name: '下一张' }).click();
    await expect(shown).toHaveText(['图片创作', '短视频脚本', '视频生成']);
    await cards.nth(1).click();
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(settings.cards[3]!.prompt);
    await composer.fill('我想补充活动日期');
    await region.getByRole('button', { name: '上一张' }).click();
    await expect(shown).toHaveText(['内容改写', '图片创作', '短视频脚本']);
    await expect(composer).toHaveValue('我想补充活动日期');
    await expect(assistant).toHaveURL(webOrigin + '/dashboard/agent');

    await manager.getByRole('button', { name: '上移 内容改写' }).click();
    await expect(manager.getByRole('button', { name: '上移 内容改写' })).toBeDisabled();
    await assistant.emulateMedia({ reducedMotion: 'reduce' });
    await assistant.reload();
    await expect(shown).toHaveText(['内容改写', '活动策划', '图片创作']);
    await region.getByRole('button', { name: '上一张' }).click();
    await expect(shown).toHaveText(['海报制作', '内容改写', '活动策划']);
    await cards.first().press('ArrowRight');
    await expect(shown).toHaveText(['内容改写', '活动策划', '图片创作']);
    await write(manager, 'PATCH', starterPath, {
      revision: settings.revision + 1,
      cards: settings.cards
        .filter(({ id }) => id === 'plan' || id === 'poster')
        .map((card) =>
          card.id === 'poster' ? { ...card, id: 'poster-from-admin', title: '开业物料' } : card,
        ),
    });
    await manager.reload();
    await manager.getByRole('button', { name: '新增卡片' }).click();
    const create = manager.getByRole('dialog', { name: '新增快捷卡片' });
    const title = '下午茶推广';
    await create.getByLabel('卡片标题').fill(title);
    await create.getByLabel('卡片说明').fill('推广酒店下午茶套餐');
    await create.getByLabel('点击后预填').fill('帮我写一条酒店下午茶宣传文案。');
    await expect(create.getByRole('radio', { name: '自动', exact: true })).toBeChecked();
    await create.getByText('火苗', { exact: true }).click();
    await expect(create.getByRole('radio', { name: '火苗', exact: true })).toBeChecked();
    await create.getByRole('button', { name: '保存卡片' }).click();
    await expect(create).toBeHidden();
    await manager.getByRole('button', { name: '编辑 ' + title }).click();
    const edit = manager.getByRole('dialog', { name: '编辑快捷卡片' });
    await expect(edit.getByRole('radio', { name: '火苗', exact: true })).toBeChecked();
    const updated = '帮我写一条酒店下午茶双人套餐的宣传文案。';
    await edit.getByLabel('点击后预填').fill(updated);
    await edit.getByRole('button', { name: '保存卡片' }).click();
    await expect(edit).toBeHidden();

    await assistant.setViewportSize({ width: 390, height: 844 });
    await assistant.reload();
    await expect(shown).toHaveText(['活动策划']);
    const next = region.getByRole('button', { name: '下一张' });
    await next.click();
    await expect(shown).toHaveText(['开业物料']);
    const poster = cards.filter({ hasText: '开业物料' });
    await expect(poster.locator('.agent-starter-icon')).toHaveAttribute('data-icon', 'poster');
    await poster.click();
    await expect(composer).toHaveValue('帮我为酒店的活动制作一张宣传海报。');
    await next.click();
    const customCard = cards.filter({ hasText: title });
    const customIcon = customCard.locator('.agent-starter-icon');
    await expect(customIcon).toHaveAttribute('data-icon', 'flame');
    const customTone = (await customIcon.getAttribute('data-tone'))!;
    expect(customTone).toMatch(/^[a-z-]+$/);
    await customCard.click();
    await expect(composer).toHaveValue(updated);
    expect(
      await assistant.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);

    await manager.setViewportSize({ width: 390, height: 844 });
    await manager.getByRole('button', { name: '编辑 ' + title }).click();
    await edit.getByText('自动', { exact: true }).click();
    await expect(edit.getByRole('radio', { name: '自动', exact: true })).toBeChecked();
    expect(await manager.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await edit.getByRole('button', { name: '保存卡片' }).click();
    await expect(edit).toBeHidden();
    await assistant.reload();
    await region.getByRole('button', { name: '上一张' }).click();
    await expect(customIcon).toHaveAttribute('data-icon', 'speaker');
    await expect(customIcon).toHaveAttribute('data-tone', customTone);

    await manager.getByRole('button', { name: '编辑 ' + title }).click();
    await edit
      .locator('input[type=file]')
      .setInputFiles(resolve('apps/web/public/agent-starters/visual.webp'));
    await expect(edit.getByText('自定义', { exact: true })).toBeVisible();
    await edit.getByRole('button', { name: '保存卡片' }).click();
    await expect(edit).toBeHidden();
    await assistant.reload();
    await region.getByRole('button', { name: '上一张' }).click();
    await expect(customCard.locator('img')).toHaveAttribute('src', /^data:image\/webp;base64,/);
    await manager.getByRole('button', { name: '删除 ' + title }).click();
    await expect(manager.getByRole('button', { name: '编辑 ' + title })).toHaveCount(0);
    await assistant.reload();
    await assistant.setViewportSize({ width: 1440, height: 900 });
    await expect(cards).toHaveCount(2);
    await expect(next).toHaveCount(0);
    await expect(cards.filter({ hasText: title })).toHaveCount(0);
  } finally {
    await Promise.all([admin.close(), user.close()]);
    if (server.connected) {
      await new Promise<void>((done) => {
        const timeout = setTimeout(() => {
          server.kill();
          done();
        }, 10000);
        server.once('exit', () => {
          clearTimeout(timeout);
          done();
        });
        server.send('close');
      });
    }
  }
});
