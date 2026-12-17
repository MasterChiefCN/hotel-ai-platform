import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import type { AgentStarterSettings } from '../../packages/contracts/src/agent-starters';
import { readyMemory } from '../support/agent-memory';
import { fixturePassword } from '../support/constants';

test('后台可调整顺序和配图，用户端连续滚动，点击只预填', async ({ browser }) => {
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
    const cards = region.locator('.agent-starter:not([aria-hidden])');
    const viewport = region.locator('.agent-starter-viewport');
    const shown = () =>
      viewport.evaluate((row) => {
        const { left, right } = row.getBoundingClientRect();
        return Array.from(row.querySelectorAll('strong')).flatMap((title) => {
          const bounds = title.closest('button')!.getBoundingClientRect();
          const center = (bounds.left + bounds.right) / 2;
          return center >= left && center < right ? [title.textContent] : [];
        });
      });
    const offset = () => viewport.evaluate((row) => row.scrollLeft);
    const alignment = (index: number) =>
      cards.nth(index).evaluate((card) => {
        const left = card.parentElement!.getBoundingClientRect().left;
        return Math.abs(card.getBoundingClientRect().left - left);
      });
    const composer = assistant.getByLabel('创作需求', { exact: true });
    const controls = region.locator('.agent-starters-controls');
    const pause = controls.getByRole('button', { name: '暂停卡片滚动' });
    await expect(controls.getByRole('button')).toHaveCount(3);
    await expect(controls).toHaveText('');
    await expect(assistant.locator('.agent-home-dock')).toHaveCount(0);
    await expect.poll(shown).toEqual(['活动策划', '内容改写', '图片创作']);
    await expect(cards.first().locator('img')).toHaveAttribute('src', '/agent-starters/plan.webp');
    const initialOffset = await offset();
    await expect.poll(offset).toBeGreaterThan(initialOffset + 12);
    expect(await offset()).toBeLessThan(initialOffset + 100);
    const card = cards.first();
    const background = await card.evaluate((element) => getComputedStyle(element).backgroundImage);
    expect(background).toContain('linear-gradient');
    const cardBox = (await card.boundingBox())!;
    await assistant.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await expect(card).toHaveCSS('background-image', background);
    expect(
      await viewport.evaluate(async (row) => {
        const hovered = row.scrollLeft;
        await new Promise((resolve) => setTimeout(resolve, 200));
        return row.scrollLeft - hovered;
      }),
    ).toBe(0);
    await pause.click();
    await expect(controls.getByRole('button', { name: '播放卡片滚动' })).toBeVisible();
    await region.getByRole('button', { name: '下一张' }).click();
    await expect.poll(() => alignment(1)).toBeLessThan(1);
    await expect.poll(shown).toEqual(['内容改写', '图片创作', '短视频脚本']);
    await cards.nth(2).click();
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(settings.cards[2]!.prompt);
    await composer.fill('我想补充活动日期');
    await region.getByRole('button', { name: '上一张' }).click();
    await expect.poll(shown).toEqual(['活动策划', '内容改写', '图片创作']);
    await expect(composer).toHaveValue('我想补充活动日期');
    await expect(assistant).toHaveURL(webOrigin + '/dashboard/agent');

    await manager.getByRole('button', { name: '上移 内容改写' }).click();
    await expect(manager.getByRole('button', { name: '上移 内容改写' })).toBeDisabled();
    await assistant.emulateMedia({ reducedMotion: 'reduce' });
    await assistant.reload();
    await expect(pause).toHaveCount(0);
    await expect.poll(shown).toEqual(['内容改写', '活动策划', '图片创作']);
    await region.getByRole('button', { name: '上一张' }).click();
    await expect.poll(shown).toEqual(['海报制作', '内容改写', '活动策划']);
    await viewport.press('ArrowRight');
    await expect.poll(shown).toEqual(['内容改写', '活动策划', '图片创作']);
    await write(manager, 'PATCH', starterPath, {
      revision: settings.revision + 1,
      cards: settings.cards
        .filter(({ id }) => id === 'plan' || id === 'poster')
        .map((card) =>
          card.id === 'poster'
            ? { ...card, id: 'poster-from-admin', title: '开业物料', cover: 'icon', icon: 'poster' }
            : card,
        ),
    });
    await manager.reload();
    await manager.getByRole('button', { name: '新增卡片' }).click();
    const create = manager.getByRole('dialog', { name: '新增快捷卡片' });
    const title = '婚宴宣传';
    await create.getByLabel('卡片标题').fill(title);
    await create.getByLabel('卡片说明').fill('dscsd');
    await create.getByLabel('点击后预填').fill('cdc');
    await expect(create.getByRole('radio', { name: '无配图', exact: true })).toBeChecked();
    await expect(create.getByRole('radiogroup', { name: '图标', exact: true })).toHaveCount(0);
    await create.getByRole('button', { name: '保存卡片' }).click();
    await expect(create).toBeHidden();
    await manager.getByRole('button', { name: '编辑 ' + title }).click();
    const edit = manager.getByRole('dialog', { name: '编辑快捷卡片' });
    await expect(edit.getByRole('radio', { name: '无配图', exact: true })).toBeChecked();
    const updated = '帮我写一条酒店婚宴套餐的宣传文案。';
    await edit.getByLabel('点击后预填').fill(updated);
    await edit.getByRole('button', { name: '保存卡片' }).click();
    await expect(edit).toBeHidden();

    await assistant.setViewportSize({ width: 390, height: 844 });
    await assistant.reload();
    await expect.poll(shown).toEqual(['活动策划']);
    const track = (await viewport.boundingBox())!;
    const touch = await user.newCDPSession(assistant);
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const beforeSwipe = await offset();
    const touchY = Math.round(track.y + track.height / 2);
    const touchX = Math.round(track.x + track.width * 0.8);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: touchX, y: touchY }],
    });
    for (const distance of [36, 85, 135]) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: touchX - distance, y: touchY }],
      });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(offset).toBeGreaterThan(beforeSwipe + 60);
    await touch.detach();
    await assistant.reload();
    await expect.poll(shown).toEqual(['活动策划']);
    const next = region.getByRole('button', { name: '下一张' });
    await next.click();
    await expect.poll(shown).toEqual(['开业物料']);
    const poster = cards.filter({ hasText: '开业物料' });
    await expect(poster.locator('.agent-starter-art')).toHaveCount(0);
    await poster.click();
    await expect(composer).toHaveValue('帮我为酒店的活动制作一张宣传海报。');
    await next.click();
    const customCard = cards.filter({ hasText: title });
    await expect(customCard.locator('.agent-starter-art')).toHaveCount(0);
    await expect(customCard).toHaveCSS('--starter-tint', '#efeeeb');
    await customCard.click();
    await expect(composer).toHaveValue(updated);
    expect(
      await assistant.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);

    await manager.setViewportSize({ width: 390, height: 844 });
    await manager.getByRole('button', { name: '编辑 ' + title }).click();
    expect(await manager.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    const redSubject = await sharp({
      create: { width: 36, height: 36, channels: 3, background: '#e81c27' },
    })
      .png()
      .toBuffer();
    const cover = await sharp({
      create: { width: 120, height: 90, channels: 3, background: 'white' },
    })
      .composite([{ input: redSubject, gravity: 'centre' }])
      .png()
      .toBuffer();
    await edit.locator('input[type=file]').setInputFiles({
      name: 'red-subject.png',
      mimeType: 'image/png',
      buffer: cover,
    });
    await expect(edit.getByText('自定义', { exact: true })).toBeVisible();
    await edit.getByRole('button', { name: '保存卡片' }).click();
    await expect(edit).toBeHidden();
    await assistant.reload();
    await region.getByRole('button', { name: '上一张' }).click();
    await expect(customCard.locator('img')).toHaveAttribute('src', /^data:image\/webp;base64,/);
    await expect(customCard).toHaveCSS('--starter-tint', /rgb\(2\d{2} [0-6]?\d [0-6]?\d\)/);
    const customBackground = await customCard.evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );
    await customCard.hover();
    await expect(customCard).toHaveCSS('background-image', customBackground);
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
