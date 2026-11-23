import { test, expect, type Page } from '@playwright/test';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fixturePassword } from '../support/constants';
import { fixturePng } from '../support/upstream';

test('后台技能直接保存和覆盖、任务计划、用户技能选择和素材库在桌面和窄屏可用', async ({
  browser,
}, info) => {
  test.setTimeout(120000);
  const server = fork(resolve(__dirname, '../support/agent-proposals-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const contexts = [] as Awaited<ReturnType<typeof browser.newContext>>[];
  server.stderr?.on('data', (chunk: Buffer) => process.stderr.write(chunk));
  try {
    const port = await new Promise<number>((done, reject) => {
      const timer = setTimeout(() => reject(new Error('隔离Agent服务启动超时')), 60000);
      server.once('error', reject);
      server.once('message', (raw: { port?: number }) => {
        clearTimeout(timer);
        if (raw.port) done(raw.port);
        else reject(new Error('服务启动失败'));
      });
    });
    const api = 'http://127.0.0.1:' + port;
    async function pageFor() {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      contexts.push(context);
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url()),
          headers = { ...route.request().headers() };
        if (url.port === '3001') headers['x-hotel-client'] = 'admin';
        const response = await route.fetch({
          url: api + url.pathname.replace(/\/events$/, '') + url.search,
          headers,
        });
        if (url.pathname.endsWith('/events')) {
          const data = await response.json();
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: `retry: 300\nid: ${data.revision}\nevent: state\ndata: ${JSON.stringify(data)}\n\n`,
          });
        } else await route.fulfill({ response });
      });
      return context.newPage();
    }
    async function login(page: Page, origin: string) {
      await page.goto(origin + '/login');
      await page.getByLabel('用户名或邮箱').fill('proposal_browser');
      await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
      await page
        .getByRole('button', { name: origin.endsWith('3001') ? '登录后台' : '登录', exact: true })
        .click();
      if (origin.endsWith('3001'))
        await expect(page.getByRole('button', { name: '登录后台', exact: true })).not.toBeVisible();
      else await expect(page).not.toHaveURL(/\/login/);
    }
    const manager = await pageFor();
    await login(manager, 'http://127.0.0.1:3001');
    await manager.goto('http://127.0.0.1:3001/#agent');
    await manager.getByRole('tab', { name: '技能管理', exact: true }).click();
    const skillMarkdown =
      '---\ncode: browser-garden\nname: 庭院推广技能\ndescription: 围绕真实庭院卖点完成推广。\ncategory: 内容创作\ntools: []\n---\n\n先核对事实，再交付简短文案。';
    await manager.getByLabel('导入技能文件', { exact: true }).setInputFiles({
      name: '庭院文案.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(skillMarkdown, 'utf8'),
    });
    const drawer = manager.getByRole('dialog', { name: '新增技能', exact: true });
    await expect(drawer.getByLabel('技能 Markdown', { exact: true })).toHaveValue(skillMarkdown);
    await drawer.getByRole('button', { name: '校验与预览' }).click();
    await expect(drawer.getByText(/共 \d+ 字符/)).toBeVisible();
    await drawer.getByRole('button', { name: '保存技能', exact: true }).click();
    await expect(drawer).not.toBeVisible();
    await expect(manager.getByRole('columnheader', { name: '当前版本' })).toHaveCount(0);
    const enableGarden = manager.getByRole('switch', { name: '启用技能「庭院推广技能」' });
    await expect(enableGarden).not.toBeChecked();
    await enableGarden.click();
    await expect(enableGarden).toBeChecked();
    await manager
      .getByRole('row')
      .filter({ hasText: 'browser-garden' })
      .getByRole('button', { name: '编辑', exact: true })
      .click();
    const edit = manager.getByRole('dialog', { name: '编辑技能 · 庭院推广技能', exact: true });
    await edit
      .getByLabel('技能 Markdown', { exact: true })
      .fill(skillMarkdown.replace('先核对事实，再交付简短文案。', '修改后的方法：保留真实卖点。'));
    await edit.getByRole('button', { name: '保存技能', exact: true }).click();
    await expect(edit).not.toBeVisible();
    await manager
      .getByRole('row')
      .filter({ hasText: 'browser-garden' })
      .getByRole('button', { name: '编辑', exact: true })
      .click();
    await expect(edit.getByText('发布历史', { exact: true })).toHaveCount(0);
    await expect(edit.getByLabel('技能 Markdown', { exact: true })).toHaveValue(
      /修改后的方法：保留真实卖点。/,
    );
    await edit.getByRole('button', { name: '关闭', exact: true }).last().click();
    await expect(edit).not.toBeVisible();
    await manager.screenshot({ path: info.outputPath('skills-desktop.png'), fullPage: true });
    await manager.setViewportSize({ width: 390, height: 844 });
    await expect(manager.getByRole('button', { name: '新增技能', exact: true })).toBeVisible();
    const mobileSkillRow = manager.getByRole('row').filter({ hasText: 'browser-garden' });
    expect((await mobileSkillRow.boundingBox())!.height).toBeLessThan(100);
    await manager.screenshot({ path: info.outputPath('skills-mobile.png'), fullPage: true });

    await manager.getByLabel('导入技能文件', { exact: true }).setInputFiles({
      name: '更新庭院文案.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        skillMarkdown.replace('先核对事实，再交付简短文案。', '再次导入的当前内容。'),
      ),
    });
    await manager.getByRole('button', { name: '更新已有技能', exact: true }).click();
    await manager
      .getByRole('dialog', { name: '编辑技能 · 庭院推广技能', exact: true })
      .getByRole('button', { name: '保存技能', exact: true })
      .click();
    await expect(manager.getByRole('dialog')).not.toBeVisible();
    const autoPermission = manager.getByRole('switch', { name: '允许自动选用「庭院推广技能」' });
    await autoPermission.click();
    await expect(autoPermission).toBeChecked();
    await manager.getByLabel('导入技能文件', { exact: true }).setInputFiles({
      name: '庭院文案润色.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        skillMarkdown
          .replace('browser-garden', 'browser-polish')
          .replace('庭院推广技能', '庭院文案润色') +
          '\n\n' +
          '保持自然，保留原意。\n'.repeat(2400),
        'utf8',
      ),
    });
    await expect(drawer.getByLabel('文件名', { exact: true })).toHaveValue('庭院文案润色.md');
    await drawer.getByRole('button', { name: '保存技能', exact: true }).click();
    await expect(drawer).not.toBeVisible();
    const enablePolish = manager.getByRole('switch', { name: '启用技能「庭院文案润色」' });
    await enablePolish.click();
    await expect(enablePolish).toBeChecked();
    const polishPermission = manager.getByRole('switch', { name: '允许自动选用「庭院文案润色」' });
    await polishPermission.click();
    await expect(polishPermission).toBeChecked();

    const user = await pageFor();
    await login(user, 'http://127.0.0.1:3000');
    await user.goto('http://127.0.0.1:3000/dashboard/agent');
    const sendRpc = async (type: string) => {
      const token = randomUUID();
      await new Promise<void>((done, reject) => {
        const timer = setTimeout(() => reject(new Error('场景准备超时')), 10000);
        const receive = (m: { token?: string }) => {
          if (m.token === token) {
            clearTimeout(timer);
            server.off('message', receive);
            done();
          }
        };
        server.on('message', receive);
        server.send({ type, token });
      });
    };
    const autoSkills = user.getByRole('button', { name: '技能 · 自动选用', exact: true });
    await autoSkills.click();
    const skillSelector = user.getByRole('dialog', { name: '技能选择', exact: true });
    const skillMode = skillSelector.getByRole('radiogroup', { name: '使用方式', exact: true });
    await expect(skillMode.getByRole('radio', { name: '自动选用', exact: true })).toBeChecked();
    await skillMode.getByRole('radio', { name: '手动选择', exact: true }).click();
    await expect(skillMode.getByRole('radio', { name: '手动选择', exact: true })).toBeChecked();
    await expect(skillSelector.getByRole('checkbox', { name: '庭院推广技能' })).not.toBeChecked();
    const firstSkillCard = skillSelector.locator('.agent-skill-card').first();
    const nativeCheckBox = await firstSkillCard.locator('.agent-skill-native-check').boundingBox();
    expect(nativeCheckBox?.height ?? 0).toBeLessThanOrEqual(24);
    const cardBox = await firstSkillCard.boundingBox();
    const titleBox = await firstSkillCard.locator('.agent-skill-card-title').boundingBox();
    const descBox = await firstSkillCard.locator('.agent-skill-card-desc').boundingBox();
    expect(cardBox).not.toBeNull();
    expect(titleBox).not.toBeNull();
    expect(descBox).not.toBeNull();
    expect(descBox!.x - cardBox!.x).toBeGreaterThanOrEqual(36);
    expect(cardBox!.x + cardBox!.width - (descBox!.x + descBox!.width)).toBeGreaterThanOrEqual(12);
    expect(cardBox!.y + cardBox!.height - (descBox!.y + descBox!.height)).toBeGreaterThanOrEqual(
      10,
    );
    expect(descBox!.y - (titleBox!.y + titleBox!.height)).toBeLessThanOrEqual(20);
    const descStyle = await firstSkillCard.locator('.agent-skill-card-desc').evaluate((el) => {
      const style = getComputedStyle(el);
      return { fontSize: style.fontSize, color: style.color };
    });
    expect(descStyle).toEqual({ fontSize: '13px', color: 'rgb(91, 92, 85)' });
    await skillSelector.getByRole('checkbox', { name: '庭院推广技能' }).check();
    await expect(user.getByRole('button', { name: /技能 · 已启用 1 项/ })).toBeAttached();
    await user.screenshot({
      path: info.outputPath('skills-user-desktop.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await skillSelector.getByRole('checkbox', { name: '庭院文案润色' }).check();
    await expect(user.getByRole('button', { name: /技能 · 已启用 2 项/ })).toBeAttached();
    await user.keyboard.press('Escape');
    await user.reload();
    await expect(autoSkills).toBeVisible();
    await sendRpc('capabilities');
    await user.getByLabel('创作需求', { exact: true }).fill('写一条庭院推广朋友圈，只要文案');
    const submission = user.waitForRequest(
      (request) => request.url().endsWith('/api/v1/agent/tasks') && request.method() === 'POST',
    );
    await user.getByRole('button', { name: '开始创作', exact: true }).click();
    const body = (await submission).postDataJSON();
    expect(body).toMatchObject({ skillMode: 'auto' });
    expect(body).not.toHaveProperty('skillIds');
    const taskStatus = user.locator('.agent-task-status');
    const taskStatusTimeout = { timeout: 20_000 };
    await expect(taskStatus).toHaveAttribute('data-status', 'SUCCEEDED', taskStatusTimeout);
    await expect(user.getByText('庭院小憩，让这个周末慢下来。', { exact: true })).toBeVisible();
    await expect(user.locator('.agent-task-plan')).toContainText('1/1 已完成');
    const outcomeSummary = user.locator('.agent-outcome-summary');
    await expect(outcomeSummary).toBeVisible();
    const outcomeAfterTurns = await user.evaluate(() => {
      const turns = document.querySelectorAll('.agent-turn');
      const lastTurn = turns[turns.length - 1];
      const summary = document.querySelector('.agent-outcome-summary');
      if (!lastTurn || !summary) return false;
      return Boolean(lastTurn.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(outcomeAfterTurns).toBe(true);
    await expect(user.getByText('本轮技能：', { exact: false })).toHaveCount(0);
    const feedback = user.getByRole('region', { name: '任务反馈', exact: true });
    await expect(feedback).toBeVisible();
    await expect(user.locator('.agent-results-trigger')).toContainText('1');
    await expect(outcomeSummary).toContainText('成果 1 项');
    const openOutcomeStudioBtn = outcomeSummary.getByRole('button', {
      name: '打开成果工作台',
      exact: true,
    });
    const continueOutcomeBtn = outcomeSummary.getByRole('button', {
      name: '继续优化',
      exact: true,
    });
    await expect(openOutcomeStudioBtn).toBeVisible();
    await expect(continueOutcomeBtn).toBeVisible();
    const openOutcomeBox = await openOutcomeStudioBtn.boundingBox();
    const continueOutcomeBox = await continueOutcomeBtn.boundingBox();
    expect(openOutcomeBox).not.toBeNull();
    expect(continueOutcomeBox).not.toBeNull();
    expect(Math.abs(openOutcomeBox!.height - continueOutcomeBox!.height)).toBeLessThanOrEqual(1);
    await outcomeSummary.scrollIntoViewIfNeeded();
    await user.screenshot({
      path: info.outputPath('outcome-summary-desktop.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await openOutcomeStudioBtn.click();
    await expect(user.locator('.agent-preview')).toBeVisible();
    await expect(user.getByRole('tab', { name: /方案文档/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await openOutcomeStudioBtn.click();
    await expect(user.locator('.agent-preview')).toBeVisible();
    await user.getByRole('button', { name: '收起成果', exact: true }).click();
    await expect(user.locator('.agent-preview')).toHaveCount(0);
    await user.locator('.agent-execution summary').click();
    const loaded = user.getByText('已加载「庭院推广技能」、「庭院文案润色」', { exact: true });
    await expect(loaded).toBeVisible();
    await expect(user.locator('.agent-steps')).toContainText('进展 0/1');
    await expect(user.locator('.agent-steps')).toContainText('全部交付已完成');
    await expect(user.locator('.agent-steps')).not.toContainText('整理需求');
    await user.getByRole('button', { name: '在工作台展开', exact: true }).click();
    await expect(user.locator('.agent-preview')).toBeVisible();
    await expect(user.getByRole('tab', { name: /方案文档/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(user.locator('.agent-doc-paper')).toContainText('庭院小憩，让这个周末慢下来。');
    await user.getByRole('button', { name: '收起成果', exact: true }).click();
    await expect(user.locator('.agent-preview')).toHaveCount(0);
    await expect(user.getByRole('button', { name: '保存为经验', exact: true })).toHaveCount(0);
    await expect(user.getByRole('button', { name: '已保存经验', exact: true })).toHaveCount(0);
    await user.setViewportSize({ width: 390, height: 844 });
    await expect(loaded).toBeVisible();
    await autoSkills.click();
    const skillsMobile = user.getByRole('dialog', { name: '技能选择', exact: true });
    await expect
      .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await skillsMobile
      .getByRole('radiogroup', { name: '使用方式', exact: true })
      .getByRole('radio', { name: '手动选择', exact: true })
      .click();
    await expect(skillsMobile.getByRole('checkbox', { name: '庭院推广技能' })).toBeChecked();
    await expect(skillsMobile.getByRole('checkbox', { name: '庭院文案润色' })).toBeChecked();
    await user.screenshot({
      path: info.outputPath('skills-user-mobile.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await skillsMobile.getByRole('checkbox', { name: '庭院推广技能' }).uncheck();
    await expect(user.getByRole('button', { name: /技能 · 已启用 1 项/ })).toBeAttached();
    await skillsMobile.getByRole('checkbox', { name: '庭院文案润色' }).uncheck();
    await expect(user.getByRole('button', { name: /技能 · 已启用 0 项/ })).toBeAttached();
    await user.keyboard.press('Escape');
    await expect(skillsMobile).toBeHidden();
    const skillRow = manager.getByRole('row').filter({ hasText: 'browser-garden' });
    await skillRow.getByRole('button', { name: '永久删除', exact: true }).click();
    await expect(manager.getByText('已永久删除「庭院推广技能」')).toBeVisible();
    await expect(skillRow).toHaveCount(0);
    await expect(user.getByText('庭院小憩，让这个周末慢下来。', { exact: true })).toBeVisible();
    await user.getByRole('button', { name: '新建对话', exact: true }).click();
    await expect(user).toHaveURL('http://127.0.0.1:3000/dashboard/agent');
    const composer = user.getByLabel('创作需求', { exact: true });
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue('');
    await sendRpc('clarify');
    const prompt = '帮我制定小红书亲子房推广方案';
    await composer.fill(prompt);
    await expect(composer).toHaveValue(prompt);
    const start = user.getByRole('button', { name: '开始创作', exact: true });
    await expect(start).toBeEnabled();
    const [created] = await Promise.all([
      user.waitForResponse(
        (response) =>
          response.url().endsWith('/api/v1/agent/tasks') && response.request().method() === 'POST',
      ),
      start.click(),
    ]);
    expect(created.status(), await created.text()).toBe(201);
    expect(created.request().postDataJSON()).toMatchObject({ message: prompt, skillIds: [] });
    await expect(taskStatus).toHaveAttribute('data-status', 'WAITING_INPUT', taskStatusTimeout);
    const clarify = user.getByRole('region', { name: '快捷补充前提', exact: true });
    await expect(clarify).toBeVisible();
    await expect(feedback).toHaveCount(0);
    await clarify.getByRole('button', { name: '一键填入回复模板', exact: true }).click();
    await expect(composer).toHaveValue(/1\. 含早餐：/);
    await expect(composer).toHaveValue(/2\. 有效期与限制：/);
    await user.goto('http://127.0.0.1:3000/dashboard/materials');
    await user.locator('input[type=file]').setInputFiles({
      name: 'garden.png',
      mimeType: 'image/png',
      buffer: Buffer.from(fixturePng, 'base64'),
    });
    await user.screenshot({ path: info.outputPath('materials-mobile.png'), fullPage: true });
  } finally {
    await Promise.allSettled(contexts.map((c) => c.close()));
    server.send({ type: 'close' });
    await new Promise<void>((done) => {
      server.once('exit', () => done());
      setTimeout(() => {
        server.kill();
        done();
      }, 5000).unref();
    });
  }
});
