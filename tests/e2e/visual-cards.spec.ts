import { readApi } from '../support/read-api';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { fixturePassword } from '../support/constants';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { GenerationModel } from '../../packages/contracts/src/generation';
import type { VisualCatalog } from '../../packages/contracts/src/visual-factory';

const web = 'http://127.0.0.1:3000';
const admin = 'http://127.0.0.1:3001';

async function expectBuiltInCovers(page: Page, scene: 'food' | 'promo') {
  const source =
    scene === 'food'
      ? /^\/visual-factory\/(?:food-|dining-)[a-z-]+\.webp$/
      : /^\/visual-factory\/(?:promo-|festival-|brand-)[a-z-]+\.webp$/;
  for (const card of await page.locator('.vf-action-grid .vf-scene-card').all()) {
    await card.scrollIntoViewIfNeeded();
    const images = card.locator('.vf-card-frame');
    await expect(images).toHaveCount(2);
    for (const image of await images.all()) {
      await expect(image).toHaveAttribute('src', source);
      await expect
        .poll(() =>
          image.evaluate((element: HTMLImageElement) => ({
            width: element.naturalWidth,
            height: element.naturalHeight,
            complete: element.complete,
          })),
        )
        .toEqual({ width: 700, height: 500, complete: true });
    }
  }
}

type VisualCardsFixture = {
  api: string;
  manager: Page;
  member(username: string, imageModel?: GenerationModel): Promise<Page>;
  requestCount(): Promise<number>;
};

const test = base.extend<{ visualCards: VisualCardsFixture }>({
  visualCards: async ({ browser }, use) => {
    // 每条用例各用独立 API、数据库和浏览器会话。
    const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
      execArgv: ['--import', 'tsx'],
      silent: true,
      windowsHide: true,
    });
    const closed = new Promise<void>((resolve) => server.once('close', () => resolve()));
    const contexts: BrowserContext[] = [];
    const forwarding = new Set<Promise<void>>();
    let closing = false;
    try {
      const port = await new Promise<number>((resolve, reject) => {
        const timeout = setTimeout(() => {
          server.kill();
          reject(new Error('隔离测试服务启动超时'));
        }, 60000);
        server.once('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        server.once('exit', () => {
          clearTimeout(timeout);
          reject(new Error('隔离测试服务启动失败'));
        });
        server.once('message', (message) => {
          clearTimeout(timeout);
          const ready = message as { port?: number };
          if (ready.port) resolve(ready.port);
          else reject(new Error('隔离测试服务启动失败'));
        });
      });
      const api = 'http://127.0.0.1:' + port;
      async function pageFor(imageModel?: GenerationModel) {
        const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
        contexts.push(context);
        await context.route('**/api/v1/**', async (route) => {
          if (closing) return route.abort();
          const forward = (async () => {
            const original = new URL(route.request().url());
            const headers = { ...route.request().headers() };
            if (original.port === '3001') headers['x-hotel-client'] = 'admin';
            const isRead = route.request().method() === 'GET';
            const response = await route.fetch({
              url: api + original.pathname + original.search,
              headers,
              maxRetries: isRead ? 2 : 0,
            });
            if (
              imageModel &&
              isRead &&
              response.ok() &&
              original.pathname === '/api/v1/visual-factory/templates'
            ) {
              const catalog = (await response.json()) as VisualCatalog;
              await route.fulfill({ response, json: { ...catalog, generation: imageModel } });
            } else {
              await route.fulfill({ response });
            }
          })();
          forwarding.add(forward);
          try {
            await forward;
          } finally {
            forwarding.delete(forward);
          }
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

      const manager = await pageFor();
      await write(manager, '/auth/setup', {
        username: 'cards_browser_admin',
        password: fixturePassword,
      });
      await write(
        manager,
        '/auth/login',
        { identifier: 'cards_browser_admin', password: fixturePassword },
        admin,
      );
      await use({
        api,
        manager,
        async member(username, imageModel) {
          const page = await pageFor(imageModel);
          await write(page, '/auth/register', { username, password: fixturePassword });
          return page;
        },
        requestCount: () =>
          new Promise<number>((resolve) => {
            server.once('message', (message) =>
              resolve((message as { requests: number }).requests),
            );
            server.send('counts');
          }),
      });
    } finally {
      closing = true;
      try {
        await Promise.allSettled(forwarding);
        await Promise.allSettled(contexts.map((context) => context.close()));
      } finally {
        if (server.connected) server.send('close');
        else if (server.exitCode === null && server.signalCode === null) server.kill();
        await closed;
      }
    }
  },
});

test.describe.configure({ timeout: 120000 });

async function choose(page: Page, label: string, option: string) {
  const select = page.getByRole('combobox', { name: label, exact: true });
  await select.focus();
  await select.press('ArrowDown');
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: option })
    .click();
}

function imageModelFixture(): GenerationModel {
  // 仅模拟生成模型目录，卡片的读写继续使用隔离 API。
  return {
    id: randomUUID(),
    name: '卡片模型一',
    kind: 'image-generation',
    rates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '1.00' },
    maxReferenceImages: 2,
    imageSizes: ['1024x1024', '1824x1024'],
    defaultImageSize: 'auto',
  };
}

test('视频卡片在创作模板中分别保存积分、可选要求和声明', async ({ visualCards }) => {
  const { manager } = visualCards;
  await manager.goto(admin + '/#visual-factory');
  await expect(manager.getByRole('heading', { name: '创作模板', exact: true })).toBeVisible();
  const imagePanel = manager.getByRole('main');
  const cards = imagePanel.locator('.visual-template-item');
  await expect(cards).toHaveCount(3);
  await expect(manager.getByRole('button', { name: '视频工具设置', exact: true })).toHaveCount(0);
  await choose(manager, '筛选板块', '视频生成（3）');
  await expect(manager).toHaveURL(admin + '/#visual-factory');
  await expect(cards.locator('strong')).toHaveText([
    '提示词全能视频',
    '单图房型视频',
    '列表／亮点视频',
  ]);
  const videoEditor = imagePanel.locator('.visual-admin-layout > .module-stack');
  await expect(videoEditor.getByLabel('5 秒积分', { exact: true })).toBeVisible();
  await cards.getByText('单图房型视频', { exact: true }).click();
  await expect(videoEditor.getByLabel('5 秒积分', { exact: true })).toHaveCount(0);
  await videoEditor.getByLabel('10 秒积分', { exact: true }).fill('3.25');
  await expect(videoEditor.getByLabel('卡片提示词', { exact: true })).toHaveValue(/酒店实景/);
  const optionLabels = videoEditor.getByLabel('按钮名称', { exact: true });
  const optionPrompts = videoEditor.getByLabel('选是时的提示词', { exact: true });
  const windowPrompt = optionPrompts.nth(0);
  const noWindowPrompt = optionPrompts.nth(1);
  await expect(optionLabels.nth(0)).toHaveValue('有窗－扫光版');
  await expect(optionLabels.nth(1)).toHaveValue('无窗－不扫光版');
  await expect(windowPrompt).toHaveValue(/使用自然扫光/);
  await expect(noWindowPrompt).toHaveValue(/避免扫光/);
  await windowPrompt.fill('从落地窗入镜，顺着窗边自然光推向床头。');
  await noWindowPrompt.fill('从门口向里缓慢推进，保持客房原有灯光。');
  const addRequirement = videoEditor.getByRole('button', { name: '添加可选要求', exact: true });
  await addRequirement.click();
  await optionLabels.nth(2).fill('保留桌椅');
  await optionPrompts.nth(2).fill('按原位保留桌椅。');
  await addRequirement.click();
  await optionLabels.nth(3).fill('待删除选项');
  await videoEditor.getByRole('button', { name: '删除', exact: true }).nth(3).click();
  await expect(optionLabels).toHaveCount(3);
  await videoEditor.getByRole('switch', { name: '单图房型视频启用声明' }).click();
  await videoEditor.getByRole('textbox', { name: '声明正文' }).fill('发布前核对房型。');
  await videoEditor.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(manager.getByText('单图房型视频设置已保存', { exact: true })).toBeVisible();
  await cards.getByText('列表／亮点视频', { exact: true }).click();
  await expect(videoEditor.getByLabel('10 秒积分', { exact: true })).toHaveValue('');
  await cards.getByText('单图房型视频', { exact: true }).click();
  await expect(videoEditor.getByLabel('10 秒积分', { exact: true })).toHaveValue('3.25');
  await expect(windowPrompt).toHaveValue('从落地窗入镜，顺着窗边自然光推向床头。');
  await expect(noWindowPrompt).toHaveValue('从门口向里缓慢推进，保持客房原有灯光。');
  await expect(optionLabels.nth(2)).toHaveValue('保留桌椅');
  await expect(optionPrompts.nth(2)).toHaveValue('按原位保留桌椅。');
  await expect(videoEditor.getByRole('textbox', { name: '声明正文' })).toHaveText(
    '发布前核对房型。',
  );
  expect(await visualCards.requestCount()).toBe(0);
});

test('平台图片卡片筛选、内置封面和餐具参考图上传', async ({ visualCards }, info) => {
  const { manager } = visualCards;
  const user = await visualCards.member('cards_browser_user', imageModelFixture());
  await manager.goto(admin + '/#visual-factory');
  await expect(manager.getByRole('heading', { name: '创作模板', exact: true })).toBeVisible();
  const imagePanel = manager.getByRole('main');
  const cards = imagePanel.locator('.visual-template-item');
  await choose(manager, '筛选板块', '餐饮美食（10）');
  await expect(cards).toHaveCount(5);
  await expect(cards.locator('strong')).toContainText([
    '更换菜品背景',
    '更换盘子餐具',
    '多图合成套餐',
  ]);
  const sidebar = imagePanel.locator('.visual-template-sidebar');
  const editor = imagePanel.locator('.visual-admin-layout > .module-stack');
  await expect
    .poll(async () => {
      const left = await sidebar.boundingBox();
      const right = await editor.boundingBox();
      return left && right ? Math.abs(left.height - right.height) : Infinity;
    })
    .toBeLessThan(1);
  await manager.setViewportSize({ width: 1440, height: 720 });
  await editor.getByText('显示顺序', { exact: true }).scrollIntoViewIfNeeded();
  await expect(manager.getByRole('combobox', { name: '筛选板块', exact: true })).toBeInViewport();
  await cards.last().scrollIntoViewIfNeeded();
  await expect(cards.last()).toBeInViewport();
  await expect(manager.getByRole('combobox', { name: '筛选分类', exact: true })).toBeInViewport();
  await manager.screenshot({ path: info.outputPath('admin-sidebar-scrolled.png') });
  await manager.setViewportSize({ width: 1440, height: 1000 });
  await manager.evaluate(() => window.scrollTo(0, 0));
  await choose(manager, '筛选分类', '环境（5）');
  await expect(cards).toHaveCount(5);
  await manager.getByRole('searchbox', { name: '搜索当前分类卡片' }).fill('反光');
  await expect(cards.locator('strong')).toHaveText(['玻璃桌面去反光']);
  await manager.getByRole('searchbox', { name: '搜索当前分类卡片' }).fill('不存在的卡片');
  await expect(sidebar.getByRole('status')).toHaveText('当前分类没有匹配的卡片');
  await choose(manager, '筛选板块', '营销宣传（12）');
  await expect(cards).toHaveCount(5);
  await choose(manager, '筛选分类', '节日营销（3）');
  await expect(cards).toHaveCount(3);
  await expect(cards.locator('strong')).toHaveText([
    '节日优惠促销',
    '节日限定套餐',
    '节日主题入住宣传',
  ]);
  await choose(manager, '筛选分类', '品牌宣传（4）');
  await expect(cards).toHaveCount(4);
  for (const width of [390, 768, 1440]) {
    await manager.setViewportSize({ width, height: 1000 });
    await manager.evaluate(() => window.scrollTo(0, 0));
    await expect
      .poll(() => manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await manager.screenshot({
      path: info.outputPath(`admin-filtered-${width}.png`),
      fullPage: false,
    });
  }
  await user.goto(web + '/dashboard/visual-factory?board=food');
  await expect(user.locator('.vf-action-grid .vf-scene-card')).toHaveCount(10);
  await expectBuiltInCovers(user, 'food');
  await user.getByRole('button', { name: '餐品', exact: true }).click();
  await expect(user.locator('.vf-action-grid .vf-scene-card')).toHaveCount(5);
  await user.getByRole('button', { name: '环境', exact: true }).click();
  await expect(user.locator('.vf-action-grid .vf-scene-card')).toHaveCount(5);
  await user.goto(web + '/dashboard/visual-factory?board=promo');
  await expect(user.locator('.vf-action-grid .vf-scene-card')).toHaveCount(12);
  await expectBuiltInCovers(user, 'promo');
  await user.getByRole('button', { name: '节日营销', exact: true }).click();
  await expect(user.locator('.vf-action-grid .vf-scene-card')).toHaveCount(3);
  await expect(user.getByText('节日祝福', { exact: true })).toHaveCount(0);
  await test.step('更换餐具有两个独立上传口，窄屏不溢出，其他卡片不出现餐具入口', async () => {
    await user.goto(web + '/dashboard/visual-factory?template=food-plate');
    const dish = user.getByRole('group', { name: /^菜品原图/ });
    const tableware = user.getByRole('group', {
      name: /^目标盘子／餐具参考图（选传）/,
    });
    await expect(dish).toBeVisible();
    await expect(tableware).toBeVisible();
    const image = (color: string) =>
      sharp({ create: { width: 100, height: 70, channels: 3, background: color } })
        .png()
        .toBuffer();
    // Deliberately upload the target first: roles must not depend on chronological order.
    await user.getByLabel('上传目标盘子／餐具参考图（选传）', { exact: true }).setInputFiles({
      name: 'target-tableware.png',
      mimeType: 'image/png',
      buffer: await image('#b2c5d3'),
    });
    await expect(tableware.getByRole('img')).toHaveCount(1);
    await user.getByLabel('上传菜品原图', { exact: true }).setInputFiles({
      name: 'dish-original.png',
      mimeType: 'image/png',
      buffer: await image('#d6ae79'),
    });
    await expect(dish.getByRole('img')).toHaveCount(1);
    await expect(tableware.getByRole('img')).toHaveCount(1);
    for (const width of [1440, 390]) {
      await user.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await user.screenshot({
        path: info.outputPath('tableware-' + width + '.png'),
        fullPage: true,
      });
    }
    await user.setViewportSize({ width: 1440, height: 1000 });
    await user.goto(web + '/dashboard/visual-factory?template=food-background');
    await expect(user.getByRole('group', { name: /^目标盘子／餐具参考图（选传）/ })).toHaveCount(0);
  });
  expect(await visualCards.requestCount()).toBe(0);
});

test('管理员新建并发布图片卡片，用户查看声明和可选要求', async ({ visualCards }, info) => {
  const { manager } = visualCards;
  const user = await visualCards.member('cards_browser_user', imageModelFixture());
  await manager.goto(admin + '/#visual-factory');
  await expect(manager.getByRole('heading', { name: '创作模板', exact: true })).toBeVisible();
  const imagePanel = manager.getByRole('main');
  await choose(manager, '筛选板块', '客房与空间（8）');
  await expect(
    manager.locator('.visual-template-item strong').filter({ hasText: /^(客房|大堂|门头)$/ }),
  ).toHaveCount(0);
  await manager.getByRole('button', { name: '新建卡片', exact: true }).click();
  const modal = manager.getByRole('dialog', { name: '新建动作卡片' });
  await manager.screenshot({ path: info.outputPath('new-card-dialog.png'), fullPage: true });
  await expect(modal).toBeVisible({ timeout: 10000 });
  await modal.getByLabel('板块', { exact: true }).fill('会议室');
  await modal.getByLabel('卡片名称', { exact: true }).fill('浏览器新建动作');
  await modal.getByLabel('卡片功能描述', { exact: true }).fill('调整会议室桌面光线');
  await modal
    .getByLabel('卡片提示词', { exact: true })
    .fill('只调整会议室桌面光线，其他设施保持原样。');
  await modal.getByRole('button', { name: '创建草稿', exact: true }).click();
  await expect(modal.getByText('请上传修前和修后两张示例图', { exact: true })).toBeVisible();
  const png = await sharp({
    create: { width: 700, height: 500, channels: 3, background: '#9da58e' },
  })
    .png()
    .toBuffer();
  await modal
    .getByLabel('新卡片修前示例图', { exact: true })
    .setInputFiles({ name: 'before.png', mimeType: 'image/png', buffer: png });
  await modal
    .getByLabel('新卡片修后示例图', { exact: true })
    .setInputFiles({ name: 'after.png', mimeType: 'image/png', buffer: png });
  await modal.getByRole('button', { name: '创建草稿', exact: true }).click();
  await expect(modal).toBeHidden();
  await expect(
    manager.getByText('卡片草稿与两张示例图已保存，发布后启用', { exact: true }),
  ).toBeVisible();
  const draftCard = manager.locator('.visual-template-item').filter({ hasText: '浏览器新建动作' });
  const meetingCards = manager
    .locator('.visual-template-cluster')
    .filter({ has: draftCard })
    .locator('.visual-template-item strong');
  await expect(meetingCards).toHaveText(['桌面清空', '白天换夜景', '浏览器新建动作']);
  await manager.getByRole('button', { name: '上移', exact: true }).click();
  await expect(meetingCards).toHaveText(['桌面清空', '浏览器新建动作', '白天换夜景']);
  await manager.locator('.visual-template-item').filter({ hasText: '白天换夜景' }).click();
  await manager.getByRole('button', { name: '上移', exact: true }).click();
  await expect(meetingCards).toHaveText(['桌面清空', '白天换夜景', '浏览器新建动作']);
  await draftCard.click();
  await expect(imagePanel.getByLabel('默认风格')).toHaveCount(0);
  await manager.getByLabel('参考图使用方式', { exact: true }).focus();
  await manager.getByLabel('参考图使用方式', { exact: true }).press('ArrowDown');
  await expect(manager.getByRole('option', { name: /餐具/ })).toHaveCount(0);
  await manager.keyboard.press('Escape');
  await manager.getByLabel('单张积分价格', { exact: true }).fill('1.25');
  const addedCategory = '会场灯光';
  await manager.getByLabel('所属分类', { exact: true }).fill(addedCategory);
  await manager.getByRole('switch', { name: '允许批量修图', exact: true }).click();
  await manager.getByRole('button', { name: '添加可选要求', exact: true }).click();
  await manager.getByLabel('按钮名称', { exact: true }).fill('移除车辆');
  await manager.getByLabel('选是时的提示词', { exact: true }).fill('移除车辆，保留地面纹理');
  await manager.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(manager.getByText('草稿已保存，发布后对新创作生效', { exact: true })).toBeVisible();
  await user.goto(web + '/dashboard/visual-factory');
  const roomTags = user.locator('.vf-bento-room .vf-scene-tags > span');
  await expect(roomTags.first()).toBeVisible();
  await expect(roomTags.filter({ hasText: addedCategory })).toHaveCount(0);
  await manager.getByRole('button', { name: '发布已保存草稿', exact: true }).click();
  await expect(manager.getByText('卡片配置已发布', { exact: true })).toBeVisible();
  await manager.getByRole('switch', { name: '启用此卡片' }).click();
  await expect(manager.getByRole('switch', { name: '启用此卡片' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(manager.getByText('模板已启用', { exact: true })).toBeVisible();
  await user.reload();
  await expect(roomTags.filter({ hasText: addedCategory })).toHaveCount(1);
  const homeCategories = await roomTags.allTextContents();
  await user.getByRole('button', { name: /客房与空间/ }).click();
  await expect(user.locator('.vf-category-tabs button')).toHaveText(['全部', ...homeCategories]);
  const disclaimerButton = manager.getByRole('button', { name: '免责说明', exact: true });
  const disclaimerModal = manager.getByRole('dialog', { name: '免责说明' });
  const disclaimerSwitch = disclaimerModal.getByRole('switch', { name: '启用声明' });
  const disclaimerInput = disclaimerModal.getByRole('textbox', { name: '声明正文', exact: true });
  const disclaimerBold = disclaimerModal.getByRole('button', { name: '加粗', exact: true });
  const disclaimerSave = disclaimerModal.getByRole('button', { name: '保存', exact: true });
  const disclaimerHeading = '重要提醒';
  const disclaimerFirstLine = disclaimerHeading + '：请核对生成效果。';
  const disclaimerReminder = '⚠ 请检查画面细节。';
  const disclaimerText = disclaimerFirstLine + '\n\n' + disclaimerReminder;
  await disclaimerButton.click();
  await expect(disclaimerSwitch).not.toBeChecked();
  await expect(disclaimerInput).toHaveCount(0);
  await disclaimerSwitch.click();
  await expect(disclaimerSave).toBeDisabled();
  await expect(disclaimerInput).toHaveCSS('font-family', /Disclaimer Warning/);
  await disclaimerInput.fill(disclaimerFirstLine);
  await disclaimerInput.press('End');
  await disclaimerInput.press('Enter');
  await disclaimerInput.press('Enter');
  await manager.keyboard.insertText(disclaimerReminder);
  await disclaimerInput.press('Control+Home');
  for (let index = 0; index < disclaimerHeading.length; index++) {
    await disclaimerInput.press('Shift+ArrowRight');
  }
  await disclaimerBold.click();
  await expect(disclaimerInput.locator('strong')).toHaveText(disclaimerHeading);
  await disclaimerSave.click();
  await expect(disclaimerModal).toBeHidden();
  await user.goto(web + '/dashboard/visual-factory?board=room');
  await expect(user.locator('.vf-action-grid .vf-scene-card')).toHaveCount(9);
  await user.getByRole('button', { name: /白天补光/ }).click();
  await expect(user.getByLabel('图片用途')).toHaveCount(0);
  await expect(user).toHaveURL(/template=room-daylight/);
  await expect(user.getByLabel('补充要求')).toHaveCount(0);
  await expect(user.getByLabel('画面风格')).toHaveCount(0);
  await user.reload();
  await expect(user.getByLabel('补充要求')).toHaveCount(0);
  await user.getByRole('button', { name: /返回视图工厂/ }).click();
  await user.getByRole('button', { name: /床品铺平/ }).click();
  await expect(user.getByLabel('补充要求')).toHaveCount(0);
  await expect(user).toHaveURL(/template=room-bedding/);
  await expect(user.locator('details.vf-disclaimer')).toHaveCount(0);
  await user.reload();
  await expect(user.getByLabel('图片用途')).toHaveCount(0);
  await expect(user.getByLabel('补充要求')).toHaveCount(0);
  await user.screenshot({ path: info.outputPath('card-form-1440.png'), fullPage: true });
  await user.goto(web + '/dashboard/visual-factory?board=room');
  await user.getByRole('button', { name: /浏览器新建动作/ }).click();
  const disclaimerBlock = user.locator('details.vf-disclaimer');
  const disclaimerSummary = disclaimerBlock.locator('summary');
  const disclaimerBody = disclaimerBlock.locator('p');
  await expect(disclaimerSummary).toHaveText('声明');
  await expect(disclaimerBody).toBeHidden();
  await disclaimerSummary.press('Enter');
  await expect(disclaimerBody).toBeVisible();
  expect(await disclaimerBody.textContent()).toBe(disclaimerText);
  await expect(disclaimerBody.locator('strong')).toHaveText(disclaimerHeading);
  await expect(disclaimerBody).toHaveCSS('font-family', /Disclaimer Warning/);
  await expect(disclaimerBody).toHaveCSS('white-space', 'pre-wrap');
  await user.setViewportSize({ width: 390, height: 1000 });
  await expect(disclaimerBody).toBeVisible();
  await expect
    .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await user.setViewportSize({ width: 1440, height: 1000 });
  await user.reload();
  await expect(disclaimerSummary).toBeVisible();
  await expect(disclaimerBody).toBeHidden();
  await disclaimerButton.click();
  await expect(disclaimerInput).toContainText(disclaimerReminder);
  await expect(disclaimerInput.locator('strong')).toHaveText(disclaimerHeading);
  await disclaimerInput.press('ControlOrMeta+a');
  await manager.keyboard.press('Backspace');
  await expect(disclaimerSave).toBeDisabled();
  await expect(
    disclaimerModal.getByText('启用时须填写正文。要隐藏声明，请关闭「启用声明」后保存。'),
  ).toBeVisible();
  await user.reload();
  await expect(disclaimerSummary).toBeVisible();
  expect(await disclaimerBody.textContent()).toBe(disclaimerText);
  await disclaimerSwitch.click();
  await disclaimerSave.click();
  await expect(disclaimerModal).toBeHidden();
  await expect(manager.getByText('免责说明已关闭', { exact: true })).toBeVisible();
  await user.reload();
  await expect(user.getByRole('switch', { name: '移除车辆', exact: true })).toBeVisible();
  await expect(disclaimerBlock).toHaveCount(0);
  await disclaimerButton.click();
  await expect(disclaimerSwitch).not.toBeChecked();
  await disclaimerSwitch.click();
  await expect(disclaimerInput).toContainText(disclaimerReminder);
  await expect(disclaimerInput.locator('strong')).toHaveText(disclaimerHeading);
  await disclaimerSave.click();
  await expect(disclaimerModal).toBeHidden();
  await user.reload();
  await expect(disclaimerSummary).toBeVisible();
  await disclaimerSummary.press('Enter');
  await expect(disclaimerBody).toBeVisible();
  expect(await disclaimerBody.textContent()).toBe(disclaimerText);
  await expect(user.getByLabel('补充要求')).toHaveCount(0);
  await expect(user.getByRole('switch', { name: '移除车辆', exact: true })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  const compactSwitch = user.getByRole('switch', { name: '移除车辆', exact: true });
  await expect(compactSwitch).toHaveCSS('width', '46px');
  await expect(compactSwitch).toHaveCSS('height', '26px');
  await user
    .getByRole('group', { name: '可选要求', exact: true })
    .screenshot({ path: info.outputPath('option-switch-off.png') });
  await user.getByRole('switch', { name: '移除车辆', exact: true }).click();
  await user
    .getByRole('group', { name: '可选要求', exact: true })
    .screenshot({ path: info.outputPath('option-switch-on.png') });
  await expect(user.getByRole('switch', { name: '移除车辆', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  for (const width of [390, 768, 1440]) {
    await user.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await user.screenshot({ path: info.outputPath('options-' + width + '.png'), fullPage: true });
  }
  expect(await visualCards.requestCount()).toBe(0);
});

test('用户私有卡片保存、刷新、隔离、复用和删除', async ({ visualCards }, info) => {
  const { api, manager } = visualCards;
  const user = await visualCards.member('cards_browser_user', imageModelFixture());
  const other = await visualCards.member('cards_browser_other');
  await manager.goto(admin + '/#visual-factory');
  const imagePanel = manager.getByRole('main');
  await user.goto(web + '/dashboard/visual-factory?board=free');
  await expect(user.getByRole('heading', { name: '平台卡片', exact: true })).toHaveCount(0);
  await user.getByRole('button', { name: /新建自定义卡片/ }).click();
  await expect(user.getByLabel('创作描述', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(user.getByLabel('创作描述', { exact: true })).toHaveValue('');
  await user.getByLabel('卡片名称', { exact: true }).focus();
  await user.getByLabel('创作描述', { exact: true }).focus();
  await user.getByLabel('创作描述', { exact: true }).blur();
  await expect(user.getByText('请填写卡片名称', { exact: true })).toBeVisible();
  await expect(user.getByText('请填写创作描述', { exact: true })).toBeVisible();
  await user.getByLabel('卡片名称', { exact: true }).fill('我的庭院卡片');
  await expect(user.getByRole('button', { name: '保存为我的卡片', exact: true })).toBeDisabled();
  await user.getByLabel('卡片名称', { exact: true }).fill('');
  await user.getByLabel('创作描述', { exact: true }).fill('常用庭院宣传图，清晨光线，保留留白');
  await expect(user.getByRole('button', { name: '保存为我的卡片', exact: true })).toBeDisabled();
  await user.getByLabel('卡片名称', { exact: true }).fill('我的庭院卡片');
  await user.getByRole('button', { name: '保存为我的卡片', exact: true }).click();
  await expect(user.getByRole('status').filter({ hasText: '已保存到自由创作' })).toBeVisible();
  await user.getByRole('button', { name: /返回视图工厂/ }).click();
  const mine = user
    .getByRole('region', { name: '我的卡片' })
    .locator('article')
    .filter({ hasText: '我的庭院卡片' });
  await expect(mine).toBeVisible();
  await other.goto(web + '/dashboard/visual-factory?board=free');
  await expect(other.getByText('我的庭院卡片', { exact: true })).toHaveCount(0);
  await mine.getByRole('button', { name: '使用卡片', exact: true }).click();
  await expect(user.getByLabel('创作描述', { exact: true })).toHaveValue(
    '常用庭院宣传图，清晨光线，保留留白',
  );
  await expect(user).toHaveURL(/card=/);
  await expect(user.getByRole('heading', { name: '我的庭院卡片', exact: true })).toBeVisible();
  await expect(user.getByLabel('卡片名称', { exact: true })).toHaveCount(0);
  await expect(user.getByRole('button', { name: '保存为我的卡片', exact: true })).toHaveCount(0);
  await expect(user.getByRole('button', { name: '更新卡片', exact: true })).toHaveCount(0);
  await user.getByLabel('创作描述', { exact: true }).fill('修改后的庭院要求，夕阳光线');
  await expect(user.getByRole('button', { name: '更新卡片', exact: true })).toBeVisible();
  await user.screenshot({ path: info.outputPath('update-card-1440.png'), fullPage: true });
  await user.getByRole('button', { name: '更新卡片', exact: true }).click();
  await expect(user.getByRole('status').filter({ hasText: '卡片已更新' })).toBeVisible();
  await expect(user.getByRole('button', { name: '更新卡片', exact: true })).toHaveCount(0);
  await user.reload();
  await expect(user.getByLabel('创作描述', { exact: true })).toHaveValue(
    '修改后的庭院要求，夕阳光线',
  );
  const updateButton = user.getByRole('button', { name: '更新卡片', exact: true });
  await expect(user.getByLabel('画面风格')).toHaveCount(0);
  await expect(user.getByLabel('生成模型')).toHaveCount(0);
  await expect(
    user.getByText('图片生成 1.00 积分 / 张，完成后结算。', { exact: true }),
  ).toBeVisible();
  const ratio = user.getByRole('button', { name: /^16:9/ });
  for (const edit of [
    {
      name: '比例',
      change: () => ratio.click(),
      verify: () => expect(ratio).toHaveAttribute('aria-pressed', 'true'),
    },
  ]) {
    await test.step('单独修改' + edit.name + '后保存并刷新恢复', async () => {
      await edit.change();
      await expect(updateButton).toBeVisible();
      await updateButton.click();
      await expect(user.getByRole('status').filter({ hasText: '卡片已更新' })).toBeVisible();
      await expect(updateButton).toHaveCount(0);
      await user.reload();
      await edit.verify();
      await expect(updateButton).toHaveCount(0);
      await expect(user.getByLabel('创作描述', { exact: true })).toHaveValue(
        '修改后的庭院要求，夕阳光线',
      );
    });
  }
  let releaseUpdate: (() => void) | undefined;
  try {
    await test.step('更新响应迟到时同步列表，但不覆盖新打开的表单', async () => {
      const gate = new Promise<void>((resolve) => {
        releaseUpdate = resolve;
      });
      let didPersist!: () => void;
      const persisted = new Promise<void>((resolve) => {
        didPersist = resolve;
      });
      const cardRoute = '**/api/v1/visual-factory/cards/*';
      await user.route(cardRoute, async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        const response = await route.fetch({ url: api + new URL(route.request().url()).pathname });
        expect(response.status()).toBe(200);
        didPersist();
        await gate;
        await route.fulfill({ response });
      });
      await user.getByLabel('创作描述', { exact: true }).fill('更新响应迟到时保存的庭院要求');
      await updateButton.click();
      await persisted;
      await user.getByRole('button', { name: /返回视图工厂/ }).click();
      await expect(mine.getByRole('button', { name: '使用卡片', exact: true })).toBeDisabled();
      await user.getByRole('button', { name: /新建自定义卡片/ }).click();
      const completed = user.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes('/visual-factory/cards/'),
      );
      releaseUpdate!();
      await completed;
      await expect(user.getByLabel('卡片名称', { exact: true })).toBeEnabled();
      await expect(user.getByLabel('卡片名称', { exact: true })).toHaveValue('');
      await expect(user.getByLabel('创作描述', { exact: true })).toHaveValue('');
      await expect(user.getByRole('status').filter({ hasText: '卡片已更新' })).toHaveCount(0);
      await user.unroute(cardRoute);
      await user.getByRole('button', { name: /返回视图工厂/ }).click();
      await expect(mine).toContainText('更新响应迟到时保存的庭院要求');
      await mine.getByRole('button', { name: '使用卡片', exact: true }).click();
      await expect(user.getByLabel('创作描述', { exact: true })).toHaveValue(
        '更新响应迟到时保存的庭院要求',
      );
      await user.getByLabel('创作描述', { exact: true }).fill('再次编辑后的庭院要求');
      await updateButton.click();
      await expect(user.getByRole('status').filter({ hasText: '卡片已更新' })).toBeVisible();
      await user.reload();
      await expect(user.getByLabel('创作描述', { exact: true })).toHaveValue(
        '再次编辑后的庭院要求',
      );
    });
  } finally {
    releaseUpdate?.();
  }
  await test.step('后台统一定价立即同步到已有自由创作卡片', async () => {
    await choose(manager, '筛选板块', '自由创作');
    await expect(imagePanel.getByLabel('卡片名称', { exact: true })).toHaveCount(0);
    const price = manager.getByLabel('自由创作单张价格', { exact: true });
    await price.fill('2.75');
    await manager.getByRole('button', { name: '保存自由创作价格', exact: true }).click();
    await expect(
      manager.getByText('自由创作价格已保存，对新任务生效', { exact: true }),
    ).toBeVisible();
    await user.reload();
    await expect(
      user.getByText('图片生成 2.75 积分 / 张，完成后结算。', { exact: true }),
    ).toBeVisible();
    await manager.reload();
    await choose(manager, '筛选板块', '自由创作');
    await expect(manager.getByLabel('自由创作单张价格', { exact: true })).toHaveValue('2.75');
    await manager.getByLabel('自由创作单张价格', { exact: true }).fill('3.25');
    await manager.getByRole('button', { name: '保存自由创作价格', exact: true }).click();
    await expect(
      manager.getByText('自由创作价格已保存，对新任务生效', { exact: true }),
    ).toBeVisible();
    await user.reload();
    await expect(
      user.getByText('图片生成 3.25 积分 / 张，完成后结算。', { exact: true }),
    ).toBeVisible();
    await manager
      .locator('.ant-card')
      .filter({ hasText: '自由创作 · 价格设置' })
      .first()
      .screenshot({ path: info.outputPath('free-pricing-admin.png') });
    await manager.evaluate(() => window.scrollTo(0, 0));
    const sharedLayout = imagePanel.locator('.visual-admin-layout');
    await expect(sharedLayout.getByLabel('自由创作单张价格', { exact: true })).toBeVisible();
    await manager.screenshot({
      path: info.outputPath('free-pricing-layout-1440.png'),
      fullPage: false,
    });
    await manager.setViewportSize({ width: 390, height: 1000 });
    await expect
      .poll(() => manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await manager.screenshot({
      path: info.outputPath('free-pricing-layout-390.png'),
      fullPage: true,
    });
    await manager.setViewportSize({ width: 1440, height: 1000 });
    await user.goto(web + '/dashboard/visual-factory?board=free');
    await expect(user.getByText(/自由创作统一 3.25 积分/)).toBeVisible();
  });
  await user.goto(web + '/dashboard/visual-factory?board=free');
  await expect(mine).toHaveCount(1);
  await expect(mine).toBeVisible();
  await user.setViewportSize({ width: 390, height: 844 });
  expect(await user.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await user.screenshot({ path: info.outputPath('private-cards-390.png'), fullPage: true });
  await mine.getByRole('button', { name: '删除卡片', exact: true }).click();
  await expect(mine).toHaveCount(0);
  await user.reload();
  await expect(user.getByText('我的庭院卡片', { exact: true })).toHaveCount(0);
  await manager.screenshot({ path: info.outputPath('admin-cards-1440.png'), fullPage: true });
  expect(await visualCards.requestCount()).toBe(0);
});

test('套餐后台保存批量张数和视频开关，公开价格页展示对应权益', async ({ visualCards }) => {
  const { manager } = visualCards;
  const user = await visualCards.member('cards_browser_user');
  await manager.goto(admin + '/#visual-factory');
  await manager.getByRole('menuitem', { name: '套餐与积分', exact: true }).click();
  await manager.getByRole('button', { name: '新建套餐' }).click();
  const editor = manager.getByRole('dialog', { name: '新增套餐' });
  await editor.getByLabel('套餐标识').fill('browser_feature_plan');
  await editor.getByLabel('套餐名称').fill('批量权益验收套餐');
  await choose(manager, '批量修图', '限制每批张数');
  await editor.getByLabel('每批最多张数').fill('3');
  const video = editor.getByRole('switch', { name: '视频功能' });
  await expect(video).toBeChecked();
  await video.click();
  await choose(manager, '上架状态', '上架');
  await editor.getByRole('button', { name: '保存套餐' }).click();
  await expect(editor).toBeHidden();
  const plan = manager.getByRole('article', { name: '批量权益验收套餐' });
  await expect(plan).toContainText('批量修图每批最多 3 张');
  await expect(plan).toContainText('视频生成未开放');
  await plan.getByRole('button', { name: '编辑套餐' }).click();
  const saved = manager.getByRole('dialog', { name: '编辑套餐 · 批量权益验收套餐' });
  await expect(saved.getByLabel('每批最多张数')).toHaveValue('3');
  await expect(saved.getByRole('switch', { name: '视频功能' })).not.toBeChecked();
  await user.goto(web + '/pricing');
  const listed = user.getByRole('article', { name: '批量权益验收套餐' });
  await expect(listed).toContainText('批量修图每批最多 3 张');
  await expect(listed).not.toContainText('视频生成');

  await choose(manager, '批量修图', '关闭批量修图');
  await saved.getByRole('switch', { name: '视频功能' }).click();
  await saved.getByRole('button', { name: '保存套餐' }).click();
  await expect(saved).toBeHidden();
  await expect(plan).toContainText('批量修图未开放');
  await user.reload();
  await expect(listed).toContainText('开放视频生成');
  await expect(listed).not.toContainText('批量修图');
});
