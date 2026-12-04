import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { AgentStarterSettings } from '../../packages/contracts/src/agent-starters';
import { readyMemory } from '../support/agent-memory';
import { fixturePassword } from '../support/constants';

test('后台可维护快捷卡片，用户端随机三张，换一批后点击只预填', async ({ browser }) => {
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

    await assistant.addInitScript(() => {
      Math.random = () => 0.999999;
    });
    await assistant.goto(webOrigin + '/dashboard/agent');
    const region = assistant.getByRole('region', { name: '快捷卡片' });
    const cards = region.locator('.agent-starter');
    const shown = cards.locator('strong');
    const switchBatch = region.getByRole('button', { name: '换一批' });
    await expect(cards).toHaveCount(3);
    // Measure both elements in the same frame while the section animates into view.
    const bounds = await region.evaluate((section) => {
      const lastCard = section.querySelector('.agent-starter:last-child')!.getBoundingClientRect();
      const switchButton = section.querySelector('footer button')!.getBoundingClientRect();
      return {
        cardBottom: lastCard.bottom,
        cardRight: lastCard.right,
        switchTop: switchButton.top,
        switchRight: switchButton.right,
      };
    });
    expect(bounds.switchTop).toBeGreaterThanOrEqual(bounds.cardBottom);
    expect(bounds.switchRight).toBeCloseTo(bounds.cardRight, 0);
    const first = await shown.allTextContents();
    expect(new Set(first).size).toBe(3);
    expect(first).not.toContain('视频生成');
    await switchBatch.click();
    const second = await shown.allTextContents();
    expect(second).toHaveLength(3);
    expect(second.filter((title) => first.includes(title))).toEqual([]);
    expect(second[1]).toBe('视频生成');
    const composer = assistant.getByLabel('创作需求', { exact: true });
    await cards.nth(1).click();
    expect(await assistant.locator('.agent-composer-shell').getAttribute('class')).not.toContain(
      'is-highlighted',
    );
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(
      settings.cards.find(({ title }) => title === '视频生成')!.prompt,
    );
    const icons = region.locator('.agent-starter-icon');
    const colors = await icons.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-tone')),
    );
    await composer.fill('我想补充活动日期');
    expect(await shown.allTextContents()).toEqual(second);
    expect(
      await icons.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-tone'))),
    ).toEqual(colors);
    const tonesByTitle = new Map(second.map((title, index) => [title, colors[index]]));
    for (let turn = 0; turn < 3; turn++) {
      await switchBatch.click();
      const titles = await shown.allTextContents();
      const tones = await icons.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-tone')),
      );
      for (const [index, title] of titles.entries()) {
        if (tonesByTitle.has(title)) expect(tones[index]).toBe(tonesByTitle.get(title));
        tonesByTitle.set(title, tones[index]);
      }
    }
    await expect(composer).toHaveValue('我想补充活动日期');
    await expect(assistant).toHaveURL(webOrigin + '/dashboard/agent');

    await write(manager, 'PATCH', starterPath, {
      revision: settings.revision,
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
    await expect(cards).toHaveCount(3);
    await expect(switchBatch).toHaveCount(0);
    const poster = cards.filter({ hasText: '开业物料' });
    await expect(poster.locator('.agent-starter-icon')).toHaveAttribute('data-icon', 'poster');
    await poster.click();
    await expect(composer).toHaveValue('帮我为酒店的活动制作一张宣传海报。');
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
    await expect(customIcon).toHaveAttribute('data-icon', 'speaker');
    await expect(customIcon).toHaveAttribute('data-tone', customTone);

    await manager.getByRole('button', { name: '删除 ' + title }).click();
    await expect(manager.getByRole('button', { name: '编辑 ' + title })).toHaveCount(0);
    await assistant.reload();
    await expect(cards).toHaveCount(2);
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
