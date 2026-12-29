import { readApi } from '../support/read-api';
import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';
import { fixturePassword } from '../support/constants';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { storageSize } from '../../packages/contracts/src/materials';
import {
  batchRetouchLabel,
  DEFAULT_PLAN_BENEFITS,
  videoFeatureLabel,
  type BillingSummary,
} from '../../packages/contracts/src/billing';
import { toBeijingInputValue } from '../../apps/admin/src/shared/format';

test.describe.configure({ mode: 'serial', retries: 0 });
const web = 'http://127.0.0.1:3000';
const admin = 'http://127.0.0.1:3001';
async function setGlobalModels(
  page: Page,
  values: { textModelId?: string | null; imageModelId?: string | null },
) {
  const current = await (
    await readApi(page.request, admin + '/api/v1/admin/generation-settings')
  ).json();
  const csrf = (await (await readApi(page.request, admin + '/api/v1/auth/csrf')).json()).csrfToken;
  const response = await page.request.patch(admin + '/api/v1/admin/generation-settings', {
    headers: { Origin: admin, 'x-csrf-token': csrf },
    data: {
      revision: current.revision,
      textModelId: current.textModelId,
      imageModelId: current.imageModelId,
      ...values,
    },
  });
  expect(response.status(), await response.text()).toBe(200);
}
async function personalPost(page: Page, endpoint: string, data: object) {
  const csrf = (await (await readApi(page.request, web + '/api/v1/auth/csrf')).json()).csrfToken;
  const response = await page.request.post(web + '/api/v1' + endpoint, {
    headers: { Origin: web, 'x-csrf-token': csrf },
    data,
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response;
}
async function createText(page: Page, prompt: string, materialIds: string[] = []) {
  const created = await (
    await personalPost(page, '/generations', {
      kind: 'text',
      prompt,
      materialIds,
      idempotencyKey: crypto.randomUUID(),
    })
  ).json();
  await personalPost(page, '/generations/' + created.id + '/stream', {});
  return (await readApi(page.request, web + '/api/v1/generations/' + created.id)).json();
}
let adminState: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;
let billingAdminState: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;
async function expectTextFocus(field: Locator) {
  await field.focus();
  await expect(field).toBeFocused();
  await expect(field).toHaveCSS('outline-style', 'none');
  await expect(field).toHaveCSS('box-shadow', 'none');
}
async function waitForDialogMotion(dialog: Locator) {
  // AntD's paused opening frame can appear stable before the zoom animation starts.
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveClass(/\bant-zoom-(?:appear|enter)(?:-start|-active)?\b/);
}
async function selectModelPriceTab(page: Page, modelName: string) {
  const dialog = page.getByRole('dialog', { name: `路由与价格 · ${modelName}`, exact: true });
  await waitForDialogMotion(dialog);
  const prices = dialog.getByRole('tab', { name: '积分价格', exact: true });
  await prices.click();
  await expect(prices).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('tabpanel', { name: '积分价格', exact: true })).toBeVisible();
}
async function closePaymentResult(dialog: Locator) {
  await waitForDialogMotion(dialog);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog).toBeHidden();
}
async function uploadWithVisibleProgress(
  page: Page,
  start: () => Promise<void>,
  inspect: () => Promise<void>,
) {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Hold the real CSRF request to verify feedback begins before the upload connection is ready.
  await page.route(
    '**/api/v1/auth/csrf',
    async (route) => {
      await ready;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await start();
    await expect(page.getByRole('progressbar', { name: '图片上传进度' })).toBeVisible();
    await expect(page.getByRole('progressbar', { name: '图片上传进度' })).toHaveAttribute(
      'value',
      '0',
    );
    await inspect();
  } finally {
    release();
  }
  await expect(page.getByRole('progressbar', { name: '图片上传进度' })).toBeHidden({
    timeout: 20_000,
  });
}
async function expectAssistant(page: Page, username: string) {
  await expect(page).toHaveURL(`${web}/dashboard/agent`);
  await expect(
    page.locator('.agent-welcome').getByText(`你好，${username}`, { exact: true }),
  ).toBeVisible();
}
async function skipSetup(page: Page) {
  const setup = page.getByRole('dialog', { name: '酒店资料与偏好' });
  await setup.getByRole('button', { name: '先开始聊天', exact: true }).click();
  await expect(setup).toBeHidden();
}
async function register(page: Page, username: string, destination: 'agent' | 'billing' = 'agent') {
  await page.goto(`${web}/register`);
  await page.getByLabel('用户名', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  const registered = page.waitForResponse(
    (response) =>
      response.url() === `${web}/api/v1/auth/register` && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '注册并进入控制台' }).click();
  const response = await registered;
  expect(response.status(), await response.text()).toBe(201);
  if (destination === 'billing') await expect(page).toHaveURL(`${web}/dashboard/billing`);
  else await expectAssistant(page, username);
}
async function login(page: Page, identifier: string) {
  await page.goto(`${web}/login`);
  await page.getByLabel('邮箱或用户名').fill(identifier);
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录', exact: true }).click();
}
async function logout(page: Page) {
  const isAdmin = new URL(page.url()).origin === admin;
  const response = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/v1/auth/logout' &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  expect((await response).ok()).toBe(true);
  // 等待服务端会话吊销和登录界面就绪，再导航或切换账号。
  await expect(page.getByLabel(isAdmin ? '用户名或邮箱' : '邮箱或用户名')).toBeVisible();
}
async function mailCode(page: Page, email: string) {
  const inbox = (await (await readApi(page.request, 'http://127.0.0.1:43401')).json()) as {
    messages: { to: string; text: string }[];
  };
  const code = inbox.messages
    .filter((m) => m.to === email && /\b\d{6}\b/.test(m.text))
    .at(-1)
    ?.text.match(/\b\d{6}\b/)?.[0];
  expect(code).toBeTruthy();
  return code!;
}
async function recoveryCode(page: Page, email: string) {
  let code = '';
  await expect
    .poll(async () => {
      const inbox = (await (await readApi(page.request, 'http://127.0.0.1:43401')).json()) as {
        messages: { to: string; text: string }[];
      };
      code =
        inbox.messages
          .filter((m) => m.to === email && m.text.includes('找回密码验证码'))
          .at(-1)
          ?.text.match(/\b\d{6}\b/)?.[0] ?? '';
      return code;
    })
    .toMatch(/^\d{6}$/);
  return code;
}

test('网页初始化创建首位管理员，默认用户名密码注册登录及后台隔离', async ({ page }, testInfo) => {
  await page.goto(web);
  await expect(page.locator('.hero').getByRole('link', { name: '初始化智宿AI' })).toBeVisible();
  await page.goto(`${web}/register`);
  await expect(page.getByRole('heading', { name: '欢迎使用智宿AI' })).toBeVisible();
  await expect(page.getByLabel('一次性安装码')).toHaveCount(0);
  await page.getByLabel('用户名', { exact: true }).fill('platform_admin');
  await expectTextFocus(page.getByLabel('用户名', { exact: true }));
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '创建管理员并进入控制台' }).click();
  await expectAssistant(page, 'platform_admin');
  await skipSetup(page);
  await page.getByRole('button', { name: '管理后台', exact: true }).click();
  await expect(page).toHaveURL(admin + '/');
  await expect(page.getByRole('heading', { name: '运营总览', exact: true })).toBeVisible();
  await page.goto(`${web}/dashboard/agent`);
  await expectAssistant(page, 'platform_admin');
  await logout(page);
  // Keep the real registration pending beyond the default 5 s UI assertion budget.
  let registrationRequests = 0;
  await page.route(`${web}/api/v1/auth/register`, async (route) => {
    registrationRequests++;
    const response = await route.fetch();
    await expect(page.getByRole('button', { name: '处理中…', exact: true })).toBeDisabled();
    await new Promise((resolve) => setTimeout(resolve, 5500));
    await route.fulfill({ response });
  });
  await register(page, 'regular_user');
  await skipSetup(page);
  await page.unroute(`${web}/api/v1/auth/register`);
  expect(registrationRequests).toBe(1);
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveCount(0);
  await expect(page.getByText('普通用户', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '管理后台', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('当前工作空间')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '创建酒店' })).toHaveCount(0);
  await page.goto(admin);
  await expect(page.getByText('没有平台管理员权限', { exact: true })).toBeVisible();
  await page.goto(`${web}/dashboard`);
  await expectAssistant(page, 'regular_user');
  await logout(page);
  await login(page, 'REGULAR_USER');
  await expectAssistant(page, 'regular_user');
  await page.screenshot({ path: testInfo.outputPath('account.png'), fullPage: true });
  const nav = page.getByRole('navigation', { name: '控制台导航' });
  await expect(nav.getByRole('link').first()).toHaveText('智能助手');
  await expect(nav.getByRole('link', { name: '智能助手' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: '概览', exact: true })).toHaveCount(0);
  await nav.getByRole('link', { name: '订阅与积分' }).click();
  await expect(page.locator('.billing-plan-name')).toHaveText('尚未订阅');
  await expect(page.getByTestId('available-credits')).toHaveText('0.00');
  await logout(page);
  await page.getByRole('link', { name: '忘记密码？' }).click();
  await expect(page.getByRole('status')).toContainText('平台尚未配置邮件找回');
  await expect(page.getByRole('button', { name: '发送重置验证码' })).toBeDisabled();
});

test('管理员权限与状态调整直接执行，无重复密码输入或确认弹窗', async ({ page }) => {
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await expectTextFocus(page.getByLabel('用户名或邮箱'));
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await expectTextFocus(page.getByLabel('密码', { exact: true }));
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('heading', { name: '运营总览', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: '用户管理', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'regular_user' });
  for (const [button, result] of [
    ['设为平台管理员', '撤销平台管理员'],
    ['撤销平台管理员', '设为平台管理员'],
    ['停用', '启用'],
    ['启用', '停用'],
  ]) {
    await row.getByRole('button', { name: button, exact: true }).click();
    await expect(row.getByRole('button', { name: result, exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('input[autocomplete="current-password"]')).toHaveCount(0);
  }
  adminState = await page.context().storageState();
});

test('后台可独立保存登录方式，首页读取实际配置', async ({ page, browser }) => {
  expect(adminState).toBeDefined();
  await page.context().addCookies(adminState!.cookies);
  await page.goto(admin + '/#auth-management');
  await page.getByRole('tab', { name: '登录方式', exact: true }).click();
  const phoneLogin = page.getByRole('switch', { name: '手机号登录', exact: true });
  const saveLogin = page.getByRole('button', { name: /保存登录方式/ });
  await expect(phoneLogin).not.toBeChecked();

  async function save() {
    const [saved] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/admin/auth/login-methods') &&
          response.request().method() === 'PUT',
      ),
      saveLogin.click(),
    ]);
    expect(saved.status()).toBe(200);
    await expect(page.getByText('登录方式已保存', { exact: true })).toBeVisible();
  }

  const user = await browser.newPage();
  try {
    await phoneLogin.click();
    await save();
    await user.goto(web + '/login');
    await expect(user.getByLabel('手机号或用户名', { exact: true })).toBeVisible();
    await user.getByRole('button', { name: '使用邮箱登录', exact: true }).click();
    await expect(user.getByLabel('邮箱或用户名', { exact: true })).toBeVisible();
  } finally {
    await user.close();
    if ((await phoneLogin.getAttribute('aria-checked')) === 'true') {
      await phoneLogin.click();
      await save();
    }
  }
  await page.getByRole('tab', { name: '注册策略', exact: true }).click();
  await expect(page.getByRole('switch', { name: '手机号注册', exact: true })).not.toBeChecked();
});

test('推广中心在手机上生成海报并无感进入原注册页', async ({ page, browser }) => {
  // 复用已验证的管理员会话，给后续密码找回用例保留真实登录配额。
  expect(adminState).toBeDefined();
  await page.context().addCookies(adminState!.cookies);
  await page.goto(admin);
  await page.getByRole('menuitem', { name: '推广管理', exact: true }).click();
  await page.getByRole('switch', { name: '开放推广中心' }).check();
  await expect(page.getByLabel('二级奖励比例')).toHaveCount(0);
  await expect(page.getByText(/当前版本|规则版本/)).toHaveCount(0);
  await page.getByLabel('一级奖励比例').fill('10');
  await page.getByRole('button', { name: '保存规则' }).click();
  await expect(page.getByText('推广规则已保存，新订单将使用当前规则')).toBeVisible();
  await page.getByLabel('一级奖励比例').fill('20');
  await page.getByRole('button', { name: '刷新规则' }).click();
  await expect(page.getByLabel('一级奖励比例')).toHaveValue('10.00');
  await page.getByRole('tab', { name: '积分账户' }).click();
  await page.getByLabel('用户名', { exact: true }).fill('regular_user');
  await page.getByLabel('扣减积分', { exact: true }).fill('2.50');
  await page.getByLabel('扣减原因', { exact: true }).fill('核对推广测试积分');
  await page.getByRole('button', { name: '扣减积分', exact: true }).click();
  await expect(page.getByText('regular_user 的推广积分已扣减，当前余额 -2.50')).toBeVisible();

  const promoter = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const buyer = await browser.newContext({ viewport: { width: 390, height: 900 } });
  try {
    const sharePage = await promoter.newPage();
    await login(sharePage, 'regular_user');
    await expectAssistant(sharePage, 'regular_user');
    await sharePage.goto(`${web}/dashboard/promotion`);
    await expect(sharePage.getByText('-2.50', { exact: true }).first()).toBeVisible();
    await sharePage.getByRole('button', { name: '推广规则', exact: true }).click();
    const rules = sharePage.getByRole('region', { name: '推广与提现规则' });
    await expect(rules).toContainText('直接邀请奖励');
    await expect(rules).toContainText('当前奖励比例为 10%');
    await expect(rules).not.toContainText(/两级|二级/);
    await sharePage.getByRole('button', { name: '关闭推广规则' }).click();
    await sharePage.getByRole('button', { name: '生成推广海报' }).click();
    await expect(sharePage.getByRole('img', { name: /推广海报/ })).toBeVisible();
    await expect(sharePage.getByRole('link', { name: '保存海报' })).toHaveAttribute(
      'download',
      /png$/,
    );
    expect(
      await sharePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const url = await sharePage.getByRole('textbox', { name: '推广链接' }).inputValue();
    const newPage = await buyer.newPage();
    await newPage.goto(url);
    await expect(newPage).toHaveURL(`${web}/?auth=register#home-access`);
    await expect(newPage.getByRole('heading', { name: '创建你的账号' })).toBeVisible();
    await expect(newPage.getByText(/邀请码|推广人/)).toHaveCount(0);
    const submit = newPage.getByRole('button', { name: '注册并进入控制台' });
    await expect(async () => {
      const retry = newPage.getByRole('button', { name: '重试', exact: true });
      if (await retry.isVisible()) await retry.click();
      await expect(submit).toBeEnabled({ timeout: 1000 });
    }).toPass({ timeout: 12000 });
    await newPage.getByLabel('用户名', { exact: true }).fill('promotion_browser');
    await newPage.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await submit.click();
    await expectAssistant(newPage, 'promotion_browser');
    await sharePage.reload();
    const conversion = sharePage.getByRole('region', { name: '推广转化概览' });
    await expect(conversion).toContainText('注册 1 · 已付费 0');
    await expect(conversion).not.toContainText(/间接推广|二级/);
    await personalPost(sharePage, '/auth/logout', {});
  } finally {
    await buyer.close();
    await promoter.close();
  }
});

test('积分商城现金打款与推广经理专享订阅兑换', async ({ page, browser }) => {
  test.setTimeout(60000);
  expect(adminState).toBeDefined();
  await page.context().addCookies(adminState!.cookies);
  await page.goto(admin);
  await page.getByRole('menuitem', { name: '推广管理', exact: true }).click();
  await page.getByRole('tab', { name: '商城商品' }).click();
  await page.getByRole('button', { name: '新增商品' }).click();
  const editor = page.getByRole('dialog', { name: '新增商城商品' });
  await editor.getByLabel('商品名').fill('浏览器现金奖励');
  await editor.getByLabel('所需积分').fill('7.50');
  await editor.getByLabel('现金金额（元）').fill('1.25');
  await editor.getByLabel('商品图', { exact: true }).setInputFiles({
    name: 'cash-reward.png',
    mimeType: 'image/png',
    buffer: await sharp({
      create: { width: 200, height: 160, channels: 3, background: '#6a8273' },
    })
      .png()
      .toBuffer(),
  });
  await editor.getByRole('switch', { name: '上架' }).check();
  await editor.getByRole('button', { name: '保存商品' }).click();
  await expect(page.getByRole('row', { name: /浏览器现金奖励/ })).toContainText('已上架');

  async function adminWrite(path: string, data: object, method = 'POST') {
    const csrf = (await (await readApi(page.request, admin + '/api/v1/auth/csrf')).json())
      .csrfToken;
    const response = await page.request.fetch(admin + '/api/v1' + path, {
      method,
      data,
      headers: { Origin: admin, 'x-csrf-token': csrf },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }

  const { revision, enabled, directBps, manualEnabled, holdHours } = await (
    await readApi(page.request, admin + '/api/v1/admin/promotion')
  ).json();
  const previousRules = { revision, enabled, directBps, manualEnabled, holdHours };
  const activeRules = await adminWrite(
    '/admin/promotion',
    {
      ...previousRules,
      enabled: true,
      directBps: 1000,
      holdHours: 0,
      manualEnabled: true,
    },
    'PATCH',
  );
  const billing = {
    name: '商城积分测试套餐',
    priceMinor: '10000',
    periodCredits: '100.00',
    enabled: true,
  };
  const plans = await adminWrite('/admin/billing/plans', { ...billing, code: 'mall_browser_plan' });
  const plan = plans.find((item: { code: string }) => item.code === 'mall_browser_plan');
  const customer = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const referred = await browser.newContext();
  try {
    const userPage = await customer.newPage();
    await register(userPage, 'mall_browser_user');
    const poster = await (await personalPost(userPage, '/promotion/poster', {})).json();
    const buyerPage = await referred.newPage();
    await buyerPage.goto(poster.url);
    await register(buyerPage, 'mall_browser_buyer');
    const order = await (
      await personalPost(buyerPage, '/billing/orders', {
        planId: plan.id,
        planRevision: plan.revision,
        idempotencyKey: 'mall_browser_order',
        acceptBillingRules: true,
      })
    ).json();
    await adminWrite('/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '10000',
      reason: '隔离测试确认收款',
    });
    await expect
      .poll(
        async () =>
          (await (await readApi(userPage.request, web + '/api/v1/promotion')).json()).balance,
      )
      .toBe('10.00');

    await userPage.goto(web + '/dashboard/promotion');
    await userPage.getByRole('button', { name: '积分商城', exact: true }).click();
    const item = userPage.getByRole('listitem').filter({ hasText: '浏览器现金奖励' });
    await expect(item.getByText('¥1.25')).toBeVisible();
    await expect
      .poll(async () => item.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await item.getByRole('button', { name: '兑换', exact: true }).click();
    const account = 'browser-reward@example.test';
    await userPage.getByLabel('支付宝收款账号').fill(account);
    await userPage.getByRole('button', { name: '提交兑换' }).click();
    await expect(userPage.getByText('兑换已提交，等待管理员审核。')).toBeVisible();
    await expect(userPage.getByText('待审核', { exact: true })).toBeVisible();
    await expect(userPage.getByText(account, { exact: true })).toHaveCount(0);

    await page.getByRole('tab', { name: '兑换审核' }).click();
    await page
      .getByRole('row', { name: /mall_browser_user/ })
      .getByRole('button', { name: '详情' })
      .click();
    const drawer = page.getByRole('dialog', { name: '兑换详情' });
    await expect(drawer.getByText(account, { exact: true })).toHaveCount(0);
    await drawer.getByRole('button', { name: '审核通过', exact: true }).click();
    await drawer.getByRole('button', { name: '领取打款', exact: true }).click();
    await drawer.getByRole('button', { name: '查看完整账号' }).click();
    await expect(drawer.getByText(account, { exact: true })).toBeVisible();
    await drawer.getByLabel('支付宝交易流水号').fill('2026112311223344');
    await drawer.getByLabel('实付金额（元）').fill('1.25');
    await drawer.getByRole('button', { name: '确认已打款' }).click();
    await expect(drawer.getByText('已打款', { exact: true })).toBeVisible();
    await expect(drawer.getByText(account, { exact: true })).toHaveCount(0);

    await userPage.getByRole('button', { name: '刷新进度' }).click();
    await expect(userPage.getByText('已打款', { exact: true })).toBeVisible();
    await expect(userPage.getByText('支付宝 ••••est')).toBeVisible();
    expect(
      await userPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await userPage.getByRole('button', { name: '推广概览' }).click();
    await expect(userPage.getByText('2.50', { exact: true })).toBeVisible();
    await expect(userPage.getByText('商城兑换', { exact: true })).toBeVisible();

    await drawer.getByRole('button', { name: '关闭抽屉' }).click();
    await page.getByRole('menuitem', { name: '用户管理', exact: true }).click();
    await page.getByRole('button', { name: '用户组', exact: true }).click();
    await page
      .getByRole('row', { name: /推广经理/ })
      .getByRole('button', { name: '管理成员' })
      .click();
    const members = page.getByRole('dialog', { name: '推广经理 · 成员' });
    await members.getByLabel('添加成员').fill('mall_browser_user');
    await members.getByRole('button', { name: '加入用户组' }).click();
    await expect(members.getByRole('row', { name: /mall_browser_user/ })).toBeVisible();
    await members.getByRole('button', { name: '关闭抽屉' }).click();

    await page.getByRole('menuitem', { name: '推广管理', exact: true }).click();
    await page.getByRole('tab', { name: '商城商品' }).click();
    await page.getByRole('button', { name: '新增商品' }).click();
    const subscription = page.getByRole('dialog', { name: '新增商城商品' });
    await subscription.getByLabel('商品名').fill('浏览器专享订阅');
    await subscription.getByLabel('所需积分').fill('2.00');
    await subscription.getByLabel('商品类型').click();
    await page.getByText('平台订阅', { exact: true }).click();
    await subscription.getByLabel('正式套餐').click();
    await page.getByText(billing.name, { exact: true }).click();
    await subscription.getByLabel('可见范围').click();
    await page.getByText('指定用户组', { exact: true }).click();
    await subscription.getByLabel('可见用户组').click();
    await page.getByText('推广经理', { exact: true }).click();
    await subscription.getByLabel('商品名').click();
    await subscription.getByLabel('商品图', { exact: true }).setInputFiles({
      name: 'subscription-reward.png',
      mimeType: 'image/png',
      buffer: await sharp({
        create: { width: 200, height: 160, channels: 3, background: '#697c89' },
      })
        .png()
        .toBuffer(),
    });
    await subscription.getByRole('switch', { name: '上架' }).check();
    await subscription.getByRole('button', { name: '保存商品' }).click();
    await expect(page.getByRole('row', { name: /浏览器专享订阅/ })).toContainText('推广经理');

    await buyerPage.goto(web + '/dashboard/promotion');
    await buyerPage.getByRole('button', { name: '积分商城', exact: true }).click();
    await expect(buyerPage.getByRole('heading', { name: '浏览器现金奖励' })).toBeVisible();
    await expect(buyerPage.getByRole('heading', { name: '浏览器专享订阅' })).toHaveCount(0);

    await userPage.getByRole('button', { name: '积分商城', exact: true }).click();
    const offer = userPage.getByRole('listitem').filter({ hasText: '浏览器专享订阅' });
    await expect(offer.getByText(billing.name + ' · 30 天')).toBeVisible();
    await offer.getByRole('button', { name: '兑换', exact: true }).click();
    const quote = userPage.getByRole('dialog', { name: '兑换 浏览器专享订阅' });
    await expect(quote.getByText('兑换成功后立即生效。')).toBeVisible();
    await expect(quote.getByText(/素材库容量/)).toBeVisible();
    await expect(quote.getByLabel('支付宝收款账号')).toHaveCount(0);
    await quote.getByRole('button', { name: '确认兑换' }).click();
    await expect(userPage.getByText('订阅兑换成功，套餐已开通。')).toBeVisible();
    await expect(userPage.getByText('浏览器专享订阅', { exact: true })).toBeVisible();
    await userPage.goto(web + '/dashboard/billing');
    await expect(userPage.getByText('推广积分兑换', { exact: true }).first()).toBeVisible();
  } finally {
    await customer.close();
    await referred.close();
    await adminWrite(
      '/admin/promotion',
      { ...previousRules, revision: activeRules.revision },
      'PATCH',
    );
    await adminWrite(
      '/admin/billing/plans/' + plan.id,
      {
        ...billing,
        enabled: false,
        expectedRevision: plan.revision,
      },
      'PATCH',
    );
  }
});

test('系统公告从后台发布到控制台，可经智能助手侧栏进入公告列表阅读', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '系统公告' }).click();
  await page.getByRole('button', { name: '新建公告' }).click();
  const dialog = page.getByRole('dialog', { name: '新建公告' });
  await dialog.getByLabel('标题').fill('平台公告浏览器验证');
  const richText = dialog.getByRole('textbox', { name: '正文', exact: true });
  await richText.fill('平台通知已发布。');
  await richText.press('ControlOrMeta+a');
  await dialog.getByRole('button', { name: '加粗', exact: true }).click();
  await expect(richText.locator('strong')).toHaveText('平台通知已发布。');
  await dialog.getByRole('combobox', { name: '段落样式', exact: true }).press('ArrowDown');
  await page.getByRole('option', { name: '二级标题', exact: true }).click();
  await expect(richText.locator('h2')).toHaveText('平台通知已发布。');
  await dialog.getByLabel('文字颜色', { exact: true }).fill('#2563eb');
  // Keep the initial zoom frame stable long enough to expose clicks before motion completes.
  const slowLinkModalMotion = await page.addStyleTag({
    content:
      '.ant-modal.ant-zoom-appear, .ant-modal.ant-zoom-enter { animation-delay: 200ms !important; animation-duration: 800ms !important; }',
  });
  await dialog.getByRole('button', { name: '链接', exact: true }).click();
  const linkDialog = page.getByRole('dialog', { name: '设置链接', exact: true });
  await waitForDialogMotion(linkDialog);
  await linkDialog.getByLabel('链接地址', { exact: true }).fill('https://example.com/announcement');
  // A slower pointer release must not land on a button that is still moving.
  await linkDialog.getByRole('button', { name: '应用链接', exact: true }).click({ delay: 300 });
  await expect(linkDialog).toBeHidden();
  await expect(richText.locator('a')).toHaveAttribute('href', 'https://example.com/announcement');
  await slowLinkModalMotion.evaluate((element) => {
    element.parentNode?.removeChild(element);
  });
  await richText.press('End');
  await richText.press('Enter');
  const systemPng = await sharp({
    create: { width: 900, height: 600, channels: 3, background: '#e6ded5' },
  })
    .png()
    .toBuffer();
  let releaseArticleUpload!: () => void;
  const articleUploadHold = new Promise<void>((resolve) => {
    releaseArticleUpload = resolve;
  });
  await page.route(
    '**/api/v1/admin/announcements/assets',
    async (route) => {
      await articleUploadHold;
      await route.continue();
    },
    { times: 1 },
  );
  const articleUploading = page.waitForRequest('**/api/v1/admin/announcements/assets');
  await richText.evaluate((element, encoded) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(
        [Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))],
        'system-announcement.png',
        { type: 'image/png' },
      ),
    );
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, systemPng.toString('base64'));
  try {
    await articleUploading;
    await expect(dialog.getByRole('button', { name: '保存草稿', exact: true })).toBeDisabled();
    await expect(richText).toHaveAttribute('contenteditable', 'false');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
  } finally {
    releaseArticleUpload();
  }
  await expect(richText.locator('img')).toHaveCount(1);
  await richText.locator('img').click();
  await dialog.getByLabel('图片说明', { exact: true }).fill('公告操作配图');
  await dialog.getByLabel('图片宽度百分比').fill('75');
  await dialog.getByLabel('图片宽度百分比').press('Tab');
  await richText
    .getByRole('button', { name: '拖动调整图片宽度，方向键微调', exact: true })
    .press('ArrowRight');
  await expect(dialog.getByLabel('图片宽度百分比')).toHaveValue('80');
  const resizeHandle = await richText
    .getByRole('button', { name: '拖动调整图片宽度，方向键微调', exact: true })
    .boundingBox();
  expect(resizeHandle).not.toBeNull();
  await page.mouse.move(
    resizeHandle!.x + resizeHandle!.width / 2,
    resizeHandle!.y + resizeHandle!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(resizeHandle!.x - 25, resizeHandle!.y + resizeHandle!.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await dialog.getByLabel('图片宽度百分比').inputValue()))
    .toBeLessThan(80);
  await dialog.getByLabel('图片宽度百分比').fill('80');
  await dialog.getByLabel('图片宽度百分比').press('Tab');
  await richText.evaluate((element, encoded) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(
        [Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))],
        'dropped-image.png',
        { type: 'image/png' },
      ),
    );
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(
      new DragEvent('drop', {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
        clientX: bounds.left + 30,
        clientY: bounds.bottom - 25,
      }),
    );
  }, systemPng.toString('base64'));
  await expect(richText.locator('img')).toHaveCount(2);
  await richText.getByRole('img', { name: '正文图片', exact: true }).click();
  await dialog.getByRole('button', { name: '删除图片', exact: true }).click();
  await expect(richText.locator('img')).toHaveCount(1);
  await dialog.getByRole('button', { name: '预览正文', exact: true }).click();
  const systemPreview = page.getByRole('dialog', { name: '正文预览', exact: true });
  await systemPreview.getByRole('button', { name: '手机预览', exact: true }).click();
  await expect(systemPreview.getByRole('img', { name: '公告操作配图', exact: true })).toBeVisible();
  await systemPreview.getByRole('button', { name: '关闭预览', exact: true }).click();
  await dialog.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page
    .getByRole('row')
    .filter({ hasText: '平台公告浏览器验证' })
    .getByRole('button', { name: '编辑', exact: true })
    .click();
  const systemEdit = page.getByRole('dialog', { name: '编辑公告', exact: true });
  await expect(systemEdit.locator('.tiptap strong')).toHaveText('平台通知已发布。');
  await expect(systemEdit.locator('.tiptap figure')).toHaveAttribute('style', /width: 80%/);
  await systemEdit.screenshot({
    path: testInfo.outputPath('system-rich-editor.png'),
    animations: 'disabled',
  });
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const bounds = await systemEdit.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    if (width === 390)
      await systemEdit.screenshot({
        path: testInfo.outputPath('system-rich-editor-390.png'),
        animations: 'disabled',
      });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await systemEdit.getByRole('button', { name: '发布公告', exact: true }).click();
  await expect(systemEdit).toBeHidden();

  await page.goto(web);
  await page.getByRole('tab', { name: '智能助手', exact: true }).click();
  const enter = page.locator('.hero').getByRole('link', { name: /进入控制台/ });
  await expect(enter).toHaveAttribute('href', '/dashboard/agent');
  await enter.click();
  await expectAssistant(page, 'platform_admin');
  await page.getByRole('link', { name: '系统公告', exact: true }).click();
  await expect(page.locator('.ann-card-title')).toHaveText('平台公告浏览器验证');
  await page.getByRole('link', { name: '独立页阅读', exact: true }).click();
  await expect(page.locator('.announcement-article strong')).toHaveText('平台通知已发布。');
  await expect(page.locator('.announcement-article h2')).toHaveText('平台通知已发布。');
  await expect(
    page.locator('.announcement-article a[href="https://example.com/announcement"]'),
  ).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  const systemImage = page
    .locator('.announcement-article')
    .getByRole('img', { name: '公告操作配图', exact: true });
  await expect
    .poll(() =>
      systemImage.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 900),
    )
    .toBe(true);
  await page.getByRole('button', { name: '放大图片：公告操作配图', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '图片预览', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath('system-rich-mobile.png'),
        fullPage: true,
        animations: 'disabled',
      });
  }
  await page.getByRole('link', { name: '返回系统公告', exact: true }).click();
  await expect(page.getByRole('heading', { name: '系统公告', exact: true })).toBeVisible();
  await expect(page.locator('.ann-reader-col')).toContainText('平台通知已发布。');
  await page.getByRole('button', { name: '大号', exact: true }).click();
  await expect(page.getByRole('button', { name: '大号', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('tab', { name: '含配图', exact: true }).click();
  await expect(page.locator('.ann-directory-list .ann-card')).toHaveCount(1);
  await page.getByRole('tab', { name: '全部', exact: true }).click();
  await page.getByLabel('搜索系统公告', { exact: true }).fill('不可能匹配到的公告词');
  await expect(page.getByText('没有找到匹配的公告')).toBeVisible();
  await page.getByRole('button', { name: '清空搜索与筛选', exact: true }).click();
  await expect(page.locator('.ann-directory-list .ann-card')).toHaveCount(1);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await logout(page);
  await login(page, 'regular_user');
  await expectAssistant(page, 'regular_user');
  await page.getByRole('link', { name: '系统公告', exact: true }).click();
  await expect(page.locator('.ann-card-title')).toHaveText('平台公告浏览器验证');
  // 挂起真实登出请求，覆盖 CI 中退出未完成便跨端导航的竞态。
  let releaseLogout!: () => void;
  const logoutReleased = new Promise<void>((resolve) => {
    releaseLogout = resolve;
  });
  await page.route(
    `${web}/api/v1/auth/logout`,
    async (route) => {
      await logoutReleased;
      await route.continue();
    },
    { times: 1 },
  );
  const logoutRequest = page.waitForRequest(`${web}/api/v1/auth/logout`);
  const loggingOut = logout(page);
  try {
    await logoutRequest;
    await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeDisabled();
    await expect(page.getByRole('heading', { name: '系统公告', exact: true })).toBeVisible();
  } finally {
    releaseLogout();
  }
  await loggingOut;
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '系统公告' }).click();
  await page
    .getByRole('row')
    .filter({ hasText: '平台公告浏览器验证' })
    .getByRole('button', { name: '删除' })
    .click();
  await expect(page.getByText('公告已删除')).toBeVisible();
});

test('后台手动拉取并选择模型及测试连接', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(admin);
  await expect(page.getByRole('heading', { name: '智宿AI 管理后台' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('admin-login.png'), animations: 'disabled' });
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '用户管理', exact: true }).click();
  await expect(page.getByRole('cell', { name: /^regular_user/ })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('admin-users.png'),
    fullPage: true,
    animations: 'disabled',
  });
  const operationHeader = page.getByRole('columnheader', { name: '操作', exact: true });
  const firstAction = page
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: /^regular_user/ }) })
    .getByRole('button', { name: '停用', exact: true });
  const labelLeft = await operationHeader.evaluate(
    (el) => el.getBoundingClientRect().x + parseFloat(getComputedStyle(el).paddingLeft),
  );
  expect(Math.abs((await firstAction.boundingBox())!.x - labelLeft)).toBeLessThan(2);
  await page.getByRole('menuitem', { name: '渠道与模型', exact: true }).click();
  const { channelFixture } = (await (
    await readApi(page.request, 'http://127.0.0.1:43401')
  ).json()) as {
    channelFixture: { baseUrl: string; apiKey: string };
  };
  await page.getByRole('button', { name: '新增渠道', exact: true }).click();
  await page.getByLabel('渠道名称', { exact: true }).fill('浏览器测试渠道');
  await page.getByLabel('渠道 API 地址', { exact: true }).fill(channelFixture.baseUrl);
  await page.getByLabel('API 密钥', { exact: true }).fill(channelFixture.apiKey);
  await page.getByRole('switch', { name: '启用渠道', exact: true }).click();
  const discoveryRequests: string[] = [];
  const importRequests: string[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'POST') return;
    if (/\/admin\/channels\/[^/]+\/sync$/.test(req.url())) discoveryRequests.push(req.url());
    if (/\/admin\/channels\/[^/]+\/sync\/apply$/.test(req.url())) importRequests.push(req.url());
  });
  await page.getByRole('button', { name: '保存渠道', exact: true }).click();
  await expect(page.getByText('渠道配置已保存，可点击拉取模型后选择添加。')).toBeVisible();
  expect(discoveryRequests).toHaveLength(0);
  await page.getByRole('button', { name: '拉取模型', exact: true }).click();
  const importDialog = page.getByRole('dialog', { name: '选择要添加的模型', exact: true });
  await expect(importDialog).toBeVisible();
  await expect(importDialog.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(importDialog.getByRole('button', { name: '确定添加（0）' })).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath('model-import-desktop.png'),
    animations: 'disabled',
  });
  await importDialog.getByRole('button', { name: '全选', exact: true }).click();
  await expect(importDialog.getByRole('status')).toHaveText('已选择 14 个模型');
  await importDialog.locator('.ant-pagination-item-2').click();
  await expect(
    importDialog.getByRole('checkbox', { name: '选择 gpt-image-2', exact: true }),
  ).toBeChecked();
  await importDialog.getByRole('textbox', { name: '搜索模型名称' }).fill('gpt');
  await expect(importDialog.getByRole('status')).toHaveText('已选择 14 个模型');
  await importDialog.getByRole('button', { name: '取消全选', exact: true }).click();
  await expect(importDialog.getByRole('status')).toHaveText('已选择 0 个模型');
  await importDialog.getByRole('checkbox', { name: '选择 gpt-image-2', exact: true }).check();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await importDialog.boundingBox())!.width).toBeLessThanOrEqual(390);
  expect(await importDialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('model-import-mobile.png'),
    animations: 'disabled',
  });
  await importDialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(importDialog).toBeHidden();
  expect(importRequests).toHaveLength(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByRole('button', { name: '配置 auto', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '查看已拉取列表', exact: true }).click();
  await expect(importDialog.getByRole('status')).toHaveText('已选择 0 个模型');
  await importDialog.getByRole('textbox', { name: '搜索模型名称' }).fill('catalogue-demo');
  await importDialog.getByRole('button', { name: '全选', exact: true }).click();
  await expect(importDialog.getByRole('status')).toHaveText('已选择 12 个模型');
  await importDialog.getByRole('textbox', { name: '搜索模型名称' }).fill('auto');
  await importDialog.getByRole('button', { name: '全选', exact: true }).click();
  await expect(importDialog.getByRole('status')).toHaveText('已选择 13 个模型');
  await importDialog.getByRole('button', { name: '取消全选', exact: true }).click();
  await importDialog.getByRole('checkbox', { name: '选择 auto', exact: true }).check();
  await importDialog.getByRole('button', { name: '确定添加（1）' }).click();
  await expect(importDialog).toBeHidden();
  await expect(page.getByText('已添加 1 个模型，请配置能力后启用。')).toBeVisible();
  await expect(page.getByRole('button', { name: '配置 gpt-image-2', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '查看已拉取列表', exact: true }).click();
  await expect(
    importDialog.getByRole('checkbox', { name: '选择 auto', exact: true }),
  ).toBeDisabled();
  await expect(importDialog.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await importDialog.getByRole('textbox', { name: '搜索模型名称' }).fill('gpt-image');
  await importDialog.getByRole('button', { name: '全选', exact: true }).click();
  await expect(importDialog.getByRole('status')).toHaveText('已选择 1 个模型');
  await importDialog.getByRole('button', { name: '确定添加（1）' }).click();
  await expect(importDialog).toBeHidden();
  await expect(page.getByRole('button', { name: '配置 gpt-image-2', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^配置 catalogue-demo/ })).toHaveCount(0);
  expect(discoveryRequests).toHaveLength(1);
  expect(importRequests).toHaveLength(2);
  await page.getByRole('button', { name: '配置 auto', exact: true }).click();
  await page.getByLabel('模型协议与能力').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('Chat Completions · 文本', { exact: true }).last().click();
  await page.getByLabel('参考图传输方式').press('ArrowDown');
  await page.getByText('自动：CDN URL / Base64（JSON）', { exact: true }).last().click();
  await page.getByRole('switch', { name: '启用上游模型', exact: true }).click();
  await page.getByRole('button', { name: '保存模型配置', exact: true }).click();
  await expect(page.getByText('模型能力与状态已保存。', { exact: true })).toBeVisible();
  const textRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: '配置 auto', exact: true }) });
  await textRow.getByRole('button', { name: '测试连接', exact: true }).click();

  await expect(page.getByText(/上游响应验证通过/)).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
});

test('后台配置平台模型路由、积分价格和全平台默认模型', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect(adminState).toBeDefined();
  await page.context().addCookies(adminState!.cookies);
  await page.goto(admin);
  await page.getByRole('menuitem', { name: '渠道与模型', exact: true }).click();
  await page.getByRole('tab', { name: '平台模型与价格', exact: true }).click();
  await page.getByRole('button', { name: '新增平台模型', exact: true }).click();
  await page.getByLabel('平台模型名称').fill('酒店文本');
  await page.getByLabel('平台调用标识').fill('hotel-text');
  await page.getByRole('button', { name: '创建平台模型', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '新增平台模型', exact: true })).toBeHidden();
  await page.getByRole('combobox', { name: '选择路由渠道', exact: true }).press('ArrowDown');
  await page.getByText('浏览器测试渠道', { exact: true }).last().click();
  await page.getByLabel('路由上游模型').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('auto', { exact: true }).last().click();
  await page.getByRole('button', { name: '保存路由' }).click();
  await expect(page.getByText('路由已保存。', { exact: true })).toBeVisible();
  await selectModelPriceTab(page, '酒店文本');
  await page.getByLabel('每百万输入 Token 积分').fill('100');
  await page.getByLabel('每百万缓存输入 Token 积分').fill('10');
  await page.getByLabel('每百万输出 Token 积分').fill('200');
  await page.getByRole('button', { name: '保存价格' }).click();
  await expect(page.getByText('价格已保存。', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '保存价格', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page.locator('.model-settings-drawer .ant-drawer-body').evaluate((el) => el.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('model-routes-prices-modal.png'),
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const routeDialog = page.getByRole('dialog', { name: '路由与价格 · 酒店文本' });
  await expect(routeDialog).toBeVisible();
  await expect(routeDialog.getByText('生效时间', { exact: false })).toHaveCount(0);
  await expect(routeDialog.getByRole('table')).toHaveCount(0);
  const routeBounds = await routeDialog.boundingBox();
  expect(routeBounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: testInfo.outputPath('model-prices-mobile.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(routeDialog).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('switch', { name: '启用平台模型 酒店文本' }).click();
  await expect(page.getByRole('switch', { name: '启用平台模型 酒店文本' })).toBeChecked();
  await page.getByRole('tab', { name: '全平台模型', exact: true }).click();
  const globalText = page.getByRole('combobox', { name: '全平台文本模型', exact: true });
  await globalText.focus();
  await globalText.press('ArrowDown');
  await globalText.press('Enter');
  await page.getByRole('button', { name: '保存设置', exact: true }).click();
  await expect(
    page.getByText('模型与生成设置已保存，仅对新任务生效', { exact: true }),
  ).toBeVisible();
  await page.getByRole('tab', { name: '平台模型与价格', exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('channels-models.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: '新增平台模型', exact: true }).click();
  await page.getByLabel('平台模型名称').fill('酒店图片');
  await page.getByLabel('平台调用标识').fill('hotel-image');
  await page.getByLabel('平台模型能力').press('ArrowDown');
  await page.getByText('图片生成', { exact: true }).last().click();
  await page.getByRole('button', { name: '创建平台模型', exact: true }).click();
  await selectModelPriceTab(page, '酒店图片');
  await page.getByLabel('每张图片积分').fill('50');
  await page.getByRole('button', { name: '保存价格', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存价格', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(page.getByLabel('每张图片积分')).toHaveValue('50.00');
  await page.locator('.model-settings-drawer .ant-drawer-body').evaluate((el) => el.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('image-prices-modal.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: '完成', exact: true }).click();
});

test('账号安全展示设备会话并可退出其他设备', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'regular_user');
  await expectAssistant(page, 'regular_user');
  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    await login(other, 'regular_user');
    await expectAssistant(other, 'regular_user');
    await page.getByRole('link', { name: '账号设置', exact: true }).click();
    await expect(page.getByText('当前设备', { exact: true })).toBeVisible();
    await expect(page.locator('.session')).toHaveCount(2);
    await expect(page.locator('.session').first()).toContainText('当前设备');
    await expect(page.locator('.session').first()).toContainText('长期有效');
    await expect(page.locator('.settings-sessions-panel')).toContainText('2 台有效设备');
    await expect(page.locator('.settings-profile-panel')).toContainText('普通用户');
    await expect(page.locator('.settings-profile-panel')).toContainText('注册时间');
    const sessionsBox = (await page.locator('.settings-sessions-panel').boundingBox())!;
    expect(sessionsBox.y).toBeLessThan(900);
    const passwordPanel = page.locator('.settings-password-panel');
    await expect(passwordPanel.getByLabel('当前密码', { exact: true })).toHaveCount(0);
    await passwordPanel.getByRole('button', { name: '修改密码', exact: true }).click();
    const currentInput = passwordPanel.getByLabel('当前密码', { exact: true });
    await expectTextFocus(currentInput);
    await passwordPanel.getByRole('button', { name: '显示当前密码', exact: true }).click();
    await expect(currentInput).toHaveAttribute('type', 'text');
    await passwordPanel.getByRole('button', { name: '隐藏当前密码', exact: true }).click();
    await expect(currentInput).toHaveAttribute('type', 'password');
    const newInput = passwordPanel.getByLabel('新密码', { exact: true });
    await expectTextFocus(newInput);
    await passwordPanel.getByRole('button', { name: '显示新密码', exact: true }).click();
    await expect(newInput).toHaveAttribute('type', 'text');
    await newInput.fill('short');
    await expect(passwordPanel).toContainText('已输入 5 / 8 位');
    await expect(passwordPanel.getByLabel('密码强度：较弱')).toBeVisible();
    await newInput.fill('OnlyLetters');
    await expect(passwordPanel).toContainText('已输入 11 位');
    await expect(passwordPanel).not.toContainText('符合要求');
    await newInput.fill('Strong12');
    await expect(passwordPanel).toContainText('已输入 8 位 · 符合要求');
    await expect(passwordPanel.getByLabel('密码强度：中等')).toBeVisible();
    await newInput.fill('Strong1!');
    await expect(passwordPanel).toContainText('已输入 8 位 · 符合要求');
    await expect(passwordPanel.getByLabel('密码强度：高强度')).toBeVisible();
    await newInput.fill('');
    await passwordPanel.getByRole('button', { name: '隐藏新密码', exact: true }).click();
    await passwordPanel.getByRole('button', { name: '收起', exact: true }).click();
    await expect(passwordPanel.getByLabel('当前密码', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '退出其他设备', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('操作成功');
    await expect(page.locator('.session')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '退出其他设备', exact: true })).toBeDisabled();
    await other.reload();
    await expect(other.getByRole('heading', { name: '欢迎回来' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('套餐上架、用户申请、后台确认收款、余额流水及微信支付配置入口', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(60000);
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '套餐与积分' }).click();
  await expect(
    page.getByText('积分按每期 30 天的套餐周期管理，未使用积分到期作废，不结转。', {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: '新建套餐', exact: true }).click();
  await page.getByLabel('套餐标识', { exact: true }).fill('browser_starter');
  await page.getByLabel('套餐名称', { exact: true }).fill('浏览器入门套餐');
  await page.getByLabel('每期价格（人民币元）').fill('15.00');
  await page.getByLabel('每期积分', { exact: true }).fill('100');
  await page.getByLabel('上架状态').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('上架', { exact: true }).last().click();
  await page.getByRole('button', { name: '保存套餐', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '新增套餐' })).toBeHidden();
  await expect(page.getByRole('heading', { name: '浏览器入门套餐', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '新建套餐', exact: true }).click();
  await page.getByLabel('套餐标识', { exact: true }).fill('browser_advanced');
  await page.getByLabel('套餐名称', { exact: true }).fill('浏览器进阶套餐');
  await page.getByLabel('每期价格（人民币元）').fill('30.00');
  await page.getByLabel('每期积分', { exact: true }).fill('1000');
  await page.getByLabel('上架状态').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('上架', { exact: true }).last().click();
  await page.getByRole('button', { name: '保存套餐', exact: true }).click();
  await expect(page.getByRole('heading', { name: '浏览器进阶套餐', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: '浏览器进阶套餐' })).toContainText('1,000');
  const context = await browser.newContext();
  const subscriber = await context.newPage();
  try {
    await subscriber.goto(`${web}/pricing`);
    await expect(subscriber.getByRole('article', { name: '浏览器入门套餐' })).toContainText('15');
    await subscriber
      .getByRole('article', { name: '浏览器入门套餐' })
      .getByRole('button', { name: '登录后订阅' })
      .click();
    await expect(subscriber).toHaveURL(`${web}/?auth=login#home-access`);
    await register(subscriber, 'billing_browser_user', 'billing');
    await expect(subscriber.getByRole('dialog', { name: '酒店资料与偏好' })).toHaveCount(0);
    await expect(subscriber.getByTestId('available-credits')).toHaveText('0.00');
    const confirmation = subscriber.getByRole('dialog', { name: '确认订阅' });
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toContainText('¥15.00');
    await expect(confirmation.locator('dt')).toContainText([
      '应付金额',
      '本期积分',
      '生效时间',
      '本期截止',
    ]);
    await expect(confirmation.getByRole('button', { name: '提交订阅申请' })).toBeDisabled();
    await subscriber
      .getByRole('checkbox', { name: '我已了解 30 天有效期、升级积分保留及到期作废规则' })
      .check();
    await confirmation.getByRole('button', { name: '提交订阅申请', exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect(subscriber).toHaveURL(`${web}/dashboard/billing`);
    await expect(subscriber.getByRole('dialog', { name: '微信扫码支付', exact: true })).toHaveCount(
      0,
    );
    await subscriber.getByRole('tab', { name: '订阅订单', exact: true }).click();
    await expect(subscriber.getByRole('cell', { name: '待确认收款', exact: true })).toBeVisible();
    await expect(subscriber.getByTestId('available-credits')).toHaveText('0.00');
    await page.getByRole('tab', { name: '订阅订单', exact: true }).click();
    await page.reload();
    await page.getByRole('menuitem', { name: '套餐与积分' }).click();
    await page.getByRole('tab', { name: '订阅订单', exact: true }).click();
    await page.getByRole('button', { name: '确认线下收款', exact: true }).click();
    await page.getByLabel('收款或退款备注', { exact: true }).fill('浏览器测试线下收款确认');

    await page.getByRole('button', { name: '确定', exact: true }).click();
    await expect(
      page.getByText('已确认收款，订阅和积分已按周期发放。', { exact: true }),
    ).toBeVisible();
    await subscriber.getByRole('button', { name: '刷新积分', exact: true }).click();
    await expect(subscriber.getByTestId('available-credits')).toHaveText('100.00');
    await expect(subscriber.locator('.billing-plan-name')).toHaveText('浏览器入门套餐');
    await expect(subscriber.locator('.bl-hub-price')).toContainText('¥15');
    await subscriber.getByRole('tab', { name: '积分明细', exact: true }).click();
    await expect(subscriber.getByRole('cell', { name: '套餐发放', exact: true })).toBeVisible();
    await subscriber.getByRole('tab', { name: '订阅订单', exact: true }).click();
    await expect(subscriber.getByRole('cell', { name: '已开通', exact: true })).toBeVisible();
    // 只替换读数，验证高位积分在真实 375px 布局中保持完整；不改测试账本。
    await subscriber.route('**/api/v1/billing/summary', async (route) => {
      const response = await route.fetch();
      const summary = (await response.json()) as BillingSummary;
      await route.fulfill({
        response,
        json: {
          ...summary,
          available: '6491.60',
          periodUsed: '2591.65',
          held: '916.75',
          subscription: { ...summary.subscription!, periodCredits: '10000.00' },
        },
      });
    });
    await subscriber.getByRole('button', { name: '刷新积分', exact: true }).click();
    await expect(subscriber.getByTestId('available-credits')).toHaveText('6,491.60');
    await subscriber.setViewportSize({ width: 375, height: 844 });
    await expect(subscriber.locator('.balance-metrics strong')).toHaveText([
      '6,491.60',
      '2,591.65',
      '916.75',
    ]);
    for (const metric of await subscriber.locator('.balance-metrics strong').all()) {
      expect(
        await metric.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const rects = [...range.getClientRects()];
          const parent = el.parentElement!.getBoundingClientRect();
          return (
            rects.length === 1 && rects[0]!.left >= parent.left && rects[0]!.right <= parent.right
          );
        }),
      ).toBe(true);
    }
    expect(
      await subscriber.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBe(true);
    await subscriber.screenshot({ path: testInfo.outputPath('balance-375.png'), fullPage: true });
    await subscriber.unroute('**/api/v1/billing/summary');
    await subscriber.setViewportSize({ width: 1440, height: 1000 });
    await subscriber.getByRole('button', { name: '刷新积分', exact: true }).click();
    await expect(subscriber.getByTestId('available-credits')).toHaveText('100.00');
    await subscriber.screenshot({
      path: testInfo.outputPath('subscription-user.png'),
      fullPage: true,
    });
    await subscriber.getByRole('button', { name: '续订下一期', exact: true }).click();
    const renewal = subscriber.getByRole('dialog', { name: '确认续订' });
    await expect(renewal).toBeVisible();
    await expect(renewal).toContainText('下期积分于本期结束时生效');
    await expect(renewal.locator('dt')).toContainText([
      '应付金额',
      '下期积分',
      '下期生效时间',
      '下期截止',
    ]);
    await expect(renewal.getByText('本期截止', { exact: true })).toHaveCount(0);
    await renewal.getByRole('checkbox').check();
    await renewal.getByRole('button', { name: '提交订阅申请' }).click();
    await expect(renewal).toBeHidden();
    await expect(
      subscriber.getByRole('button', { name: '申请待确认', exact: true }),
    ).toBeDisabled();
    await expect(subscriber.getByTestId('available-credits')).toHaveText('100.00');
    await subscriber.getByRole('button', { name: '取消申请', exact: true }).click();
    await expect(subscriber.getByRole('button', { name: '续订下一期', exact: true })).toBeEnabled();
    await page.getByRole('menuitem', { name: '微信支付与对账', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: '微信 Native 扫码支付', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: '配置微信 Native', exact: true })).toBeEnabled();
    await page.screenshot({
      path: testInfo.outputPath('payment-configuration.png'),
      fullPage: true,
    });
    await page.getByRole('menuitem', { name: '套餐与积分', exact: true }).click();
    await expect(page.getByRole('heading', { name: '最近订阅' })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: testInfo.outputPath('monthly-plans.png'),
      fullPage: true,
      animations: 'disabled',
    });
    billingAdminState = await page.context().storageState();
  } finally {
    await context.close();
  }
});

test('升级保留旧积分及原到期时间，已付下期顺延且有效期内禁止降级', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(60000);
  // 复用上一项会话，新增业务场景不额外消耗整套测试共用账号的登录限额。
  expect(billingAdminState).toBeTruthy();
  await page.context().addCookies(billingAdminState!.cookies);
  await page.goto(admin);
  await expect(page.getByRole('menuitem', { name: '套餐与积分' })).toBeVisible();
  const context = await browser.newContext();
  const subscriber = await context.newPage();
  async function write(client: Page, origin: string, path: string, data: object) {
    const csrf = (await (await readApi(client.request, `${origin}/api/v1/auth/csrf`)).json())
      .csrfToken;
    const result = await client.request.post(`${origin}/api/v1${path}`, {
      headers: { Origin: origin, 'x-csrf-token': csrf },
      data,
    });
    expect(result.ok()).toBe(true);
    return result.json();
  }
  try {
    await register(subscriber, 'upgrade_browser_user');
    const plans = await (await readApi(subscriber.request, `${web}/api/v1/billing/plans`)).json();
    const low = plans.find((p: { code: string }) => p.code === 'browser_starter');
    for (let i = 0; i < 2; i++) {
      const order = await write(subscriber, web, '/billing/orders', {
        planId: low.id,
        planRevision: low.revision,
        idempotencyKey: crypto.randomUUID(),
        acceptBillingRules: true,
      });
      await write(page, admin, `/admin/billing/orders/${order.id}/confirm`, {
        amountMinor: '1500',
        reason: '浏览器升级前已付套餐',
      });
    }
    const original = (await (
      await readApi(subscriber.request, `${web}/api/v1/billing/summary`)
    ).json()) as BillingSummary;
    await subscriber.goto(`${web}/pricing`);
    await subscriber
      .getByRole('article', { name: '浏览器进阶套餐' })
      .getByRole('button', { name: '订阅此套餐' })
      .click();
    const dialog = subscriber.getByRole('dialog', { name: '确认升级' });
    await expect(dialog).toContainText('¥30.00');
    await expect(dialog).toContainText('旧积分按原到期时间保留并优先扣除');
    await expect(dialog.locator('.billing-policy').getByRole('listitem')).toContainText(
      '浏览器入门套餐 · 100.00 积分',
    );
    await expect(dialog.locator('time')).toHaveAttribute('datetime', original.subscription!.endsAt);
    await expect(dialog).toContainText('已付下期「浏览器入门套餐」保留');
    await subscriber.setViewportSize({ width: 390, height: 844 });
    await expect(dialog).toBeVisible();
    await subscriber.screenshot({
      path: testInfo.outputPath('upgrade-mobile.png'),
      fullPage: true,
    });
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: '提交订阅申请', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(subscriber).toHaveURL(`${web}/dashboard/billing`);
    await expect(subscriber.getByTestId('available-credits')).toHaveText('100.00');
    const orders = (
      await (await readApi(subscriber.request, `${web}/api/v1/billing/orders`)).json()
    ).items;
    const upgrade = orders.find(
      (o: { kind: string; status: string }) => o.kind === 'UPGRADE' && o.status === 'PENDING',
    );
    await write(page, admin, `/admin/billing/orders/${upgrade.id}/confirm`, {
      amountMinor: '3000',
      reason: '浏览器升级实际收款',
    });
    await subscriber.getByRole('button', { name: '刷新积分', exact: true }).click();
    await expect(subscriber.getByTestId('available-credits')).toHaveText('1,100.00');
    const batches = subscriber.locator('.bl-credit-batches');
    await expect(batches).toContainText('浏览器入门套餐');
    await expect(batches).toContainText('100.00 积分');
    await expect(batches).toContainText('浏览器进阶套餐');
    await expect(batches).toContainText('1,000.00 积分');
    await expect(subscriber.locator('.next-period')).toContainText('浏览器入门套餐');
    await expect(subscriber.getByRole('button', { name: '下期已续订' })).toBeDisabled();
    const summary = await (
      await readApi(subscriber.request, `${web}/api/v1/billing/summary`)
    ).json();
    expect(summary.subscription.nextPeriod.startsAt).toBe(summary.subscription.endsAt);
    expect(summary.periodUsed).toBe('0.00');
    await expect(batches.locator('time').first()).toHaveAttribute(
      'datetime',
      original.subscription!.endsAt,
    );
    await expect(batches.locator('time').last()).toHaveAttribute(
      'datetime',
      summary.subscription.endsAt,
    );
    await subscriber.setViewportSize({ width: 1440, height: 1000 });
    await subscriber.screenshot({
      path: testInfo.outputPath('upgraded-with-prepaid.png'),
      fullPage: true,
    });
    await subscriber.goto(`${web}/pricing`);
    await subscriber
      .getByRole('article', { name: '浏览器入门套餐' })
      .getByRole('button', { name: '订阅此套餐' })
      .click();
    await expect(subscriber.getByRole('dialog')).toContainText('降级请等待套餐到期');
    await expect(subscriber.getByRole('button', { name: '提交订阅申请' })).toBeDisabled();
  } finally {
    await context.close();
  }
});

test('管理员编辑套餐权益和容量，三个用户入口展示配置并支持恢复默认', async ({ page, browser }) => {
  await page.context().addCookies(billingAdminState!.cookies);
  await page.goto(admin);
  await page.getByRole('menuitem', { name: '套餐与积分', exact: true }).click();
  const planName = '浏览器进阶套餐';
  const adminCard = page.getByRole('article', { name: planName, exact: true });
  await expect(adminCard).toBeVisible();
  await expect(adminCard.getByText(/当前版本|版本历史/)).toHaveCount(0);
  await expect(page.getByText('查看历史套餐快照', { exact: false })).toHaveCount(0);
  const edit = adminCard.getByRole('button', { name: '编辑套餐', exact: true });
  const editor = page.getByRole('dialog', { name: `编辑套餐 · ${planName}` });
  const preview = editor.getByRole('group', { name: '权益预览' }).getByRole('listitem');
  const save = editor.getByRole('button', { name: '保存套餐', exact: true });
  const custom = ['专属使用指南', '酒店场景模板库'];
  const quota = '5 GB 素材库容量';
  const inheritedQuota = '素材库容量 · 继承平台默认';
  const inheritedFeatures = [batchRetouchLabel(null), videoFeatureLabel(true)];
  const quotaMode = editor.getByRole('combobox', { name: '素材库容量（GB）', exact: true });
  await edit.click();
  await expect(preview).toHaveText([...DEFAULT_PLAN_BENEFITS]);
  await quotaMode.click();
  await page.getByText('自定义容量', { exact: true }).click();
  await editor.getByLabel('自定义素材库容量（GB）', { exact: true }).fill('5');
  await expect(editor.getByRole('group', { name: '权益预览' }).getByText(quota)).toBeVisible();
  await editor.getByRole('button', { name: '自定义权益', exact: true }).click();
  await editor.getByLabel('权益 1', { exact: true }).fill(custom[1]!);
  await editor.getByRole('button', { name: '复制默认权益', exact: true }).click();
  await expect(preview).toHaveText([...DEFAULT_PLAN_BENEFITS, custom[1]!]);
  for (const index of [3, 2, 1]) {
    await editor.getByRole('button', { name: `删除权益 ${index}`, exact: true }).click();
  }
  await editor.getByRole('button', { name: '添加权益', exact: true }).click();
  await editor.getByLabel('权益 2', { exact: true }).fill(custom[0]!);
  await editor.getByRole('button', { name: '上移权益 2', exact: true }).click();
  await expect(preview).toHaveText(custom);
  await save.click();
  await expect(editor).toBeHidden();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const subscriber = await context.newPage();
  const benefits = (container: Locator) =>
    container.getByRole('list', { name: '套餐权益', exact: true }).getByRole('listitem');
  try {
    await subscriber.goto(`${web}/pricing`);
    const publicCard = subscriber.getByRole('article', { name: planName, exact: true });
    const defaultCard = subscriber.getByRole('article', { name: '浏览器入门套餐', exact: true });
    await expect(benefits(publicCard)).toHaveText([quota, ...inheritedFeatures, ...custom]);
    await expect(benefits(defaultCard)).toHaveText([
      inheritedQuota,
      ...inheritedFeatures,
      ...DEFAULT_PLAN_BENEFITS,
    ]);
    expect(await subscriber.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await register(subscriber, 'benefits_browser_user');
    await subscriber.goto(`${web}/dashboard/billing`);
    await subscriber.getByRole('button', { name: '选择套餐', exact: false }).click();
    const drawer = subscriber.getByRole('dialog', { name: '套餐与升级' });
    const drawerCard = drawer.getByRole('article', { name: planName, exact: true });
    await expect(benefits(drawerCard)).toHaveText([quota, ...inheritedFeatures, ...custom]);
    await drawerCard.getByRole('button', { name: '选择此套餐' }).click();
    const confirmation = subscriber.getByRole('dialog', { name: '确认订阅', exact: true });
    await expect(benefits(confirmation)).toHaveText([quota, ...inheritedFeatures, ...custom]);
    await expect(confirmation.getByRole('checkbox')).toHaveAccessibleName(
      '我已了解 30 天有效期、升级积分保留及到期作废规则',
    );
    await confirmation.getByRole('checkbox').check();

    await edit.click();
    await expect(preview).toHaveText(custom);
    await expect(editor.getByLabel('自定义素材库容量（GB）', { exact: true })).toHaveValue('5');
    await quotaMode.click();
    await page.getByText('继承平台默认', { exact: true }).last().click();
    await editor.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(preview).toHaveText([...DEFAULT_PLAN_BENEFITS]);
    await save.click();
    await expect(editor).toBeHidden();
    const submit = confirmation.getByRole('button', { name: '提交订阅申请' });
    await submit.click();
    await expect(confirmation.getByRole('status')).toContainText('请按最新套餐和周期重新确认');
    await expect(benefits(confirmation)).toHaveText([
      inheritedQuota,
      ...inheritedFeatures,
      ...DEFAULT_PLAN_BENEFITS,
    ]);
    await expect(confirmation.getByRole('checkbox')).not.toBeChecked();
    await expect(submit).toBeDisabled();
    await subscriber.goto(`${web}/pricing`);
    await expect(benefits(publicCard)).toHaveText([
      inheritedQuota,
      ...inheritedFeatures,
      ...DEFAULT_PLAN_BENEFITS,
    ]);
  } finally {
    await context.close();
  }
});

test('正式套餐限时优惠在三个购买入口显示，倒计时结束后须重新确认价格', async ({
  page,
  browser,
}) => {
  await page.context().addCookies(billingAdminState!.cookies);
  await page.goto(admin);
  await page.getByRole('menuitem', { name: '套餐与积分', exact: true }).click();
  const planName = '浏览器限时优惠套餐';
  await page.getByRole('button', { name: '新建套餐', exact: true }).click();
  const creation = page.getByRole('dialog', { name: '新增套餐' });
  await creation.getByLabel('套餐标识', { exact: true }).fill('browser_sale');
  await creation.getByLabel('套餐名称', { exact: true }).fill(planName);
  await creation.getByLabel('每期价格（人民币元）', { exact: true }).fill('99.00');
  await creation.getByLabel('上架状态').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('上架', { exact: true }).last().click();
  await creation.getByRole('switch', { name: '启用限时优惠' }).click();
  await creation.getByLabel('活动价（人民币元）').fill('79.00');
  const now = Date.now();
  await creation
    .getByLabel('开始时间（北京时间）')
    .fill(toBeijingInputValue(new Date(now - 120000).toISOString()));
  await creation
    .getByLabel('结束时间（北京时间）')
    .fill(toBeijingInputValue(new Date(now + 300000).toISOString()));
  await creation.getByRole('switch', { name: '显示划线价' }).click();
  await creation.getByRole('button', { name: '保存套餐' }).click();
  await expect(creation).toBeHidden();
  const adminCard = page.getByRole('article', { name: planName, exact: true });
  await expect(adminCard).toContainText('¥79 · 进行中');

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const subscriber = await context.newPage();
  try {
    await subscriber.clock.install();
    await subscriber.goto(`${web}/pricing`);
    const publicCard = subscriber.getByRole('article', { name: planName, exact: true });
    await expect(publicCard.locator('.plan-price')).toContainText('79');
    await expect(publicCard.locator('del')).toHaveText('¥99');
    await expect(publicCard.getByRole('timer')).toContainText('限时优惠');
    expect(await subscriber.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await register(subscriber, 'sale_browser_user');
    await subscriber.goto(`${web}/dashboard/billing`);
    await subscriber.getByRole('button', { name: '选择套餐', exact: false }).click();
    const drawer = subscriber.getByRole('dialog', { name: '套餐与升级' });
    const drawerCard = drawer.getByRole('article', { name: planName, exact: true });
    await expect(drawerCard.locator('.plan-drawer-price')).toContainText('¥79');
    await expect(drawerCard.locator('del')).toHaveText('¥99');
    await expect(drawerCard.getByRole('timer')).toBeVisible();
    await drawerCard.getByRole('button', { name: '选择此套餐' }).click();
    const confirmation = subscriber.getByRole('dialog', { name: '确认订阅', exact: true });
    await expect(confirmation.locator('.amount')).toHaveText('¥79.00');
    await expect(confirmation.getByRole('timer')).toBeVisible();
    const consent = confirmation.getByRole('checkbox');
    await consent.check();
    await expect(confirmation.getByRole('button', { name: '提交订阅申请' })).toBeEnabled();

    await subscriber.clock.fastForward(301000);
    await expect(confirmation.locator('.amount')).toHaveText('¥99.00');
    await expect(confirmation.getByRole('timer')).toHaveCount(0);
    await expect(consent).not.toBeChecked();
    await expect(confirmation.getByRole('button', { name: '提交订阅申请' })).toBeDisabled();
    await expect(confirmation.getByRole('status')).toContainText('套餐价格已变化');

    const edit = adminCard.getByRole('button', { name: '编辑套餐' });
    const editor = page.getByRole('dialog', { name: `编辑套餐 · ${planName}` });
    await edit.click();
    await editor.getByRole('switch', { name: '显示划线价' }).click();
    await editor.getByRole('button', { name: '保存套餐' }).click();
    await expect(editor).toBeHidden();
    await subscriber.goto(`${web}/pricing`);
    await expect(publicCard.locator('.plan-price')).toContainText('79');
    await expect(publicCard.getByRole('timer')).toBeVisible();
    await expect(publicCard.locator('del')).toHaveCount(0);

    await edit.click();
    await editor.getByRole('switch', { name: '启用限时优惠' }).click();
    await editor.getByRole('button', { name: '保存套餐' }).click();
    await expect(editor).toBeHidden();
    await subscriber.reload();
    await expect(publicCard.locator('.plan-price')).toContainText('99');
    await expect(publicCard.getByRole('timer')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('后台免费与小数定价、两位小数余额及零余额免费调用', async ({ page, browser }, testInfo) => {
  test.setTimeout(120000);
  await page.context().addCookies(billingAdminState!.cookies);
  await page.goto(admin);
  async function write(p: Page, origin: string, path: string, data: object, method = 'POST') {
    const csrf = (await (await readApi(p.request, `${origin}/api/v1/auth/csrf`)).json()).csrfToken;
    const response = await p.request.fetch(`${origin}/api/v1${path}`, {
      method,
      headers: { Origin: origin, 'x-csrf-token': csrf },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  await page.getByRole('menuitem', { name: '套餐与积分', exact: true }).click();
  await page.getByRole('button', { name: '新建套餐', exact: true }).click();
  await page.getByLabel('套餐标识', { exact: true }).fill('decimal_browser');
  await page.getByLabel('套餐名称', { exact: true }).fill('小数回归套餐');
  await page.getByLabel('每期价格（人民币元）').fill('1.00');
  await page.getByLabel('每期积分', { exact: true }).fill('1.555');
  await page.getByRole('button', { name: '保存套餐', exact: true }).click();
  await expect(page.getByText('请输入非负积分，最多两位小数', { exact: true })).toBeVisible();
  await page.getByLabel('每期积分', { exact: true }).fill('1.5');
  await page.getByLabel('上架状态').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('上架', { exact: true }).last().click();
  await page.getByRole('button', { name: '保存套餐', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '新增套餐' })).toBeHidden();
  const plans = await (await readApi(page.request, `${admin}/api/v1/admin/billing/plans`)).json();
  const plan = plans.find((p: { code: string }) => p.code === 'decimal_browser');
  expect(plan.periodCredits).toBe('1.50');
  const models = await (await readApi(page.request, `${admin}/api/v1/admin/models`)).json();
  const source = models.find(
    (m: { kind: string; routes: unknown[] }) => m.kind === 'text' && m.routes.length > 0,
  );
  const model = await write(page, admin, '/admin/models', {
    slug: 'decimal-browser-text',
    name: '小数回归文本',
    kind: 'text',
  });
  await write(page, admin, `/admin/models/${model.id}/routes`, {
    providerModelId: source.routes[0].providerModelId,
    priority: 1,
    enabled: true,
  });
  await page.getByRole('menuitem', { name: '渠道与模型', exact: true }).click();
  await page.getByRole('tab', { name: '平台模型与价格', exact: true }).click();
  await page.getByRole('button', { name: '路由与价格 小数回归文本', exact: true }).click();
  await selectModelPriceTab(page, '小数回归文本');
  async function prices(input: string, cached: string, output: string) {
    await page.getByLabel('每百万输入 Token 积分').fill(input);
    await page.getByLabel('每百万缓存输入 Token 积分').fill(cached);
    await page.getByLabel('每百万输出 Token 积分').fill(output);
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/admin/models/${model.id}/price`) && r.request().method() === 'PATCH',
    );
    await page.getByRole('button', { name: '保存价格', exact: true }).click();
    expect((await response).status()).toBe(200);
    await expect(page.getByRole('button', { name: '保存价格', exact: true })).toHaveAttribute(
      'aria-busy',
      'false',
    );
  }
  await prices('0', '0.25', '1.50');
  await expect(page.getByLabel('每百万缓存输入 Token 积分')).toHaveValue('0.25');
  await prices('150000', '150000', '150000');
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await page.getByRole('button', { name: '路由与价格 小数回归文本', exact: true }).click();
  await selectModelPriceTab(page, '小数回归文本');
  await expect(page.getByLabel('每百万缓存输入 Token 积分')).toHaveValue('150000.00');
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await page.getByRole('switch', { name: '启用平台模型 小数回归文本' }).click();
  await expect(page.getByRole('switch', { name: '启用平台模型 小数回归文本' })).toBeChecked();
  await setGlobalModels(page, { textModelId: model.id });
  const context = await browser.newContext();
  const user = await context.newPage();
  try {
    await register(user, 'decimal_browser_user');
    const order = await write(user, web, '/billing/orders', {
      planId: plan.id,
      planRevision: plan.revision,
      idempotencyKey: 'decimal_browser_order',
      acceptBillingRules: true,
    });
    await write(page, admin, `/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: '100',
      reason: '小数套餐测试收款',
    });
    await user.goto(`${web}/dashboard/billing`);
    await expect(user.getByTestId('available-credits')).toHaveText('1.50');
    async function writeText(id: string) {
      const csrf = (await (await readApi(user.request, `${web}/api/v1/auth/csrf`)).json())
        .csrfToken;
      const response = await user.request.post(`${web}/api/v1/generations/${id}/stream`, {
        headers: { Origin: web, 'x-csrf-token': csrf },
        data: {},
      });
      expect(response.status()).toBe(200);
    }
    const paid = await write(user, web, '/generations', {
      modelId: model.id,
      prompt: '收费回归',
      idempotencyKey: 'decimal_browser_paid',
    });
    await writeText(paid.id);
    await expect
      .poll(
        async () =>
          (await (await readApi(user.request, `${web}/api/v1/generations/${paid.id}`)).json())
            .status,
      )
      .toBe('SUCCEEDED');
    await page.getByRole('button', { name: '路由与价格 小数回归文本', exact: true }).click();
    await selectModelPriceTab(page, '小数回归文本');
    await prices('0', '0', '0');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({
        path: testInfo.outputPath(`free-prices-${width}.png`),
        animations: 'disabled',
      });
    }
    await page.getByRole('button', { name: '完成', exact: true }).click();
    const free = await write(user, web, '/generations', {
      modelId: model.id,
      prompt: '零余额免费回归',
      idempotencyKey: 'decimal_browser_free',
    });
    await writeText(free.id);
    await expect
      .poll(
        async () =>
          (await (await readApi(user.request, `${web}/api/v1/generations/${free.id}`)).json())
            .status,
      )
      .toBe('SUCCEEDED');
    expect(
      (await (await readApi(user.request, `${web}/api/v1/generations/${free.id}`)).json()).charged,
    ).toBe('0.00');
    await user.goto(`${web}/dashboard/billing`);
    await expect(user.getByTestId('available-credits')).toHaveText('0.00');
    await expect(user.getByText('-1.50', { exact: true })).toBeVisible();
    await user.screenshot({
      path: testInfo.outputPath('decimal-balance.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('menuitem', { name: '智能助手', exact: true }).click();
    await page.getByRole('tab', { name: '联网搜索', exact: true }).click();
    for (const value of ['0.25', '0']) {
      await expect(
        page.getByRole('button', { name: '保存联网搜索配置', exact: true }),
      ).toHaveAttribute('aria-busy', 'false');
      await page.getByLabel('每次搜索积分', { exact: true }).fill(value);
      const saved = page.waitForResponse(
        (r) => r.url().endsWith('/admin/agent/search/settings') && r.request().method() === 'PATCH',
      );
      await page.getByRole('button', { name: '保存联网搜索配置', exact: true }).click();
      expect((await saved).status()).toBe(200);
      await expect(
        page.getByRole('button', { name: '保存联网搜索配置', exact: true }),
      ).toHaveAttribute('aria-busy', 'false');
      await expect(page.getByLabel('每次搜索积分', { exact: true })).toHaveValue(
        value === '0' ? '0.00' : '0.25',
      );
    }
    await page.screenshot({
      path: testInfo.outputPath('free-search-settings.png'),
      fullPage: true,
      animations: 'disabled',
    });
  } finally {
    await setGlobalModels(page, { textModelId: source.id });
    await write(page, admin, `/admin/models/${model.id}`, { enabled: false }, 'PATCH');
    await context.close();
  }
});

test('OTA平台信息发布阅读撤下、AI规则隔离、三工具与真实长图排版', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(30000);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.context().addCookies(billingAdminState!.cookies);
  await page.goto(admin);
  async function write(p: Page, origin: string, path: string, data: object, method = 'POST') {
    const csrf = (await (await readApi(p.request, origin + '/api/v1/auth/csrf')).json()).csrfToken;
    const response = await p.request.fetch(origin + '/api/v1' + path, {
      method,
      headers: { Origin: origin, 'x-csrf-token': csrf },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const channels = await (await readApi(page.request, admin + '/api/v1/admin/channels')).json();
  const channel = await (
    await readApi(page.request, admin + '/api/v1/admin/channels/' + channels[0].id)
  ).json();
  const original = channel.models.find((m: { upstreamId: string }) => m.upstreamId === 'auto');
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
    user = await context.newPage();
  user.setDefaultTimeout(30000);
  try {
    await page.getByRole('menuitem', { name: '渠道与模型', exact: true }).click();
    await page.getByRole('button', { name: '配置 auto', exact: true }).click();
    await expect(page.getByLabel('最多参考图数量')).toHaveAttribute('aria-valuemax', '30');
    await page.getByLabel('最多参考图数量').fill('30');
    await page.getByLabel('参考图传输方式').press('ArrowDown');
    await page.getByText('Base64（JSON）', { exact: true }).last().click();
    await page.getByRole('button', { name: '保存模型配置', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '上游模型配置' })).toBeHidden();
    await page.getByRole('menuitem', { name: 'OTA 运营', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'OTA 运营', exact: true })).toBeVisible();
    await expect(page.getByText('OTA 活动分析', { exact: true })).toHaveCount(0);
    await page.getByRole('tab', { name: '提示词模板', exact: true }).click();
    await expect(page.getByText('工具配置', { exact: true })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: '当前版本' })).toHaveCount(0);
    const reviewTemplate = page.getByRole('row', { name: /差评管理/ });
    await expect(reviewTemplate.getByText(/^V\d+$/)).toHaveCount(0);
    await reviewTemplate.getByRole('button', { name: '编辑' }).click();
    const templateDrawer = page.getByRole('dialog', { name: '编辑OTA业务模板' });
    await expect(templateDrawer.getByLabel('模板名称')).not.toHaveValue('');
    await templateDrawer.getByRole('button', { name: '保存草稿', exact: true }).click();
    await expect(page.getByText('OTA 模板草稿已保存', { exact: true })).toBeVisible();
    await templateDrawer.getByRole('button', { name: '发布已保存草稿', exact: true }).click();
    await expect(page.getByText('OTA 业务模板已发布', { exact: true })).toBeVisible();
    await templateDrawer.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('tab', { name: 'OTA平台信息', exact: true }).click();
    await page.getByRole('button', { name: '新建信息', exact: true }).click();
    const informationDialog = page.getByRole('dialog', { name: '新建信息', exact: true });
    await informationDialog.getByLabel('标题', { exact: true }).fill('OTA浏览器平台信息');
    await informationDialog.getByLabel('信息来源', { exact: true }).fill('官方商家公告');
    await informationDialog
      .getByLabel('原文链接（可选）', { exact: true })
      .fill('https://example.com/ota-information');
    await informationDialog
      .getByRole('textbox', { name: '正文', exact: true })
      .fill('这是管理员发布的OTA平台动态。\n正文中的<b>标签</b>按纯文本显示。');
    const otaRichText = informationDialog.getByRole('textbox', { name: '正文', exact: true });
    await otaRichText.press('ControlOrMeta+End');
    await otaRichText.press('Enter');
    await informationDialog.getByLabel('置顶', { exact: true }).click();
    const articlePng = await sharp({
      create: { width: 1200, height: 700, channels: 3, background: '#d9e6ee' },
    })
      .png()
      .toBuffer();
    await page.route('**/api/v1/admin/announcements/assets', (route) => route.abort(), {
      times: 1,
    });
    await informationDialog
      .getByLabel('上传正文图片', { exact: true })
      .setInputFiles({ name: 'article.png', mimeType: 'image/png', buffer: articlePng });
    await expect(
      informationDialog.getByText('图片上传中断，请重试', { exact: true }),
    ).toBeVisible();
    await informationDialog.getByRole('button', { name: '重试上传', exact: true }).click();
    await expect(otaRichText.locator('img')).toHaveCount(1);
    await otaRichText.locator('img').click();
    await informationDialog.getByLabel('图片说明', { exact: true }).fill('平台操作截图');
    await informationDialog.getByLabel('替换正文图片', { exact: true }).setInputFiles({
      name: 'article-replacement.png',
      mimeType: 'image/png',
      buffer: articlePng,
    });
    await expect(
      informationDialog.getByRole('button', { name: '预览正文', exact: true }),
    ).toBeEnabled();
    await otaRichText.press('ControlOrMeta+End');
    await otaRichText.press('Enter');
    await otaRichText.pressSequentially('图片后面的补充说明。');
    await informationDialog.getByRole('button', { name: '预览正文', exact: true }).click();
    const articlePreview = page.getByRole('dialog', { name: '正文预览', exact: true });
    await expect(
      articlePreview.getByRole('img', { name: '平台操作截图', exact: true }),
    ).toBeVisible();
    await articlePreview.screenshot({
      path: testInfo.outputPath('ota-information-body-preview.png'),
    });
    await articlePreview.getByRole('button', { name: '关闭预览', exact: true }).click();
    await expect(articlePreview).toBeHidden();
    let releaseInformationSave!: () => void;
    const informationSaveHold = new Promise<void>((resolve) => {
      releaseInformationSave = resolve;
    });
    await page.route(
      '**/api/v1/admin/announcements',
      async (route) => {
        await informationSaveHold;
        await route.continue();
      },
      { times: 1 },
    );
    const informationSaved = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/admin/announcements') && r.request().method() === 'POST',
    );
    try {
      await informationDialog.getByRole('button', { name: '保存草稿', exact: true }).click();
      // 装饰性 loading 图标不能改变按钮名称；处理中状态单独向辅助技术公开。
      const publish = informationDialog.getByRole('button', { name: '发布信息', exact: true });
      await expect(publish).toBeVisible();
      await expect(publish).toHaveAttribute('aria-busy', 'true');
    } finally {
      releaseInformationSave();
    }
    expect((await informationSaved).status()).toBe(201);
    await expect(informationDialog).toBeHidden();
    const informationRow = page.getByRole('row').filter({ hasText: 'OTA浏览器平台信息' });
    await expect(informationRow).toContainText('草稿');
    await informationRow.getByRole('button', { name: '编辑', exact: true }).click();
    const publishInformation = page
      .getByRole('dialog', { name: '编辑信息', exact: true })
      .getByRole('button', { name: '发布信息', exact: true });
    await expect(publishInformation).toHaveAttribute('aria-busy', 'false');
    const informationPublished = page.waitForResponse(
      (r) => r.url().includes('/api/v1/admin/announcements/') && r.request().method() === 'PATCH',
    );
    await publishInformation.click();
    expect((await informationPublished).status()).toBe(200);
    await expect(page.getByRole('dialog', { name: '编辑信息', exact: true })).toBeHidden();
    await expect(informationRow).toContainText('展示中');
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1050 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await page.screenshot({
      path: testInfo.outputPath('ota-information-admin.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('tab', { name: 'AI规则库', exact: true }).click();
    await expect(page.getByText(/申诉规则（待核验）/)).toHaveCount(0);
    const builtinRuleRow = page.getByRole('row').filter({ hasText: '携程差评申诉参考' });
    await expect(builtinRuleRow).toContainText('管理员添加');
    await expect(page.getByText(/内置资料|内置v1/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: '查看原始资料', exact: true })).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('ota-builtin-rules-admin.png'),
      fullPage: true,
    });
    await builtinRuleRow.getByRole('button', { name: '编辑', exact: true }).click();
    const builtinEditor = page.getByRole('dialog', { name: '编辑规则', exact: true });
    await expect(builtinEditor).not.toContainText('内置');
    await builtinEditor
      .getByLabel('来源链接（或上传原文截图）')
      .fill('https://example.com/review-policy');
    await builtinEditor.getByLabel('发布日期', { exact: true }).fill('2026-01-01');
    await builtinEditor.getByLabel('生效日期', { exact: true }).fill('2026-01-01');
    await expect(builtinEditor.getByLabel('历史版本（载入为编辑内容）')).toHaveCount(0);
    await expect(builtinEditor.getByLabel('审核后的解读 / AI分析依据')).toHaveCount(0);
    await builtinEditor
      .getByText('场景参考案例（仅辅助分析，不是本次事件事实）', { exact: true })
      .click();
    await expect(builtinEditor.getByLabel('场景描述').first()).not.toHaveValue('');
    const caseGuidance = builtinEditor.getByLabel('分析要点与待准备材料').first();
    await caseGuidance.fill((await caseGuidance.inputValue()) + '修订需依据本次材料。');
    await page.screenshot({
      path: testInfo.outputPath('ota-builtin-editor-admin.png'),
      fullPage: true,
    });
    const savedBuiltin = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/admin/ota/rules/') &&
        r.url().endsWith('/versions') &&
        r.request().method() === 'POST',
    );
    await builtinEditor.getByRole('button', { name: '保存草稿', exact: true }).click();
    const builtinDrafts = (await (await savedBuiltin).json()) as {
      platform: string;
      kind: string;
      draft: { examples: { guidance: string }[] };
    }[];
    const builtinDraft = builtinDrafts.find(
      (r) => r.platform === 'ctrip' && r.kind === 'APPEAL',
    )!.draft;
    expect(builtinDraft.examples).toHaveLength(10);
    expect(builtinDraft.examples[0]!.guidance).toContain('修订需依据本次材料');
    await expect(
      builtinEditor.getByRole('button', { name: '保存草稿', exact: true }),
    ).toHaveAttribute('aria-busy', 'false');
    await builtinEditor.getByRole('button', { name: '关闭', exact: true }).click();
    await builtinRuleRow.getByRole('button', { name: '发布已审核规则', exact: true }).click();
    await expect(builtinRuleRow).not.toContainText('有草稿');
    await builtinRuleRow.getByRole('button', { name: '撤回', exact: true }).click();
    await expect(builtinRuleRow).toContainText('已撤回');
    await page.getByRole('button', { name: '新增规则', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '新增规则' });
    await dialog.getByLabel('规则标识').fill('ota-browser-reference');
    await dialog.getByLabel('规则标题').fill('OTA浏览器规则');
    await dialog.getByLabel('来源链接（或上传原文截图）').fill('https://example.com/ota-policy');
    await dialog.getByLabel('发布日期', { exact: true }).fill('2026-01-01');
    await dialog.getByLabel('生效日期', { exact: true }).fill('2026-01-01');
    await dialog.getByLabel('规则原文与分类条件').fill('浏览器测试规则示例，不代表真实平台政策。');
    const savedRule = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/admin/ota/rules') && r.request().method() === 'POST',
    );
    // 暂停保存请求，验证加载图标出现时按钮名称仍稳定，且明确标记忙碌状态。
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const ruleSaveRoute = '**/api/v1/admin/ota/rules';
    await page.route(ruleSaveRoute, async (route) => {
      if (route.request().method() === 'POST') await saveGate;
      await route.continue();
    });
    try {
      const save = dialog.getByRole('button', { name: '保存草稿', exact: true });
      await save.click();
      await expect(save).toHaveAttribute('aria-busy', 'true');
    } finally {
      releaseSave();
    }
    expect((await savedRule).status()).toBe(201);
    await page.unroute(ruleSaveRoute);
    const editedDialog = page.getByRole('dialog', { name: '编辑规则' });
    await expect(
      editedDialog.getByRole('button', { name: '保存草稿', exact: true }),
    ).toHaveAttribute('aria-busy', 'false');
    await editedDialog.getByRole('button', { name: '关闭', exact: true }).click();
    const ruleRow = page.getByRole('row').filter({ hasText: 'OTA浏览器规则' });
    await ruleRow.getByRole('button', { name: '发布已审核规则', exact: true }).click();
    await expect(ruleRow).toContainText('已发布');
    const ruleDeleted = page.waitForResponse(
      (r) => r.url().includes('/api/v1/admin/ota/rules/') && r.request().method() === 'DELETE',
    );
    await ruleRow.getByRole('button', { name: '删除', exact: true }).click();
    expect((await ruleDeleted).status()).toBe(200);
    await expect(ruleRow).toHaveCount(0);
    await page.reload();
    await page.getByRole('tab', { name: 'AI规则库', exact: true }).click();
    await expect(ruleRow).toHaveCount(0);
    await register(user, 'ota_browser_user');
    await user.goto(web + '/dashboard/ota?tab=rules');
    await expect(user).toHaveURL(web + '/dashboard/ota');
    await expect(
      user.locator('.ota-nav').getByRole('button', { name: '平台规则', exact: true }),
    ).toHaveCount(0);
    await expect(user.locator('.ota-information')).toContainText('OTA浏览器平台信息');
    await expect(user.getByText('OTA浏览器规则', { exact: true })).toHaveCount(0);
    const informationLink = user
      .locator('.ota-information-row')
      .filter({ hasText: 'OTA浏览器平台信息' });
    const informationHref = (await informationLink.getAttribute('href'))!;
    await informationLink.click();
    await expect(user.locator('.breadcrumb')).toContainText('OTA 运营');
    await expect(
      user
        .getByRole('navigation', { name: '控制台导航', exact: true })
        .getByRole('link', { name: 'OTA 运营', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(
      user.getByRole('heading', { name: 'OTA浏览器平台信息', exact: true }),
    ).toBeVisible();
    await expect(user.locator('.announcement-rich-body')).toContainText('<b>标签</b>');
    await expect(user.locator('.announcement-rich-body')).toContainText('图片后面的补充说明。');
    const publishedImage = user
      .locator('.announcement-rich-body')
      .getByRole('img', { name: '平台操作截图', exact: true });
    await expect
      .poll(() =>
        publishedImage.evaluate(
          (img: HTMLImageElement) => img.complete && img.naturalWidth === 1200,
        ),
      )
      .toBe(true);
    await user.getByRole('button', { name: '放大图片：平台操作截图', exact: true }).click();
    await expect(user.getByRole('dialog', { name: '图片预览', exact: true })).toBeVisible();
    await user.keyboard.press('Escape');
    await expect(
      user.getByRole('button', { name: '放大图片：平台操作截图', exact: true }),
    ).toBeFocused();

    await expect(user.getByRole('link', { name: '查看原文', exact: true })).toHaveAttribute(
      'href',
      'https://example.com/ota-information',
    );
    await user.reload();
    await expect(
      user.getByRole('heading', { name: 'OTA浏览器平台信息', exact: true }),
    ).toBeVisible();
    for (const width of [320, 390, 768, 1440]) {
      await user.setViewportSize({ width, height: 1050 });
      expect(await user.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await user.screenshot({
        path: testInfo.outputPath('ota-information-' + width + '.png'),
        fullPage: true,
        animations: 'disabled',
      });
    }
    await user.getByRole('link', { name: '返回平台信息', exact: true }).click();
    await expect(user.locator('.breadcrumb')).toContainText('OTA 运营');
    await expect(user.locator('.ota-information-row')).toHaveCount(1);
    await user.getByRole('link', { name: '返回OTA工作台', exact: true }).click();
    await user.locator('.ota-nav').getByRole('button', { name: '差评管理', exact: true }).click();
    const uploadTitle = user.locator('.ota-input-panel .reference-picker legend .rp-title');
    const sameEventNotice = '（请上传同一事件的图片，不同事件请分开提交）';
    await expect(uploadTitle).toContainText('差评截图');
    await expect(uploadTitle).toContainText(sameEventNotice);
    await expect(uploadTitle.locator('.ota-required-mark')).toHaveText('*');
    await expect(user.getByLabel('事件补充说明（选填）')).not.toHaveAttribute('required');
    await user
      .getByRole('group', { name: '来源平台', exact: true })
      .getByRole('button', { name: '飞猪', exact: true })
      .click();
    await user.getByRole('button', { name: '查看示例', exact: true }).click();
    const exampleDialog = user.getByRole('dialog', { name: '差评截图上传示例', exact: true });
    await expect(exampleDialog.getByRole('button', { name: '飞猪', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    for (const [id, name] of [
      ['ctrip', '携程'],
      ['meituan', '美团'],
      ['douyin', '抖音'],
      ['feizhu', '飞猪'],
    ]) {
      await exampleDialog.getByRole('button', { name, exact: true }).click();
      const image = exampleDialog.getByRole('img', { name: name + '差评截图示例' });
      await expect(image).toHaveAttribute('src', '/ota/examples/' + id + '.png');
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
        .toBe(true);
    }
    for (const width of [1440, 390, 320]) {
      await user.setViewportSize({ width, height: 940 });
      await exampleDialog.getByRole('button', { name: '放大查看', exact: true }).click();
      await user.screenshot({
        path: testInfo.outputPath('ota-upload-example-zoom-' + width + '.png'),
        fullPage: true,
      });
      expect(
        await user.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      await exampleDialog.getByRole('button', { name: '适应窗口', exact: true }).click();
      await user.screenshot({
        path: testInfo.outputPath('ota-upload-example-' + width + '.png'),
        fullPage: true,
      });
    }
    await user.keyboard.press('Escape');
    await expect(exampleDialog).toHaveCount(0);
    await expect(
      user
        .getByRole('group', { name: '来源平台', exact: true })
        .getByRole('button', { name: '飞猪', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(user.getByRole('button', { name: '查看示例', exact: true })).toBeFocused();
    expect((await (await readApi(user.request, web + '/api/v1/materials')).json()).total).toBe(0);
    expect((await (await readApi(user.request, web + '/api/v1/ota/creations')).json()).total).toBe(
      0,
    );
    await user.setViewportSize({ width: 1440, height: 940 });
    await user.locator('.ota-nav').getByRole('button', { name: '工作台', exact: true }).click();
    const plan = (
      await write(page, admin, '/admin/billing/plans', {
        code: 'ota-browser-plan',
        name: 'OTA浏览器套餐',
        enabled: true,
        periodCredits: '100',
        priceMinor: '100',
      })
    ).find((p: { code: string }) => p.code === 'ota-browser-plan');
    const order = await write(user, web, '/billing/orders', {
      planId: plan.id,
      planRevision: plan.revision,
      idempotencyKey: crypto.randomUUID(),
      acceptBillingRules: true,
    });
    await write(page, admin, '/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '100',
      reason: 'OTA浏览器测试收款',
    });
    await user.goto(web + '/dashboard/ota?tab=campaign');
    await expect(user.locator('.ota-tool')).toHaveCount(3);
    await expect(user).toHaveURL(web + '/dashboard/ota');
    await expect(user.getByRole('heading', { name: 'OTA 运营', exact: true })).toBeVisible();
    await expect(user.getByRole('button', { name: 'OTA 活动分析', exact: true })).toHaveCount(0);
    for (const width of [390, 1440]) {
      await user.setViewportSize({ width, height: 1050 });
      expect(await user.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await user.screenshot({
        path: testInfo.outputPath('ota-workbench-' + width + '.png'),
        animations: 'disabled',
        fullPage: true,
      });
    }
    await user.locator('.ota-nav').getByRole('button', { name: '差评管理', exact: true }).click();
    await expect(user.getByLabel('分析模型', { exact: true })).toHaveCount(0);
    const photo = await sharp({
      create: { width: 800, height: 600, channels: 3, background: '#d5d2c7' },
    })
      .png()
      .toBuffer();
    await user
      .locator('input[type=file]')
      .setInputFiles({ name: 'review.png', mimeType: 'image/png', buffer: photo });
    await expect(user.locator('.reference-count')).toHaveText('1 / 30');
    await user.getByLabel('事件补充说明（选填）').fill('客人反馈隔音问题，前台已经协助换房。');
    await user.getByRole('button', { name: '开始分析', exact: true }).click();
    await expect(user.getByRole('heading', { name: '公开回复', exact: true })).toBeVisible();
    await expect(user.locator('.ota-output')).toContainText('感谢您的反馈');
    await expect(user.locator('.ota-output .badge')).toHaveText('暂不建议申诉');
    await expect(user.locator('.ota-output')).toContainText('补充完整评价截图和订单沟通记录');
    await expect(user.getByRole('heading', { name: '注意事项', exact: true })).toBeVisible();
    await expect(
      user.getByText('暂无适用参考规则，AI将结合评价和补充材料提供回复及申诉建议。'),
    ).toHaveCount(0);
    await expect(user.locator('.ota-rule-basis')).toHaveCount(0);
    await user.reload();
    await expect(user.getByRole('heading', { name: '公开回复', exact: true })).toBeVisible();
    await user.getByRole('button', { name: '人工编辑', exact: true }).click();
    await user.getByLabel('公开回复', { exact: true }).fill('感谢反馈，我们将继续改善服务。');
    await expect(user.getByLabel('申诉建议', { exact: true }).locator('option')).toHaveText([
      '请选择申诉建议',
      '建议申诉',
      '暂不建议申诉',
    ]);
    await user.getByLabel('申诉建议', { exact: true }).selectOption('建议申诉');
    await user.getByLabel('建议分类', { exact: true }).fill('评价与订单记录不符');
    await user.getByLabel('申诉文案', { exact: true }).fill('请结合订单沟通记录复核评价。');
    await user.getByRole('button', { name: '保存编辑', exact: true }).click();
    await expect(user.locator('.ota-output')).toContainText('我们将继续改善服务');
    await expect(user.locator('.ota-output .badge')).toHaveText('建议申诉');
    await expect(user.locator('.ota-output')).toContainText('评价与订单记录不符');
    await user.reload();
    await expect(user.locator('.ota-output')).toContainText('我们将继续改善服务');
    await expect(user.locator('.ota-output .badge')).toHaveText('建议申诉');
    const downloading = user.waitForEvent('download');
    await user.getByRole('button', { name: '下载TXT', exact: true }).click();
    const downloaded = await downloading;
    const exported = await readFile((await downloaded.path())!, 'utf8');
    expect(exported).toContain('申诉建议：建议申诉');
    expect(exported).toContain('建议分类：评价与订单记录不符');
    for (const width of [1440, 390]) {
      await user.setViewportSize({ width, height: 1050 });
      if (width < 760) await user.getByRole('button', { name: '结果与版本', exact: true }).click();
      expect(await user.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await user.screenshot({
        path: testInfo.outputPath('ota-review-' + width + '.png'),
        animations: 'disabled',
        fullPage: true,
      });
    }
    await user.setViewportSize({ width: 1440, height: 1050 });
    await user
      .locator('.ota-nav')
      .getByRole('button', { name: '异常行为报备', exact: true })
      .click();
    await expect(uploadTitle).toContainText('参考图片（选填）');
    await expect(uploadTitle).toContainText(sameEventNotice);
    await expect(user.getByLabel('事件经过', { exact: true })).toHaveAttribute('required', '');
    await expect(user.locator('.ota-label-row .ota-required-mark')).toHaveText('*');
    await expect(user.locator('.ota-empty .brand')).toBeVisible();
    await expect(user.locator('.ota-empty a.brand')).toHaveCount(0);
    await expect(user.getByLabel('分析模型', { exact: true })).toHaveCount(0);
    await user
      .getByLabel('事件经过', { exact: true })
      .fill('凌晨客人在走廊喧哗，值班人员到场劝阻后停止。');
    await user.getByRole('button', { name: '开始分析', exact: true }).click();
    await expect(user.locator('.ota-output')).toContainText('扰乱公共秩序与安全');
    let releaseCatalog!: () => void;
    const catalogHold = new Promise<void>((resolve) => {
      releaseCatalog = resolve;
    });
    await user.route('**/api/v1/ota/catalog', async (route) => {
      await catalogHold;
      await route.continue();
    });
    await user.goto(web + '/dashboard/ota');
    const listingNavigation = user
      .locator('.ota-nav')
      .getByRole('button', { name: '详情页长图', exact: true });
    try {
      await expect(listingNavigation).toBeDisabled();
    } finally {
      releaseCatalog();
    }
    await listingNavigation.click();
    await user.unroute('**/api/v1/ota/catalog');
    await expect(user.locator('.ota-empty .brand')).toBeVisible();
    await expect(user.locator('.ota-empty a.brand')).toHaveCount(0);
    const titleField = user.getByLabel('酒店标题', { exact: true });
    const descField = user.getByLabel('酒店介绍', { exact: true });
    await expectTextFocus(titleField);
    await expectTextFocus(descField);
    const titleBox = await titleField.boundingBox();
    const descBox = await descField.boundingBox();
    expect(titleBox && descBox && Math.abs(titleBox.width - descBox.width) <= 2).toBe(true);
    await expect(user.locator('.ota-field-block').filter({ has: descField })).not.toContainText(
      '字',
    );
    const listingBlocks = user.locator('.ota-listing-block');
    await expect(listingBlocks).toHaveCount(6);
    for (let i = 0; i < 6; i++) {
      const box = await listingBlocks.nth(i).boundingBox();
      expect(box && box.height < 56).toBe(true);
    }
    const saveDraftBtn = user.getByRole('button', { name: '保存文字与选图', exact: true });
    const renderBtn = user.getByRole('button', { name: '生成排版', exact: true });
    const saveBox = await saveDraftBtn.boundingBox();
    const renderBox = await renderBtn.boundingBox();
    expect(saveBox && renderBox && Math.abs(saveBox.height - renderBox.height) <= 2).toBe(true);
    await expect(saveDraftBtn).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(renderBtn).toHaveCSS('background-color', 'rgb(23, 23, 23)');
    await titleField.fill('安然入宿');
    await descField.fill('以温润空间与细致服务，照顾每一段旅途。');
    await user
      .locator('.ota-input-panel input[type=file]')
      .first()
      .setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: photo });
    await expect(user.locator('.ota-input-panel .reference-count').first()).toHaveText('1 / 1');
    const photoPicker = user.getByRole('dialog', { name: '从素材库选择', exact: true });
    await user
      .locator('.ota-input-panel .reference-picker-compact')
      .filter({ has: user.locator('legend', { hasText: '头图' }) })
      .getByRole('button', { name: '从素材库选择', exact: true })
      .click();
    await expect(photoPicker).toContainText('选择用于详情页头图的照片。');
    await expect(photoPicker).not.toContainText('Logo');
    await photoPicker.getByRole('button', { name: '使用所选头图', exact: true }).click();
    await user
      .locator('.ota-input-panel .reference-picker-compact')
      .filter({ has: user.locator('legend', { hasText: '概览照片' }) })
      .getByRole('button', { name: '从素材库选择', exact: true })
      .click();
    await expect(photoPicker).toContainText('选择用于当前模块的照片。');
    await expect(photoPicker).not.toContainText('Logo');
    await expect(
      photoPicker.getByRole('button', { name: '添加所选照片（0）', exact: true }),
    ).toBeVisible();
    await photoPicker.getByRole('button', { name: '取消', exact: true }).click();
    await user.getByRole('checkbox', { name: '酒店住宿', exact: true }).check();
    await user.getByRole('checkbox', { name: '酒店餐饮', exact: true }).check();
    const accommodationEditor = user.locator('.ota-listing-block').filter({
      has: user.getByRole('checkbox', { name: '酒店住宿', exact: true }),
    });
    const diningEditor = user.locator('.ota-listing-block').filter({
      has: user.getByRole('checkbox', { name: '酒店餐饮', exact: true }),
    });
    const accommodationDesc = accommodationEditor.getByLabel('描述', { exact: true });
    await expect(
      user.locator('.ota-field-block').filter({ has: user.locator('#ota-sec-desc-accommodation') }),
    ).not.toContainText('字');
    await accommodationDesc.fill('有大床房和亲子房，房间有电视及独立卫浴。');
    await diningEditor.getByLabel('描述', { exact: true }).fill('提供餐饮服务。');
    await user.getByRole('button', { name: '保存文字与选图', exact: true }).click();
    await expect(user.getByText('已免费保存详情页', { exact: true })).toBeVisible();
    await expect(user.getByLabel('分析模型', { exact: true })).toHaveCount(0);
    await user.getByRole('button', { name: 'AI整体优化', exact: true }).click();
    await expect(user.locator('.ota-optimized')).toContainText('安然入宿，感受城市温度');
    await expect(user.getByRole('region', { name: '酒店住宿优化建议', exact: true })).toBeVisible();
    await expect(user.getByRole('region', { name: '酒店餐饮优化建议', exact: true })).toBeVisible();
    await expect(user.getByRole('list', { name: '酒店住宿卖点', exact: true })).toContainText(
      '实景展示',
    );
    await expect(user.locator('.ota-optimized details')).toHaveCount(0);
    await user
      .locator('.ota-optimized')
      .screenshot({ path: testInfo.outputPath('ota-all-advice.png'), animations: 'disabled' });
    await expect(user.getByLabel('酒店标题', { exact: true })).toHaveValue('安然入宿');
    await user.getByRole('button', { name: '采用到编辑区', exact: true }).click();
    await expect(user.getByLabel('酒店标题', { exact: true })).toHaveValue(
      '安然入宿，感受城市温度',
    );
    await expect(user.locator('.ota-optimized')).toContainText('已采用并保存');
    await expect(user.locator('.ota-long-result')).not.toContainText('预览待更新');
    await user.reload();
    await expect(user.getByLabel('酒店标题', { exact: true })).toHaveValue(
      '安然入宿，感受城市温度',
    );
    await accommodationEditor.getByLabel('模块标题', { exact: true }).fill('');
    await accommodationEditor.getByRole('button', { name: 'AI优化此模块', exact: true }).click();
    await expect(user.locator('.ota-optimized')).toContainText('本次优化：酒店住宿');
    await expect(user.getByRole('region', { name: '酒店住宿优化建议', exact: true })).toBeVisible();
    await expect(user.getByRole('region', { name: '酒店餐饮优化建议', exact: true })).toHaveCount(
      0,
    );
    await expect(user.getByRole('region', { name: '酒店介绍优化建议', exact: true })).toHaveCount(
      0,
    );
    await expect(user.locator('.ota-optimized')).not.toContainText('建议标题：');
    await expect(user.locator('.ota-optimized')).toContainText('给相聚留一段自在时光');
    await user.reload();
    await expect(user.locator('.ota-optimized')).toContainText('本次优化：酒店住宿');
    await expect(user.getByRole('region', { name: '酒店餐饮优化建议', exact: true })).toHaveCount(
      0,
    );
    await user.getByLabel('酒店介绍', { exact: true }).fill('用户在应用前手工修改的酒店介绍。');
    await diningEditor.getByLabel('描述', { exact: true }).fill('用户在应用前手工修改的餐饮介绍。');
    await user.getByRole('button', { name: '采用酒店住宿建议', exact: true }).click();
    await expect(accommodationEditor.getByLabel('模块标题', { exact: true })).toHaveValue(
      '从容停驻',
    );
    await expect(accommodationEditor.getByLabel('描述', { exact: true })).toHaveValue(
      '让旅途在此从容停驻，给相聚留一段自在时光。',
    );
    await expect(diningEditor.getByLabel('描述', { exact: true })).toHaveValue(
      '用户在应用前手工修改的餐饮介绍。',
    );
    await expect(user.getByLabel('酒店介绍', { exact: true })).toHaveValue(
      '用户在应用前手工修改的酒店介绍。',
    );
    await expect(user.locator('.ota-optimized')).toContainText('已采用并保存');
    await expect(user.locator('.ota-long-result')).not.toContainText('预览待更新');
    await user.locator('.ota-optimized').screenshot({
      path: testInfo.outputPath('ota-scoped-advice.png'),
      animations: 'disabled',
    });
    await user.getByRole('button', { name: '生成排版', exact: true }).click();
    await expect(user.getByRole('img', { name: '酒店详情页长图成品', exact: true })).toBeVisible({
      timeout: 30000,
    });
    const created = user.url();
    await user.reload();
    await expect(user.getByRole('img', { name: '酒店详情页长图成品', exact: true })).toBeVisible();
    await expect(user.locator('.ota-canvas-dims')).toBeVisible();
    await expect(
      user.locator('.ota-image-result').getByRole('button', { name: '适应窗口', exact: true }),
    ).toHaveCount(0);
    await expect(user.locator('.ota-image-result')).toContainText('1:1 原尺寸');
    const canvasMetrics = await user.locator('.ota-canvas-frame').evaluate((frame) => {
      const img = frame.querySelector('img');
      if (!img) throw new Error('missing canvas image');
      const rect = img.getBoundingClientRect();
      return {
        clientWidth: frame.clientWidth,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        renderedWidth: rect.width,
        renderedHeight: rect.height,
      };
    });
    expect(canvasMetrics.naturalWidth).toBe(1000);
    expect(canvasMetrics.renderedWidth).toBeGreaterThan((canvasMetrics.clientWidth - 28) * 0.9);
    const naturalRatio = canvasMetrics.naturalWidth / canvasMetrics.naturalHeight;
    const renderedRatio = canvasMetrics.renderedWidth / canvasMetrics.renderedHeight;
    expect(Math.abs(renderedRatio - naturalRatio) / naturalRatio).toBeLessThan(0.02);
    for (const width of [1440, 768, 390]) {
      await user.setViewportSize({ width, height: 1050 });
      if (width < 760) await user.getByRole('button', { name: '结果与版本', exact: true }).click();
      expect(await user.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await user.screenshot({
        path: testInfo.outputPath('ota-listing-' + width + '.png'),
        animations: 'disabled',
        fullPage: true,
      });
    }
    await user.setViewportSize({ width: 1440, height: 1100 });
    await user.getByRole('button', { name: '情侣风', exact: true }).click();
    await expect(user.locator('.ota-long-result')).toContainText('预览待更新');
    await user.getByRole('button', { name: '生成排版', exact: true }).click();
    await expect(user).not.toHaveURL(created);
    await expect(user.getByRole('img', { name: '酒店详情页长图成品', exact: true })).toBeVisible({
      timeout: 30000,
    });
    await user.locator('.ota-nav').getByRole('button', { name: '运营记录', exact: true }).click();
    await expect(user.locator('.ota-records article')).toHaveCount(3);
    expect((await readApi(user.request, web + '/api/v1/ota/rules')).status()).toBe(404);
    await page.getByRole('tab', { name: 'OTA平台信息', exact: true }).click();
    await informationRow.getByRole('button', { name: '撤下', exact: true }).click();
    await expect(informationRow).toContainText('草稿');
    await user.goto(web + informationHref);
    await expect(user.locator('.ota-page').getByRole('alert')).toContainText('公告不存在或已撤下');
    await page.getByRole('tab', { name: '运行记录', exact: true }).click();
    await expect(page.getByText('SUCCEEDED', { exact: true }).first()).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('ota-admin.png'),
      animations: 'disabled',
      fullPage: true,
    });
  } finally {
    const current = await (
      await readApi(page.request, admin + '/api/v1/admin/channels/' + channel.id)
    ).json();
    await write(
      page,
      admin,
      '/admin/channels/' + channel.id + '/models/' + original.id,
      {
        configurationVersion: current.configurationVersion,
        model: {
          upstreamId: original.upstreamId,
          protocol: original.protocol,
          capabilities: original.capabilities,
          imageInput: original.imageInput,
          maxReferenceImages: original.maxReferenceImages,
          imageSizes: original.imageSizes,
          defaultImageSize: 'auto',
          enabled: original.enabled,
        },
      },
      'PATCH',
    );
    await context.close();
  }
});

test('文本和图片生成、私有下载及失败免收重试', async ({ page, browser }, testInfo) => {
  test.setTimeout(60000);
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('menuitem', { name: '渠道与模型', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '生成工作台', exact: true })).toHaveCount(0);
  async function write(path: string, body: object, method = 'POST') {
    const csrf = (await (await readApi(page.request, `${admin}/api/v1/auth/csrf`)).json())
      .csrfToken;
    const res = await page.request.fetch(`${admin}/api/v1${path}`, {
      method,
      headers: { Origin: admin, 'x-csrf-token': csrf, 'Content-Type': 'application/json' },
      data: body,
    });
    expect(res.ok()).toBe(true);
    return res.json();
  }
  const channels = await (await readApi(page.request, `${admin}/api/v1/admin/channels`)).json();
  const channel = await (
    await readApi(page.request, `${admin}/api/v1/admin/channels/${channels[0].id}`)
  ).json();
  const upstreamImage = channel.models.find(
    (m: { upstreamId: string }) => m.upstreamId === 'gpt-image-2',
  );
  await write(
    `/admin/channels/${channel.id}/models/${upstreamImage.id}`,
    {
      configurationVersion: channel.configurationVersion,
      model: {
        upstreamId: upstreamImage.upstreamId,
        imageInput: 'auto',
        maxReferenceImages: 9,
        protocol: 'images_generations',
        capabilities: ['image-generation'],
        enabled: true,
      },
    },
    'PATCH',
  );
  const models = await (await readApi(page.request, `${admin}/api/v1/admin/models`)).json();
  const imageModel = models.find((m: { slug: string }) => m.slug === 'hotel-image');
  await write(`/admin/models/${imageModel.id}/routes`, {
    providerModelId: upstreamImage.id,
    priority: 100,
    enabled: true,
  });
  await write(`/admin/models/${imageModel.id}`, { enabled: true }, 'PATCH');
  await setGlobalModels(page, { imageModelId: imageModel.id });
  const plans = await (await readApi(page.request, `${admin}/api/v1/billing/plans`)).json();
  const plan = plans.find((p: { code: string }) => p.code === 'browser_starter');
  const order = await write('/billing/orders', {
    planId: plan.id,
    planRevision: plan.revision,
    idempotencyKey: crypto.randomUUID(),
    acceptBillingRules: true,
  });
  await write(`/admin/billing/orders/${order.id}/confirm`, {
    amountMinor: '1500',
    reason: '管理员个人套餐测试收款',
  });
  const context = await browser.newContext();
  const subscriber = await context.newPage();
  try {
    await login(subscriber, 'billing_browser_user');
    await expectAssistant(subscriber, 'billing_browser_user');
    const submitted: Record<string, unknown>[] = [];
    subscriber.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/v1/generations' && request.method() === 'POST')
        submitted.push(request.postDataJSON() as Record<string, unknown>);
      if (
        new URL(request.url()).pathname === '/api/v1/visual-factory/creations' &&
        request.method() === 'POST'
      )
        submitted.push(request.postDataJSON().form as Record<string, unknown>);
      expect(new URL(request.url()).pathname).not.toBe('/api/v1/generations/quote');
    });
    const text = await createText(subscriber, '写一份酒店营销方案');
    expect(text).toMatchObject({ status: 'SUCCEEDED', text: '酒店营销方案', charged: '0.01' });
    await subscriber.goto(`${web}/dashboard/visual-factory`);
    await subscriber.getByRole('button', { name: /自由创作/ }).click();
    await subscriber.getByRole('button', { name: /新建自定义卡片/ }).click();
    await subscriber.getByLabel('创作描述').fill('清晨的酒店庭院');
    await expect(subscriber.getByRole('button', { name: '自动', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await subscriber.getByRole('button', { name: '更多', exact: true }).click();
    await expect(subscriber.locator('.vf-size-options button[aria-pressed]')).toHaveCount(11);
    // 全局图片模型支持参考图，表单就绪后显示上传入口，生成不要求先上传。
    await expect(subscriber.getByLabel('上传参考图', { exact: true })).toHaveCount(1);
    await expect(subscriber.getByLabel('生成模型')).toHaveCount(0);
    await subscriber.getByRole('button', { name: /生成图片/ }).click();
    const imageResult = subscriber.getByRole('region', { name: '生成结果' });
    await expect(imageResult.getByText('已完成', { exact: true })).toBeVisible({ timeout: 15000 });
    expect(submitted).toHaveLength(1);
    for (const body of submitted) {
      expect(body).not.toHaveProperty('modelId');
      expect(body).not.toHaveProperty('maxCredits');
      expect(body).not.toHaveProperty('priceVersionId');
    }
    expect(submitted[0]!.size).toBe('auto');
    const image = imageResult.getByRole('img', { name: '本次生成的图片' });
    await expect(image).toBeVisible();
    const downloadResponse = await readApi(
      subscriber.request,
      new URL((await image.getAttribute('src'))!, web).href,
      { timeout: 5000 },
    );
    expect(downloadResponse.ok()).toBe(true);
    expect((await downloadResponse.body()).length).toBeGreaterThan(0);
    await expect
      .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
    await subscriber.screenshot({
      path: testInfo.outputPath('image-generation.png'),
      fullPage: true,
    });
    const history = await (await readApi(subscriber.request, `${web}/api/v1/generations`)).json();
    const imageRequest = history.items.find((r: { kind: string }) => r.kind === 'image-generation');
    expect(imageRequest.charged).toBe('50.00');
    const anonymous = await browser.newContext();
    try {
      expect(
        (
          await readApi(
            anonymous.request,
            `${web}/api/v1/generations/assets/${imageRequest.assets[0].id}/download`,
          )
        ).status(),
      ).toBe(401);
    } finally {
      await anonymous.close();
    }
    const balance = await (
      await readApi(subscriber.request, `${web}/api/v1/billing/summary`)
    ).json();
    expect(balance.available).toBe('49.99');
    await subscriber.setViewportSize({ width: 390, height: 844 });
    expect(
      await subscriber.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await subscriber.screenshot({
      path: testInfo.outputPath('image-generation-mobile.png'),
      fullPage: true,
    });
    let failedId: string;
    expect(
      (await subscriber.request.post('http://127.0.0.1:43401/upstream/missing-usage')).ok(),
    ).toBe(true);
    try {
      const failed = await createText(subscriber, '核对缺失用量的酒店营销方案');
      failedId = failed.id;
      expect(failed).toMatchObject({ status: 'FAILED', charged: '0.00' });
    } finally {
      await subscriber.request.delete('http://127.0.0.1:43401/upstream/missing-usage');
    }
    const beforeRetry = await (
      await readApi(subscriber.request, web + '/api/v1/billing/summary')
    ).json();
    expect(beforeRetry.available).toBe('49.99');
    const retried = await createText(subscriber, '核对缺失用量的酒店营销方案');
    expect(retried.id).not.toBe(failedId);
    expect(retried).toMatchObject({ status: 'SUCCEEDED', text: '酒店营销方案', charged: '0.01' });
    await page.getByRole('menuitem', { name: '渠道与模型', exact: true }).click();
    await page.getByRole('tab', { name: '超时核对', exact: true }).click();
    await expect(page.getByRole('region', { name: '超时核对', exact: true })).toContainText(
      '暂无待核对请求',
    );
    expect(
      (await (await readApi(page.request, `${admin}/api/v1/billing/summary`)).json()).available,
    ).toBe('100.00');
  } finally {
    await context.close();
  }
});

test('素材库与配额、超过 64 KiB 上传、九图有序选择、看图问答与图片复用删除', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120000);
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '渠道与模型', exact: true }).click();
  for (const name of ['auto', 'gpt-image-2']) {
    await page.getByRole('button', { name: `配置 ${name}`, exact: true }).click();
    await page.getByLabel('参考图传输方式').press('ArrowDown');
    await page
      .getByText(name === 'auto' ? '自动：CDN URL / Base64（JSON）' : '文件表单（仅图片编辑）', {
        exact: true,
      })
      .last()
      .click();
    await expect(page.getByLabel('每张参考图输入 Token 预算')).toHaveCount(0);
    await page.getByLabel('最多参考图数量').fill('9');
    if (name === 'gpt-image-2') {
      const dialog = page.getByRole('dialog', { name: '上游模型配置' });
      await expect(dialog.getByRole('checkbox')).toHaveCount(10);
      await page.getByRole('checkbox', { name: '支持 16:9', exact: true }).uncheck();
      await page.getByRole('checkbox', { name: '支持 16:9', exact: true }).check();
      await expect(page.getByLabel('默认输出比例')).toHaveCount(0);
      await expect(dialog).toContainText('默认自动');
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: testInfo.outputPath(`image-size-config-${width}.png`),
          animations: 'disabled',
        });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    await page.getByRole('button', { name: '保存模型配置', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '上游模型配置' })).toBeHidden();
  }
  await page.getByRole('tab', { name: '平台模型与价格', exact: true }).click();
  const slowPriceModalMotion = await page.addStyleTag({
    content:
      '.model-settings-drawer .ant-drawer-content-wrapper { transition-delay: 200ms !important; transition-duration: 800ms !important; }',
  });
  await page.getByRole('button', { name: '路由与价格 酒店图片', exact: true }).click();
  await selectModelPriceTab(page, '酒店图片');
  await slowPriceModalMotion.evaluate((element) => {
    element.parentNode?.removeChild(element);
  });
  await expect(page.getByLabel('参考图生成积分（可选）')).toHaveCount(0);
  await page.getByLabel('每张图片积分').fill('10');
  await page.getByRole('button', { name: '保存价格', exact: true }).click();
  await expect(page.getByText('价格已保存。', { exact: true })).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
  }
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await page.getByRole('menuitem', { name: '文件存储', exact: true }).click();
  await expect(page.getByText('参考图保留与清理', { exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '素材库管理', exact: true }).click();
  await page.getByLabel('默认用户容量（GB）', { exact: true }).fill('1');
  await page.getByRole('button', { name: '保存规则', exact: true }).click();
  await expect(page.getByText('容量配置已保存，已有素材不会被删除', { exact: true })).toBeVisible();
  const context = await browser.newContext();
  const subscriber = await context.newPage();
  async function write(path: string, body: object) {
    const csrf = (await (await readApi(page.request, `${admin}/api/v1/auth/csrf`)).json())
      .csrfToken;
    const response = await page.request.post(`${admin}/api/v1${path}`, {
      headers: { Origin: admin, 'x-csrf-token': csrf },
      data: body,
    });
    expect(response.ok()).toBe(true);
    return response.json();
  }
  try {
    await register(subscriber, 'reference_browser_user');
    const plans = await (await readApi(subscriber.request, `${web}/api/v1/billing/plans`)).json();
    const plan = plans.find((p: { code: string }) => p.code === 'browser_starter');
    const csrf = (await (await readApi(subscriber.request, `${web}/api/v1/auth/csrf`)).json())
      .csrfToken;
    const order = await (
      await subscriber.request.post(`${web}/api/v1/billing/orders`, {
        headers: { Origin: web, 'x-csrf-token': csrf },
        data: {
          planId: plan.id,
          planRevision: plan.revision,
          idempotencyKey: crypto.randomUUID(),
          acceptBillingRules: true,
        },
      })
    ).json();
    await write(`/admin/billing/orders/${order.id}/confirm`, {
      amountMinor: '1500',
      reason: '参考图浏览器测试收款',
    });
    const png = await sharp(randomBytes(256 * 256 * 3), {
      raw: { width: 256, height: 256, channels: 3 },
    })
      .png()
      .toBuffer();
    expect(png.length).toBeGreaterThan(65536);
    await subscriber.goto(`${web}/dashboard/visual-factory`);
    await subscriber.getByRole('button', { name: /自由创作/ }).click();
    await subscriber.getByRole('button', { name: /新建自定义卡片/ }).click();
    await uploadWithVisibleProgress(
      subscriber,
      () =>
        subscriber.getByLabel('上传参考图', { exact: true }).setInputFiles(
          Array.from({ length: 9 }, (_, i) => ({
            name: `reference-${i}.png`,
            mimeType: 'image/png',
            buffer: png,
          })),
        ),
      async () => {
        await expect(
          subscriber.getByRole('status').filter({ hasText: '正在上传图片（1/9）' }),
        ).toBeVisible();
        await expect(subscriber.getByLabel('上传参考图', { exact: true })).toBeDisabled();
      },
    );
    await expect(subscriber.getByRole('img', { name: '参考图 9', exact: true })).toBeVisible();
    await expect(subscriber.getByRole('progressbar', { name: '图片上传进度' })).toBeHidden();
    await expect(subscriber.getByLabel('上传参考图', { exact: true })).toBeDisabled();
    const uploaded = await (await readApi(subscriber.request, web + '/api/v1/materials')).json();
    const text = await createText(
      subscriber,
      '根据参考图写一份酒店介绍',
      uploaded.items.map((m: { id: string }) => m.id).reverse(),
    );
    expect(text).toMatchObject({ status: 'SUCCEEDED', charged: '0.01' });
    expect(text.references).toHaveLength(9);
    const history = await (await readApi(subscriber.request, `${web}/api/v1/generations`)).json();
    expect(history.items[0].references).toHaveLength(9);
    const reference = history.items[0].references[0];
    expect(reference.expiresAt).toBeNull();
    await subscriber.goto(`${web}/dashboard/visual-factory`);
    await subscriber.getByRole('button', { name: /自由创作/ }).click();
    await subscriber.getByRole('button', { name: /新建自定义卡片/ }).click();
    await expect(subscriber.getByRole('button', { name: '自动', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await subscriber.getByRole('button', { name: '更多', exact: true }).click();
    await expect(subscriber.locator('.vf-size-options button[aria-pressed]')).toHaveCount(11);
    await subscriber.getByRole('button', { name: /21:9/ }).click();
    await subscriber.getByRole('button', { name: '从素材库选择', exact: true }).click();
    const materialPicker = subscriber.getByRole('dialog', { name: '从素材库选择', exact: true });
    await expect(materialPicker.getByRole('button', { name: /^选择素材/ })).toHaveCount(9);
    for (let i = 0; i < 9; i++)
      await materialPicker
        .getByRole('button', { name: /^选择素材/ })
        .nth(i)
        .click();
    await expect(materialPicker).toContainText('已选 9 / 9 张');
    for (const width of [1440, 390]) {
      await subscriber.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => subscriber.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await subscriber.screenshot({
        path: testInfo.outputPath(`material-picker-${width}.png`),
        animations: 'disabled',
      });
    }
    await subscriber.setViewportSize({ width: 1440, height: 1000 });
    await materialPicker.getByRole('button', { name: '添加到参考图（9）', exact: true }).click();
    await expect(subscriber.getByRole('img', { name: '参考图 9', exact: true })).toBeVisible();
    // 增减参考图不改变已选比例或图片单价。
    await expect(subscriber.getByRole('button', { name: /21:9/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(subscriber.getByRole('button', { name: '计算预算' })).toHaveCount(0);
    await expect(subscriber.getByText(/我确认使用本人积分/)).toHaveCount(0);
    await subscriber.getByLabel('创作描述').fill('按照参考图风格生成酒店图片');
    await subscriber.getByRole('button', { name: /生成图片/ }).click();
    const imageResult = subscriber.getByRole('region', { name: '生成结果' });
    await expect(imageResult.getByText('已完成', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(imageResult.getByRole('img', { name: '本次生成的图片' })).toBeVisible();
    await expect(imageResult.getByRole('button', { name: '下载原图', exact: true })).toBeVisible();
    const imageHistory = await (
      await readApi(subscriber.request, `${web}/api/v1/generations`)
    ).json();
    expect(imageHistory.items[0].charged).toBe('10.00');
    for (const width of [360, 390, 768, 1440]) {
      await subscriber.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() =>
          subscriber.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        )
        .toBe(true);
      if (width === 390 || width === 1440)
        await subscriber.screenshot({
          path: testInfo.outputPath(`references-${width}.png`),
          fullPage: true,
          animations: 'disabled',
        });
    }
    await subscriber.goto(`${web}/dashboard/materials`);
    await expect(subscriber.getByRole('heading', { name: '素材库', exact: true })).toBeVisible();
    await expect(subscriber.locator('.material-card')).toHaveCount(10);
    const capacity = subscriber.getByRole('region', { name: '素材库容量', exact: true });
    const usage = await (
      await readApi(subscriber.request, web + '/api/v1/materials/summary')
    ).json();
    await capacity.getByRole('button', { name: '展开存储空间明细', exact: true }).click();
    await expect(capacity).toContainText('10 张素材');
    await expect(capacity.locator('dd')).toHaveText([
      storageSize(usage.uploadBytes),
      storageSize(usage.generatedBytes),
    ]);
    await expect(capacity.getByText(/处理中预留/)).toHaveCount(0);
    await capacity.getByRole('button', { name: '展开存储空间明细', exact: true }).click();
    await subscriber.getByRole('tab', { name: 'AI 生成', exact: true }).click();
    await expect(subscriber.locator('.material-card')).toHaveCount(1);
    await subscriber.getByRole('button', { name: '预览与下载', exact: true }).click();
    const preview = subscriber.getByRole('dialog', { name: '素材预览', exact: true });
    await expect(preview.locator('img')).toBeVisible();
    await expect(preview.getByRole('button', { name: '下载原图', exact: true })).toBeVisible();
    const original = await readApi(
      subscriber.request,
      web + (await preview.locator('img').getAttribute('src'))!,
    );
    const incoming = subscriber.waitForEvent('download');
    await preview.getByRole('button', { name: '下载原图', exact: true }).click();
    const saved = await incoming;
    expect(saved.suggestedFilename()).toMatch(/\.png$/);
    expect(await readFile((await saved.path())!)).toEqual(await original.body());
    await expect(preview.getByRole('link', { name: '查看生成记录', exact: true })).toHaveCount(0);
    await preview.getByRole('button', { name: '关闭窗口', exact: true }).click();
    await subscriber.getByRole('button', { name: '重命名', exact: true }).click();
    await subscriber.getByLabel('素材名称', { exact: true }).fill('酒店素材库成品');
    await subscriber.getByRole('button', { name: '保存名称', exact: true }).click();
    await expect(subscriber.getByText('酒店素材库成品', { exact: true })).toBeVisible();
    await subscriber.getByRole('link', { name: '用作参考', exact: true }).click();
    await expect(subscriber.getByRole('img', { name: '参考图 1', exact: true })).toBeVisible();
    await subscriber.goto(`${web}/dashboard/materials`);
    // A rejected upload must clear the bar and allow another selection.
    await uploadWithVisibleProgress(
      subscriber,
      () =>
        subscriber.getByLabel('上传素材图片', { exact: true }).setInputFiles({
          name: 'invalid.png',
          mimeType: 'image/png',
          buffer: Buffer.from('invalid'),
        }),
      async () => {
        await expect(subscriber.getByLabel('上传素材图片')).toBeDisabled();
      },
    );
    await expect(
      subscriber.getByRole('alert').filter({ hasText: '参考图须为有效的静态 JPEG、PNG 或 WebP' }),
    ).toBeVisible();
    await expect(subscriber.getByLabel('上传素材图片')).toBeEnabled();
    await uploadWithVisibleProgress(
      subscriber,
      () =>
        subscriber.getByLabel('上传素材图片', { exact: true }).setInputFiles({
          name: '素材库上传进度与手机长文件名显示测试-library.png',
          mimeType: 'image/png',
          buffer: png,
        }),
      async () => {
        await expect(subscriber.getByText('正在上传图片（1/1）', { exact: true })).toBeVisible();
        for (const width of [390, 1440]) {
          await subscriber.setViewportSize({ width, height: 1000 });
          await expect
            .poll(() =>
              subscriber.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            )
            .toBe(true);
          await subscriber.screenshot({
            path: testInfo.outputPath(`library-upload-progress-${width}.png`),
          });
        }
      },
    );
    await expect(subscriber.locator('.material-card')).toHaveCount(11);
    for (const width of [320, 390, 768, 1440]) {
      await subscriber.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => subscriber.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await capacity.getByRole('button', { name: '展开存储空间明细', exact: true }).click();
      const uploaded = (await capacity.locator('dt').nth(0).boundingBox())!;
      const generated = (await capacity.locator('dt').nth(1).boundingBox())!;
      const uploadValue = (await capacity.locator('dd').nth(0).boundingBox())!;
      const generatedValue = (await capacity.locator('dd').nth(1).boundingBox())!;
      const meter = (await capacity.getByRole('progressbar').boundingBox())!;
      expect(Math.abs(uploaded.y - generated.y)).toBeLessThan(1);
      expect(Math.abs(uploadValue.y - generatedValue.y)).toBeLessThan(1);
      expect(uploadValue.y).toBeGreaterThan(uploaded.y + uploaded.height);
      expect(uploaded.y).toBeGreaterThan(meter.y + meter.height);
      await capacity.screenshot({
        path: testInfo.outputPath(`material-capacity-${width}.png`),
        animations: 'disabled',
      });
      await capacity.getByRole('button', { name: '展开存储空间明细', exact: true }).click();
      await subscriber.screenshot({
        path: testInfo.outputPath(`material-library-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }
    await subscriber.getByRole('tab', { name: 'AI 生成', exact: true }).click();
    await subscriber.getByRole('button', { name: '批量选择', exact: true }).click();
    await subscriber.getByRole('button', { name: '选择素材 酒店素材库成品', exact: true }).click();
    await subscriber.getByRole('button', { name: '删除所选', exact: true }).click();
    const deleteDialog = subscriber.getByRole('dialog', { name: '确认删除素材', exact: true });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: '确认永久删除', exact: true }).click();
    await expect(subscriber.getByText(/已提交删除 1 张/)).toBeVisible();
    await expect
      .poll(
        async () =>
          (await (await readApi(subscriber.request, `${web}/api/v1/materials?source=AIGC`)).json())
            .total,
      )
      .toBe(0);
    await subscriber.getByRole('button', { name: '刷新素材', exact: true }).click();
    await expect(subscriber.getByRole('heading', { name: '没有匹配的素材' })).toBeVisible();
    await page.getByRole('menuitem', { name: '素材库管理', exact: true }).click();
    await page
      .getByRole('searchbox', { name: '搜索用户素材容量', exact: true })
      .fill('reference_browser_user');
    await page.getByRole('searchbox', { name: '搜索用户素材容量', exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: '调整配额', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: '调整配额', exact: true }).click();
    const quotaDialog = page.getByRole('dialog', {
      name: '调整配额 · reference_browser_user',
      exact: true,
    });
    await quotaDialog.getByRole('combobox').first().press('ArrowDown');
    await page.getByText('设置独立容量', { exact: true }).last().click();
    await quotaDialog.getByLabel('用户容量（GB）', { exact: true }).fill('2');
    await quotaDialog.getByRole('button', { name: '保存配额', exact: true }).click();
    await expect(page.locator('tbody')).toContainText('2.00 GB');
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: testInfo.outputPath(`material-admin-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }
  } finally {
    await context.close();
  }
});

test('视图工厂四场景、刷新恢复、版本分支、原图对比、记录删除与后台模板发布', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120000);
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('heading', { name: '运营总览', exact: true })).toBeVisible();
  const context = await browser.newContext(),
    subscriber = await context.newPage();
  const retiredRequests: string[] = [];
  subscriber.on('request', (request) => {
    if (/\/api\/v1\/visual-factory\/(legacy|import)(?:[/?]|$)/.test(request.url()))
      retiredRequests.push(request.url());
  });
  async function write(p: Page, origin: string, path: string, body: object, method = 'POST') {
    const csrf = (await (await readApi(p.request, origin + '/api/v1/auth/csrf')).json()).csrfToken;
    const response = await p.request.fetch(origin + '/api/v1' + path, {
      method,
      headers: { Origin: origin, 'x-csrf-token': csrf },
      data: body,
    });
    expect(response.ok()).toBe(true);
    return response.json();
  }
  try {
    await register(subscriber, 'visual_browser_user');
    const plans = await (await readApi(subscriber.request, web + '/api/v1/billing/plans')).json();
    const plan = plans.find((p: { code: string }) => p.code === 'browser_starter');
    const order = await write(subscriber, web, '/billing/orders', {
      planId: plan.id,
      planRevision: plan.revision,
      idempotencyKey: crypto.randomUUID(),
      acceptBillingRules: true,
    });
    await write(page, admin, '/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '1500',
      reason: '视图工厂验收测试收款',
    });
    await subscriber.goto(web + '/dashboard/visual-factory');
    // 点进板块才看到第 2 层的标签行与卡片墙。
    await expect(subscriber.locator('.vf-bento-card')).toHaveCount(5);
    await expect(subscriber.locator('.vf-bento-room')).toBeEnabled();
    await subscriber.locator('.vf-bento-video').click();
    await expect(subscriber).toHaveURL(web + '/dashboard/visual-factory?board=video');
    await expect(subscriber.locator('.video-tool-card')).toHaveCount(3);
    const imageCatalog = '**/api/v1/visual-factory/templates';
    let catalogReloads = 0;
    await subscriber.route(imageCatalog, (route) => {
      catalogReloads++;
      return route.continue();
    });
    try {
      await subscriber.getByRole('button', { name: '切换到客房与空间', exact: true }).click();
      await expect(subscriber.locator('.vf-board-banner')).toContainText('客房与空间');
      await expect(subscriber.locator('.vf-action-grid .vf-scene-card')).toHaveCount(8);
      expect(catalogReloads).toBe(0);
    } finally {
      await subscriber.unroute(imageCatalog);
    }
    await subscriber.getByRole('button', { name: '返回全部板块', exact: false }).click();
    await expect(subscriber.locator('.vf-bento-card')).toHaveCount(5);
    await subscriber.screenshot({
      path: testInfo.outputPath('factory-home-1440.png'),
      fullPage: true,
    });
    await subscriber.getByRole('button', { name: /客房与空间/ }).click();
    await expect(subscriber.locator('.vf-category-tabs > button')).toHaveCount(5);
    await expect(subscriber.locator('.vf-category-tabs > button').first()).toHaveText('全部');
    await expect(subscriber.locator('.vf-scene-card')).toHaveCount(8);
    await expect
      .poll(() =>
        subscriber
          .locator('.vf-scene-card img')
          .evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).naturalWidth > 0)),
      )
      .toBe(true);
    await expect(subscriber.locator('.vf-card-price').first()).toContainText('积分 / 张');
    await subscriber.screenshot({
      path: testInfo.outputPath('factory-board-1440.png'),
      fullPage: true,
    });
    const daylight = subscriber.getByRole('button', { name: /白天补光/ });
    const beforeFrame = daylight.locator('.vf-card-before');
    // 切换板块后鼠标可能正好位于新卡片上，先明确退出悬停再验证默认状态。
    await subscriber.getByRole('heading', { name: '客房与空间', exact: true }).hover();
    await expect(beforeFrame).toHaveCSS('opacity', '0');
    await daylight.hover();
    await expect(beforeFrame).toHaveCSS('opacity', '1');
    await subscriber.getByRole('heading', { name: '客房与空间', exact: true }).hover();
    await expect(beforeFrame).toHaveCSS('opacity', '0');
    // 使用真实键盘导航触发 :focus-visible，鼠标操作后的脚本 focus 不代表键盘焦点。
    await daylight.focus();
    await subscriber.keyboard.press('Tab');
    await subscriber.keyboard.press('Shift+Tab');
    await expect(daylight).toBeFocused();
    await expect(beforeFrame).toHaveCSS('opacity', '1');
    await subscriber.setViewportSize({ width: 390, height: 844 });
    expect(
      await subscriber.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await subscriber.screenshot({
      path: testInfo.outputPath('factory-board-390.png'),
      fullPage: true,
    });
    await subscriber.setViewportSize({ width: 1440, height: 900 });
    await subscriber.locator('.vf-category-tabs').getByRole('button', { name: '外立面' }).click();
    await expect(subscriber.locator('.vf-scene-card')).toHaveCount(2);
    await subscriber.locator('.vf-category-tabs').getByRole('button', { name: '客房' }).click();
    await expect(subscriber.locator('.vf-scene-card')).toHaveCount(3);
    await subscriber.getByRole('button', { name: /白天补光/ }).click();
    await expect(subscriber.getByLabel('补充要求')).toHaveCount(0);
    await expect(subscriber.getByLabel('画面风格')).toHaveCount(0);
    await expect(subscriber.getByRole('button', { name: /生成图片/ })).toBeDisabled();
    const png = await sharp({
      create: { width: 32, height: 64, channels: 3, background: '#2463cc' },
    })
      .png()
      .toBuffer();
    await uploadWithVisibleProgress(
      subscriber,
      () =>
        subscriber
          .getByLabel('上传参考图', { exact: true })
          .setInputFiles({ name: 'hotel.png', mimeType: 'image/png', buffer: png }),
      async () => {
        await expect(
          subscriber.getByRole('status').filter({ hasText: '正在上传图片（1/1）' }),
        ).toBeVisible();
      },
    );
    await expect(subscriber.getByRole('button', { name: '自动', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await subscriber.getByRole('button', { name: /生成图片/ }).click();
    const result = subscriber.getByRole('region', { name: '生成结果' });
    await expect(result.getByRole('img', { name: '本次生成的图片' })).toBeVisible({
      timeout: 15000,
    });
    const creationId = new URL(subscriber.url()).searchParams.get('creation')!;
    expect(creationId).toBeTruthy();
    await subscriber.reload();
    await expect(result.getByRole('img', { name: '本次生成的图片' })).toBeVisible();
    await expect(subscriber.locator('.vf-version')).toHaveCount(1);
    async function compareImages(wide: boolean) {
      await result.getByRole('button', { name: '滑块对比', exact: true }).click();
      const slider = result.getByRole('slider', { name: '原图对比位置' });
      await expect(slider).toBeVisible();
      await expect(result).toContainText('两张图比例不同');
      await expect
        .poll(() =>
          result
            .locator('.vf-split-overlay img')
            .evaluate((el) => (el as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      for (const position of [50, 100, 0]) {
        if (position === 100) await slider.press('End');
        if (position === 0) await slider.press('Home');
        await expect(slider).toHaveValue(String(position));
        const capture = await result.locator('.vf-image-stage').screenshot({
          path: testInfo.outputPath(`factory-compare-${wide ? 'wide' : 'tall'}-${position}.png`),
        });
        const { data, info } = await sharp(capture)
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const pixel = (x: number, y: number) => {
          const start =
            (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels;
          return [...data.subarray(start, start + 3)];
        };
        // 原图留白必须遮住成图；只比较稳定的纯色区域，避开滑块分界和圆角。
        expect(pixel(0.1, wide ? 0.1 : 0.5)).toEqual(
          position === 0 ? [255, 255, 255] : [244, 244, 241],
        );
        expect(pixel(0.4, 0.5)).toEqual(position === 0 ? [255, 255, 255] : [36, 99, 204]);
        expect(pixel(0.9, 0.5)).toEqual(
          position === 100 ? (wide ? [36, 99, 204] : [244, 244, 241]) : [255, 255, 255],
        );
      }
      await result.getByRole('button', { name: '当前版本', exact: true }).click();
    }
    await result.getByRole('button', { name: '参考原图', exact: true }).click();
    await expect(result.getByRole('img', { name: '参考原图' })).toBeVisible();
    await compareImages(false);
    await subscriber.getByRole('button', { name: '重命名创作' }).click();
    await subscriber.getByLabel('创作名称').fill('客房采光优化');
    await subscriber.getByRole('button', { name: '保存名称' }).click();
    await expect(subscriber.getByRole('heading', { name: '客房采光优化' })).toBeVisible();
    await result.getByRole('button', { name: /继续调整/ }).click();
    await subscriber.getByLabel('调整要求').fill('光线更柔和，其他保持不变');
    await subscriber.getByRole('button', { name: /生成新版本/ }).click();
    await expect(subscriber.locator('.vf-version')).toHaveCount(2);
    await expect(result.getByRole('img', { name: '本次生成的图片' })).toBeVisible({
      timeout: 15000,
    });
    await subscriber.getByRole('button', { name: /^初版/ }).click();
    await expect(subscriber.getByLabel('本次调整要求', { exact: true })).toHaveCount(0);
    await expect(subscriber.getByLabel('补充要求', { exact: true })).toHaveCount(0);
    await subscriber.getByRole('button', { name: /^第 2 版/ }).click();
    await expect(subscriber.getByLabel('本次调整要求', { exact: true })).toHaveValue(
      '光线更柔和，其他保持不变',
    );
    await expect(subscriber.getByLabel('基础创作描述', { exact: true })).toHaveCount(0);
    await expect(
      subscriber.getByRole('button', { name: '使用此设置新建', exact: true }),
    ).toHaveCount(0);
    await subscriber.reload();
    await expect(subscriber.getByLabel('本次调整要求', { exact: true })).toHaveValue(
      '光线更柔和，其他保持不变',
    );
    await subscriber.getByRole('button', { name: /^初版/ }).click();
    await expect(subscriber.getByLabel('补充要求', { exact: true })).toHaveCount(0);
    await result.getByRole('button', { name: /继续调整/ }).click();
    await subscriber.getByLabel('调整要求').fill('保留自然光，提高清晰度');
    await subscriber.getByRole('button', { name: /生成新版本/ }).click();
    await expect(subscriber.locator('.vf-version')).toHaveCount(3);
    await expect(result.getByRole('img', { name: '本次生成的图片' })).toBeVisible({
      timeout: 15000,
    });
    const work = await (
      await readApi(subscriber.request, web + '/api/v1/visual-factory/creations/' + creationId)
    ).json();
    expect(work.revisions.map((r: { parentId: string | null }) => r.parentId)).toEqual([
      null,
      work.revisions[0].id,
      work.revisions[0].id,
    ]);
    expect(
      work.revisions.map((r: { generation: { charged: string } }) => r.generation.charged),
    ).toEqual(['10.00', '10.00', '10.00']);
    await expect(result.getByRole('button', { name: '下载原图', exact: true })).toBeVisible();
    for (const width of [390, 768, 1440]) {
      await subscriber.setViewportSize({ width, height: 1000 });
      if (width <= 900)
        await subscriber.getByRole('button', { name: '创作设置', exact: true }).click();
      const picker = subscriber.locator('.reference-picker-compact');
      await expect(picker.locator('legend')).toContainText('参考图片');
      const aligned = await picker.evaluate((el) => {
        const title = el.querySelector('legend')!.getBoundingClientRect();
        const description = el.querySelector('p')!.getBoundingClientRect();
        const upload = el.querySelector('button')!.getBoundingClientRect();
        return Math.abs(title.x - description.x) < 1 && Math.abs(title.x - upload.x) < 1;
      });
      expect(aligned).toBe(true);
      await subscriber.screenshot({
        path: testInfo.outputPath('factory-references-' + width + '.png'),
        fullPage: true,
        animations: 'disabled',
      });
      if (width <= 900)
        await subscriber.getByRole('button', { name: '结果与版本', exact: true }).click();
      const zoomTrigger = result.getByRole('button', { name: '放大查看图片' });
      const zoom = subscriber.getByRole('dialog', { name: '图片大图', exact: true });
      await zoomTrigger.click();
      const closeZoom = zoom.getByRole('button', { name: '关闭窗口' });
      await expect(closeZoom).toBeFocused();
      await subscriber.keyboard.press('Tab');
      await expect(result.getByRole('button', { name: /继续调整/ })).not.toBeFocused();
      await subscriber.keyboard.press('Shift+Tab');
      await expect(closeZoom).toBeFocused();
      await expect(subscriber.locator('body')).toHaveCSS('overflow', 'hidden');
      await expect(zoom).toBeVisible();
      if (width === 390) await closeZoom.click();
      else await subscriber.keyboard.press('Escape');
      await expect(zoom).toHaveCount(0);
      await expect(zoomTrigger).toBeFocused();
      await expect(subscriber.locator('body')).not.toHaveCSS('overflow', 'hidden');
      await expect
        .poll(() => subscriber.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await subscriber.screenshot({
        path: testInfo.outputPath('factory-work-' + width + '.png'),
        fullPage: true,
        animations: 'disabled',
      });
    }
    await subscriber.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('menuitem', { name: '创作模板', exact: true }).click();
    await expect(page.getByRole('heading', { name: '创作模板', exact: true })).toBeVisible();
    await page
      .getByLabel('卡片提示词', { exact: true })
      .fill('优化客房采光与细节，保持酒店实景摄影质感。');
    await page.getByRole('button', { name: '预览提示词', exact: true }).click();
    await expect(page.getByRole('heading', { name: '组装预览' })).toBeVisible();
    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    await expect(page.getByText('草稿已保存，发布后对新创作生效', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '发布已保存草稿', exact: true }).click();
    await expect(page.getByText('卡片配置已发布', { exact: true })).toBeVisible();
    await expect(page.getByText(/已发布版本历史与差异对照/)).toHaveCount(0);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await page.screenshot({
        path: testInfo.outputPath('factory-admin-' + width + '.png'),
        fullPage: true,
        animations: 'disabled',
      });
    }
    for (const scene of ['food', 'promo', 'free']) {
      await subscriber.goto(web + '/dashboard/visual-factory?scene=' + scene);
      if (scene === 'food') {
        const widePng = await sharp({
          create: { width: 64, height: 32, channels: 3, background: '#2463cc' },
        })
          .png()
          .toBuffer();
        await subscriber
          .getByLabel('上传参考图', { exact: true })
          .setInputFiles({ name: 'meal.png', mimeType: 'image/png', buffer: widePng });
        await expect(subscriber.getByRole('img', { name: '参考图 1', exact: true })).toBeVisible();
      } else if (scene === 'promo') {
        await subscriber.getByLabel('宣传主题').fill('酒店周末度假活动');
        await subscriber.getByLabel('指定标题（可选）').fill('周末好时光');
        await subscriber.getByLabel('指定正文（可选）').fill('双人周末度假套餐');
      } else await subscriber.getByLabel('创作描述').fill('清晨安静的酒店庭院');
      await subscriber.getByRole('button', { name: /生成图片/ }).click();
      await expect(result.getByRole('img', { name: '本次生成的图片' })).toBeVisible({
        timeout: 15000,
      });
      if (scene === 'food') await compareImages(true);
    }
    const balance = await (
      await readApi(subscriber.request, web + '/api/v1/billing/summary')
    ).json();
    expect(balance.available).toBe('40.00');
    const materialPath = '/materials/' + work.revisions[0].generation.assets[0].id;
    await write(subscriber, web, materialPath, {}, 'DELETE');
    await subscriber.goto(web + '/dashboard/visual-factory?creation=' + creationId);
    await subscriber.getByRole('button', { name: /^初版/ }).click();
    await expect(result.getByRole('heading', { name: '素材已删除或不可用' })).toBeVisible();
    await expect(result.getByRole('button', { name: /继续调整/ })).toHaveCount(0);
    await subscriber.goto(web + '/dashboard/visual-factory?history=1');
    const history = subscriber.getByRole('region', { name: '创作记录', exact: true });
    await expect(history.getByRole('heading', { name: '创作记录', exact: true })).toBeVisible();
    await expect(history.getByRole('button', { name: '我的创作', exact: true })).toHaveCount(0);
    await expect(history.getByRole('button', { name: '历史图片请求', exact: true })).toHaveCount(0);
    await expect(subscriber.getByText(/删除记录后，图片仍保留在素材库中/)).toHaveCount(0);
    await subscriber.getByRole('combobox', { name: '创作场景', exact: true }).selectOption('room');
    await expect(subscriber.getByRole('button', { name: /^客房采光优化/ })).toBeVisible();
    const pager = subscriber.getByRole('navigation', { name: '创作记录分页' });
    for (const width of [1440, 390]) {
      await subscriber.setViewportSize({ width, height: 1000 });
      for (const label of ['上一页', '下一页']) {
        const button = pager.getByRole('button', { name: label, exact: true });
        await expect(button).toBeDisabled();
        const box = (await button.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(72);
        expect(box.height).toBeGreaterThanOrEqual(36);
        expect(await button.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
      }
      expect(
        await subscriber.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBe(true);
      await subscriber.screenshot({
        path: testInfo.outputPath('factory-history-' + width + '.png'),
        fullPage: true,
        animations: 'disabled',
      });
    }
    // 先等上一张素材完成异步清理，再记录删除创作前的容量。
    await expect
      .poll(async () => {
        const response = await readApi(subscriber.request, web + '/api/v1' + materialPath);
        return (await response.json()).state;
      })
      .toBe('DELETED');
    const materialsBefore = await (
      await readApi(subscriber.request, web + '/api/v1/materials/summary')
    ).json();
    const billingBefore = await (
      await readApi(subscriber.request, web + '/api/v1/billing/summary')
    ).json();
    const removal = subscriber.waitForResponse(
      (r) =>
        r.url().endsWith('/visual-factory/creations/' + creationId) &&
        r.request().method() === 'DELETE',
    );
    await subscriber.getByRole('button', { name: '删除创作：客房采光优化', exact: true }).click();
    expect((await removal).status()).toBe(200);
    await expect(subscriber.getByRole('button', { name: /客房采光优化/ })).toHaveCount(0);
    await expect(
      subscriber.getByText('暂无创作记录，选择上方场景开始创作。', { exact: true }),
    ).toBeVisible();
    await subscriber.reload();
    await expect(subscriber.getByRole('button', { name: /客房采光优化/ })).toHaveCount(0);
    expect(
      (
        await readApi(subscriber.request, web + '/api/v1/visual-factory/creations/' + creationId)
      ).status(),
    ).toBe(404);
    // 详情入口也可删除；与列表按钮共用同一服务端语义。
    await subscriber.getByRole('combobox', { name: '创作场景', exact: true }).selectOption('free');
    await subscriber.getByRole('button', { name: /^自由创作创作/ }).click();
    await expect(result.getByRole('img', { name: '本次生成的图片' })).toBeVisible();
    await subscriber.getByRole('button', { name: '删除记录', exact: true }).click();
    await expect(subscriber.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();
    expect(
      await (await readApi(subscriber.request, web + '/api/v1/materials/summary')).json(),
    ).toEqual(materialsBefore);
    expect(
      await (await readApi(subscriber.request, web + '/api/v1/billing/summary')).json(),
    ).toEqual(billingBefore);
    await subscriber.reload();
    await expect(history.getByRole('combobox', { name: '创作场景', exact: true })).toBeVisible();
    await expect(history.getByRole('button', { name: '我的创作', exact: true })).toHaveCount(0);
    await expect(history.getByRole('button', { name: '历史图片请求', exact: true })).toHaveCount(0);
    await expect(subscriber.getByText(/删除记录后，图片仍保留在素材库中/)).toHaveCount(0);
    await subscriber.goto(
      web + '/dashboard/visual-factory?request=' + work.revisions[0].generation.id,
    );
    await expect(subscriber.locator('.vf-bento-card')).toHaveCount(5);
    expect(retiredRequests).toEqual([]);
    // Batch editing is independent per source, survives reload and uses the administrator's card price.
    const templates = await (
      await readApi(page.request, admin + '/api/v1/admin/visual-factory/templates')
    ).json();
    let card = templates.find((t: { key: string }) => t.key === 'room-daylight');
    const optionId = crypto.randomUUID();
    const config = {
      ...card.published,
      creditsPerImage: '2.15',
      allowBatch: true,
      options: [{ id: optionId, label: '移除车辆', prompt: '移除车辆并自然补全地面' }],
    };
    card = (
      await write(page, admin, '/admin/visual-factory/templates/' + card.id + '/versions', {
        revision: card.revision,
        config,
      })
    ).find((t: { id: string }) => t.id === card.id);
    await write(page, admin, '/admin/visual-factory/templates/' + card.id + '/publish', {
      revision: card.revision,
    });
    await subscriber.setViewportSize({ width: 1440, height: 1000 });
    await subscriber.goto(web + '/dashboard/visual-factory?template=room-daylight');
    const option = subscriber.getByRole('switch', { name: '移除车辆', exact: true });
    await expect(option).toHaveAttribute('aria-checked', 'false');
    await option.click();
    await subscriber.getByLabel('上传参考图', { exact: true }).setInputFiles(
      Array.from({ length: 4 }, (_, i) => ({
        name: 'batch-' + i + '.png',
        mimeType: 'image/png',
        buffer: png,
      })),
    );
    await expect(subscriber.getByRole('img', { name: /^参考图 [1-4]$/ })).toHaveCount(4);
    const submit = subscriber.getByRole('button', { name: '批量修图（4张）', exact: true });
    await expect(submit).toBeEnabled();
    await expect(subscriber.getByText(/预计 8.60 积分/)).toBeVisible();
    await submit.click();
    await expect(subscriber).toHaveURL(/batch=/);
    const batchUrl = subscriber.url();
    await subscriber.reload();
    await expect(subscriber).toHaveURL(batchUrl);
    await expect(subscriber.getByRole('status').filter({ hasText: /成功 4 张/ })).toBeVisible({
      timeout: 20000,
    });
    await expect(subscriber.locator('.vf-batch-item')).toHaveCount(4);
    await expect(
      subscriber.getByRole('status').filter({ hasText: /已结算 8.60 积分/ }),
    ).toBeVisible();
    for (const width of [390, 1440]) {
      await subscriber.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => subscriber.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await subscriber.screenshot({
        path: testInfo.outputPath('batch-results-' + width + '.png'),
        fullPage: true,
      });
    }
    const resultLinks = subscriber
      .locator('.vf-batch-item')
      .getByRole('link', { name: /查看结果/ });
    await expect(resultLinks).toHaveCount(4);
    const batchCreations = await resultLinks.evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).href),
    );
    expect(new Set(batchCreations).size).toBe(4);

    await subscriber.getByRole('button', { name: '返回创作记录' }).click();
    await expect(history.getByRole('heading', { name: '创作记录', exact: true })).toBeVisible();
    await expect(subscriber.getByRole('region', { name: '批量修图记录' })).toHaveCount(0);
    await subscriber.getByRole('button', { name: '开始创作', exact: true }).click();
    await expect(history.getByRole('heading', { name: '最近创作', exact: true })).toBeVisible();
    const recentCreations = history.getByRole('button', { name: /^白天补光创作/ });
    await expect(recentCreations).toHaveCount(4);
    await recentCreations.first().click();
    await expect(subscriber).toHaveURL(/creation=/);
    expect(batchCreations).toContain(subscriber.url());
    await expect(result.getByRole('img', { name: '本次生成的图片' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('官网公开价格、控制台生成入口、窄屏导航及订阅窗口', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && /hydration|hydrated/i.test(message.text()))
      errors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(web);
  await expect(page.getByRole('heading', { name: /智能运营\s*一站搞定/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('home-desktop.png'), fullPage: true });
  await page
    .getByRole('navigation', { name: '主导航', exact: true })
    .getByRole('link', { name: '套餐订阅' })
    .click();
  await expect(page.getByRole('article', { name: '浏览器进阶套餐' })).toContainText('1,000');
  expect((await readApi(page.request, `${web}/api/v1/billing/summary`)).status()).toBe(401);
  await page.screenshot({ path: testInfo.outputPath('pricing-desktop.png'), fullPage: true });
  for (const route of ['login', 'register']) {
    await page.goto(`${web}/${route}`);
    await expect(page.locator('h1')).toBeVisible();
    // SSR 标题可见不代表 React 已接管表单；等 effect 读取配置后按钮可用。
    await expect(page.locator('.auth form button[type="submit"]')).toBeEnabled();
    await page.screenshot({
      path: testInfo.outputPath(`${route}-desktop.png`),
      fullPage: true,
      // 隐藏光标会临时改写 input 内联样式，截图不应参与 hydration。
      caret: 'initial',
    });
    expect(errors).toEqual([]);
  }
  for (const width of [360, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    for (const route of ['/', '/pricing', '/login', '/register']) {
      await page.goto(`${web}${route}`);
      await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(web);
  await page.screenshot({ path: testInfo.outputPath('home-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: '打开菜单' }).click();
  await page
    .getByRole('navigation', { name: '手机导航' })
    .getByRole('link', { name: '套餐订阅' })
    .click();
  await expect(page).toHaveURL(`${web}/pricing`);
  await page.screenshot({ path: testInfo.outputPath('pricing-mobile.png'), fullPage: true });
  await page.goto(`${web}/dashboard/visual-factory`);
  await expect(page).toHaveURL(`${web}/?auth=login#home-access`);
  await page.getByLabel('邮箱或用户名').fill('regular_user');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '显示密码' }).click();
  await expect(page.getByLabel('密码', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: '隐藏密码' }).click();
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expectAssistant(page, 'regular_user');
  await page.screenshot({ path: testInfo.outputPath('dashboard-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: '打开导航' }).click();
  const drawer = page.getByRole('dialog', { name: '控制台导航', exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('link', { name: '概览', exact: true })).toHaveCount(0);
  await expect(drawer.getByRole('link', { name: '智能助手', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // 前一用例已启用参考图。开发模式可能重复请求，检查期间须挂起全部目录请求。
  const modelsUrl = `${web}/api/v1/visual-factory/templates`;
  let interceptedModels = 0;
  let releaseModels!: () => void;
  const modelsReleased = new Promise<void>((resolve) => {
    releaseModels = resolve;
  });
  const holdModels = async (route: Route) => {
    interceptedModels++;
    await modelsReleased;
    await route.continue();
  };
  await page.route(modelsUrl, holdModels);
  const modelsRequest = page.waitForRequest(modelsUrl);
  try {
    await drawer.getByRole('link', { name: /视图工厂/ }).click();
    await modelsRequest;
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();
    // 重新挂载也必须保持加载态，不能让后续目录请求绕过挂起条件。
    const reloadedModelsRequest = page.waitForRequest(modelsUrl);
    await page.reload();
    await reloadedModelsRequest;
    await expect.poll(() => interceptedModels).toBeGreaterThan(1);
    await expect(page.getByRole('status', { name: '正在加载创作场景' })).toBeVisible();
    await expect(page.getByLabel('生成模型')).toHaveCount(0);
    // 四个图片板块等待图片目录，视频模块独立读取视频配置。
    await expect(page.locator('.vf-scene-card:disabled')).toHaveCount(4);
  } finally {
    releaseModels();
    // 等待已挂起的处理器放行完毕，再移除拦截，避免同一路由被继续两次。
    await page.unrouteAll({ behavior: 'wait' });
  }
  await expect(page.getByRole('status', { name: '正在加载创作场景' })).toBeHidden();
  await page.getByRole('button', { name: /自由创作/ }).click();
  await page.getByRole('button', { name: /新建自定义卡片/ }).click();
  await expect(page.getByLabel('生成模型')).toHaveCount(0);
  const referenceUpload = page.getByLabel('上传参考图', { exact: true });
  await expect(page.getByRole('button', { name: '上传图片', exact: true })).toBeVisible();
  await expect(referenceUpload).toBeEnabled();
  await expect(referenceUpload).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
  await page.getByRole('button', { name: '打开导航' }).click();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('button', { name: '打开导航' })).toBeFocused();
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const route of [
      '/dashboard',
      '/dashboard/visual-factory',
      '/dashboard/billing',
      '/dashboard/settings',
    ]) {
      await page.goto(`${web}${route}`);
      if (route === '/dashboard') await expectAssistant(page, 'regular_user');
      else await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  }
  await page.goto(`${web}/dashboard`);
  await expectAssistant(page, 'regular_user');
  await page.screenshot({ path: testInfo.outputPath('dashboard-desktop.png'), fullPage: true });
  await page.goto(`${web}/dashboard/visual-factory`);
  await expect(page.getByRole('heading', { name: '视图工厂', exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('visual-factory-desktop.png'),
    fullPage: true,
  });
  await page.goto(`${web}/dashboard/settings`);
  await expect(page.getByText('当前设备', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('settings-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('settings-mobile.png'), fullPage: true });
  await page.goto(`${web}/pricing`);
  await page
    .getByRole('article', { name: '浏览器入门套餐' })
    .getByRole('button', { name: '订阅此套餐' })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = page.getByRole('dialog', { name: '确认订阅' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '提交订阅申请' })).toBeDisabled();
  expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('subscription-mobile.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test('后台导航搜索、模块收藏、帮助与移动端抽屉及弹窗', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${admin}/#billing`);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('heading', { name: '套餐与积分', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '搜索功能' }).fill('超时');
  await expect(page.getByRole('menuitem', { name: '用户管理' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '渠道与模型' }).click();
  await expect(page).toHaveURL(/#channels$/);
  await expect(page.getByRole('heading', { name: '渠道与模型', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: '套餐与积分', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '套餐与积分', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '控制台帮助' }).click();
  await expect(page.getByRole('dialog', { name: '控制台帮助' })).toBeVisible();
  await page
    .getByRole('dialog', { name: '控制台帮助' })
    .getByRole('button', { name: '知道了' })
    .focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '控制台帮助' })).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: '打开导航' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: '打开导航' }).click();
  const drawer = page.getByRole('dialog', { name: '导航', exact: true });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('menuitem', { name: '用户管理' }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('heading', { name: '用户管理', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: '打开导航' }).click();
  await drawer.getByRole('menuitem', { name: '套餐与积分' }).click();
  await expect(drawer).toBeHidden();
  await page.getByRole('button', { name: '新建套餐', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新增套餐' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('套餐标识', { exact: true }).focus();
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: testInfo.outputPath('admin-mobile-dialog.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('admin-mobile-plans.png'),
    fullPage: true,
    animations: 'disabled',
  });
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  await page.getByRole('heading', { name: '套餐与积分', exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('admin-desktop.png'), animations: 'disabled' });
  for (const [section, title] of [
    ['overview', '运营总览'],
    ['users', '用户管理'],
    ['channels', '渠道与模型'],
    ['payments', '微信支付与对账'],
    ['announcements', '系统公告'],
    ['storage', '文件存储'],
    ['smtp', 'SMTP 与邮件验证'],
  ]) {
    await page.getByRole('menuitem', { name: title, exact: true }).click();
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    if (section === 'overview') {
      await expect(page.getByRole('region', { name: '核心服务就绪度' })).toBeVisible();
      await expect(page.getByRole('region', { name: '平台运行指标' })).toBeVisible();
      await expect(page.getByRole('region', { name: '运维重点与效果' })).toBeVisible();
    }
    for (const width of [360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    await page.screenshot({
      path: testInfo.outputPath(`admin-${section}-retheme.png`),
      animations: 'disabled',
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('menuitem', { name: '用户管理', exact: true }).click();
  await page
    .getByRole('button', { name: /regular_user/ })
    .first()
    .click();
  const userDrawer = page.getByRole('dialog', { name: /用户档案/ });
  await expect(userDrawer).toBeVisible();
  await expect(userDrawer).toContainText('可用积分');
  await expect(userDrawer).toContainText('素材占用');
  await userDrawer.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(userDrawer).toBeHidden();
  await page.getByRole('button', { name: '快速跳转', exact: true }).click();
  const cmdk = page.getByRole('dialog', { name: '快速跳转', exact: true });
  await expect(cmdk).toBeVisible();
  await cmdk.getByRole('textbox', { name: '命令面板搜索' }).fill('日账单');
  await cmdk.getByRole('option', { name: /微信交易日账单对账与查单/ }).click();
  await expect(cmdk).toBeHidden();
  await expect(page).toHaveURL(/#payments\/reconciliation$/);
  await expect(page.getByRole('heading', { name: '微信支付与对账', exact: true })).toBeVisible();
  await page.goto(`${admin}/#generation`);
  await expect(page.getByRole('heading', { name: '运营总览', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '生成工作台', exact: true })).toHaveCount(0);
  const returnToConsole = page.getByRole('link', { name: '返回控制台', exact: true });
  await expect(returnToConsole).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(returnToConsole).toBeInViewport();
  await returnToConsole.click();
  await expectAssistant(page, 'platform_admin');
  expect(pageErrors).toEqual([]);
});

test('后台默认本地存储，必填 Endpoint、可选公开 CDN、COS 测试启停及窄屏配置', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${admin}/#storage`);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('heading', { name: '文件存储', exact: true })).toBeVisible();
  const toggle = page.getByRole('switch', { name: '启用腾讯云 COS', exact: true });
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeDisabled();
  const { localDownload } = (await (
    await readApi(page.request, 'http://127.0.0.1:43401')
  ).json()) as {
    localDownload: string;
  };
  const localFile = await readApi(page.request, `${web}${localDownload}`);
  expect(localFile.status()).toBe(200);
  expect(await localFile.text()).toBe('browser-local-storage');
  expect(localFile.headers()['content-disposition']).toBe('attachment');
  expect(localFile.headers()['x-content-type-options']).toBe('nosniff');
  await page.getByLabel('存储桶名称', { exact: true }).fill('browser-assets-1250000000');
  await page.getByLabel('COS SecretId', { exact: true }).fill('browser-test-id');
  await page.getByLabel('COS SecretKey', { exact: true }).fill('browser-test-key');
  const saveButton = page.getByRole('button', { name: '保存 COS 配置', exact: true });
  async function saveConfiguration() {
    const saved = page.waitForResponse(
      (response) =>
        response.url() === `${admin}/api/v1/admin/storage` &&
        response.request().method() === 'POST',
    );
    await saveButton.click();
    const response = await saved;
    expect(response.status()).toBe(201);
    await expect(
      page.getByText('COS 配置已保存，请测试连接后启用。', { exact: true }),
    ).toBeVisible();
    await expect(saveButton).toBeEnabled();
    return response;
  }
  await saveButton.click();
  await expect(page.getByText('请填写 Endpoint 域名', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: '确认保存 COS 配置' })).toBeHidden();
  const endpoint = 'https://cos.example.com';
  await page.getByLabel('Endpoint 域名', { exact: true }).fill(endpoint);
  // CDN 留空也可保存，原有私有源站下载模式继续可用。
  await saveConfiguration();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('COS SecretKey', { exact: true })).toHaveValue('');
  expect(
    (await (await readApi(page.request, `${admin}/api/v1/admin/storage`)).json()).cdnDomain,
  ).toBeNull();
  await page
    .getByLabel('CDN 加速域名（可选）', { exact: true })
    .fill('http://cdn.example.com/path');
  await page.getByRole('button', { name: '保存 COS 配置', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '确认保存 COS 配置' })).toBeHidden();
  await expect(
    page.getByText('填写 HTTPS 域名，不含路径、端口或参数', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('CDN 加速域名（可选）', { exact: true }).fill('https://cdn.example.com/');
  await saveConfiguration();

  await expect(page.getByRole('dialog', { name: '确认保存 COS 配置' })).toBeHidden();
  await expect(page.getByLabel('CDN 加速域名（可选）', { exact: true })).toHaveValue(
    'https://cdn.example.com',
  );
  await page.getByRole('button', { name: '测试 COS 连接', exact: true }).click();

  await expect(page.getByText('连接测试通过，可以开启腾讯云 COS。', { exact: true })).toBeVisible();
  await toggle.click();

  await expect(toggle).toBeChecked();
  await expect(page.getByLabel('存储桶名称', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Endpoint 域名', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('CDN 加速域名（可选）', { exact: true })).toBeDisabled();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('storage-desktop.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await toggle.click();

  await expect(toggle).not.toBeChecked();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByLabel('存储桶名称', { exact: true })).toHaveValue(
    'browser-assets-1250000000',
  );
  await expect(page.getByLabel('Endpoint 域名', { exact: true })).toHaveValue(endpoint);
  await expect(page.getByLabel('CDN 加速域名（可选）', { exact: true })).toHaveValue(
    'https://cdn.example.com',
  );
  for (const width of [360, 390, 768]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '测试 COS 连接', exact: true }).click();
  await expect(page.getByText('连接测试通过，可以开启腾讯云 COS。', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('storage-mobile.png'),
    animations: 'disabled',
  });
  await page.getByLabel('CDN 加速域名（可选）', { exact: true }).fill('');
  // 挂起真实写入，证明没有确认弹窗不代表保存完成，放行后再读取持久化结果。
  let releaseSave!: () => void;
  const saveReleased = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  const holdSave = async (route: Route) => {
    if (route.request().method() === 'POST') await saveReleased;
    await route.continue();
  };
  const storageUrl = `${admin}/api/v1/admin/storage`;
  await page.route(storageUrl, holdSave);
  const saveRequest = page.waitForRequest(
    (request) => request.url() === storageUrl && request.method() === 'POST',
  );
  const saving = saveConfiguration();
  try {
    await saveRequest;
    await expect(saveButton).toBeDisabled();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const unchanged = await (await readApi(page.request, storageUrl)).json();
    expect(unchanged.cdnDomain).toBe('https://cdn.example.com');
    expect(unchanged.testedAt).not.toBeNull();
  } finally {
    releaseSave();
  }
  const saved = await saving;
  await page.unroute(storageUrl, holdSave);
  expect(await saved.json()).toMatchObject({
    endpoint,
    cdnDomain: null,
    testedAt: null,
    enabled: false,
  });
  const cleared = await (await readApi(page.request, `${admin}/api/v1/admin/storage`)).json();
  expect(cleared).toMatchObject({ endpoint, cdnDomain: null, testedAt: null, enabled: false });
  await page.reload();
  await expect(page.getByLabel('Endpoint 域名', { exact: true })).toHaveValue(endpoint);
  await expect(page.getByLabel('CDN 加速域名（可选）', { exact: true })).toHaveValue('');
  await expect(toggle).toBeDisabled();
  await expect(toggle).not.toBeChecked();
});

test('后台配置微信 Native、用户扫码到账开通、主动查单与日账单对账', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${admin}/#payments`);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('heading', { name: '微信支付与对账', exact: true })).toBeVisible();
  const fixture = (await (await readApi(page.request, 'http://127.0.0.1:43401')).json())
    .wechatFixture;
  await page.getByRole('button', { name: '配置微信 Native', exact: true }).click();
  const configuration = page.getByRole('dialog', { name: '配置微信 Native', exact: true });
  for (const [label, value] of [
    ['商户号 MchID', fixture.configuration.merchantId],
    ['AppID', fixture.configuration.appId],
    ['商户 API 证书序列号', fixture.configuration.merchantSerial],
    ['微信支付公钥 ID / 平台证书序列号', fixture.configuration.verificationId],
    ['公网 HTTPS 回调基础地址', fixture.configuration.notifyUrl],
    ['API v3 密钥（32 字符）', fixture.credentials.apiV3Key],
    ['商户 API 证书私钥 PEM', fixture.credentials.privateKey],
    ['微信支付公钥 / 平台证书 PEM', fixture.credentials.verificationKey],
  ])
    await configuration.getByLabel(label, { exact: true }).fill(value);
  await configuration.getByRole('button', { name: '加密保存配置' }).click();
  await expect(configuration).toBeHidden();
  await page.getByRole('button', { name: '检查商户连接', exact: true }).click();
  await expect(page.getByRole('switch')).toBeEnabled();
  await page.getByRole('switch').click();
  await expect(page.getByRole('switch')).toBeChecked();
  await page.screenshot({
    path: testInfo.outputPath('wechat-native-settings.png'),
    fullPage: true,
    animations: 'disabled',
  });
  const context = await browser.newContext();
  const subscriber = await context.newPage();
  const nativeResponses: number[] = [];
  subscriber.on('response', (response) => {
    if (
      response.request().method() === 'POST' &&
      /\/api\/v1\/billing\/orders\/[^/]+\/wechat$/.test(new URL(response.url()).pathname)
    )
      nativeResponses.push(response.status());
  });
  try {
    await register(subscriber, 'wechat_browser_user');
    await subscriber.goto(`${web}/pricing`);
    await subscriber
      .getByRole('article', { name: '浏览器入门套餐' })
      .getByRole('button', { name: '订阅此套餐' })
      .click();
    const subscription = subscriber.getByRole('dialog', { name: '确认订阅' });
    await expect(subscription).toContainText('微信 Native 扫码支付');
    await subscription.getByRole('checkbox').check();
    await subscription.getByRole('button', { name: '提交订阅申请' }).click();
    await expect(subscription).toBeHidden();
    const pay = subscriber.getByRole('dialog', { name: '微信扫码支付', exact: true });
    await expect(pay.getByRole('img', { name: '微信支付二维码' })).toBeVisible();
    await expect(subscriber).toHaveURL(`${web}/dashboard/billing`);
    await pay.getByRole('button', { name: '稍后在订阅订单中继续', exact: true }).click();
    await expect(pay).toBeHidden();
    await subscriber.getByRole('button', { name: '微信扫码支付 →', exact: true }).click();
    await expect(pay.getByRole('img', { name: '微信支付二维码' })).toBeVisible();
    await subscriber.setViewportSize({ width: 390, height: 844 });
    expect((await pay.boundingBox())!.width).toBeLessThanOrEqual(390);
    await subscriber.screenshot({ path: testInfo.outputPath('wechat-native-mobile.png') });
    const orders = await (await readApi(subscriber.request, `${web}/api/v1/billing/orders`)).json();
    const id = orders.items[0].id;
    expect(
      (await subscriber.request.post(`http://127.0.0.1:43401/wechat/pay/${id}`)).status(),
    ).toBe(204);
    await expect(pay.getByText('支付成功，套餐已开通', { exact: true })).toBeVisible();
    await pay.getByRole('button', { name: '完成', exact: true }).click();
    await expect(subscriber.getByTestId('available-credits')).toHaveText('100.00');
    await subscriber.getByRole('tab', { name: '订阅订单', exact: true }).click();
    await subscriber.getByRole('button', { name: '查询微信支付', exact: true }).click();
    await expect(subscriber.getByRole('dialog', { name: '微信扫码支付' })).toContainText(
      '支付成功，套餐已开通',
    );
    await subscriber
      .getByRole('dialog', { name: '微信扫码支付' })
      .getByRole('button', { name: '完成', exact: true })
      .click();
    await page.getByRole('tab', { name: '支付对账', exact: true }).click();
    await page.getByLabel('本系统订单 ID').fill(id);
    // Exercise an opening animation longer than Playwright's frame-stability check.
    const slowModalMotion = await page.addStyleTag({
      content:
        '.ant-modal.ant-zoom-appear, .ant-modal.ant-zoom-enter { animation-duration: 800ms !important; }',
    });
    await page.getByRole('button', { name: '查询微信订单', exact: true }).click();
    const result = page.getByRole('dialog', { name: '微信订单查询结果' });
    await expect(result).toContainText('支付成功');
    await expect(result).toContainText('已开通');
    await closePaymentResult(result);
    await slowModalMotion.evaluate((element) => {
      element.parentNode?.removeChild(element);
    });
    await page.getByRole('button', { name: '下载账单并对账', exact: true }).click();

    // 界面每 5 秒刷新排队任务，断言须覆盖至少一次刷新及 HTTP 返回。
    await expect(page.getByRole('cell', { name: '已完成', exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('region', { name: '选定账单汇总' })).toContainText('¥0.00');
    await page.getByRole('button', { name: '查看结果', exact: true }).click();
    const detail = page.getByRole('dialog', { name: '支付对账结果' });
    await expect(detail).toContainText('匹配 0 笔，差异 0 笔');
    await expect(detail).toContainText('已校验账单 SHA1');
    await page.screenshot({
      path: testInfo.outputPath('wechat-reconciliation.png'),
      animations: 'disabled',
    });
    await closePaymentResult(detail);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: testInfo.outputPath('wechat-reconciliation-page.png'),
      animations: 'disabled',
    });
    for (const width of [360, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: testInfo.outputPath('wechat-reconciliation-mobile.png'),
      animations: 'disabled',
      fullPage: true,
    });
    await subscriber.setViewportSize({ width: 1440, height: 1000 });
    await subscriber.getByRole('button', { name: '续订下一期', exact: true }).click();
    const renewal = subscriber.getByRole('dialog', { name: '确认续订', exact: true });
    await renewal.getByRole('checkbox').check();
    await renewal.getByRole('button', { name: '提交订阅申请', exact: true }).click();
    await expect(renewal).toBeHidden();
    await expect(pay.getByRole('img', { name: '微信支付二维码' })).toBeVisible();
    await pay.getByRole('button', { name: '稍后在订阅订单中继续', exact: true }).click();
    await expect(pay).toBeHidden();
    // 同时覆盖开发模式的重复 effect：被清理的请求也不能因 Cookie 竞争而返回 403。
    expect(nativeResponses.length).toBeGreaterThanOrEqual(3);
    expect(nativeResponses.every((status) => status === 201)).toBe(true);
  } finally {
    await context.close();
  }
});

test('微信后台扫码验证、注册关联、已有账号关联和自动登录，无解绑或额外确认提示', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90000);
  const fixture = (await (await readApi(page.request, 'http://127.0.0.1:43401')).json())
    .wechatLoginFixture as { appId: string; appSecret: string };
  let subject = 'wechat_config_browser';
  await page.context().route('https://open.weixin.qq.com/connect/qrconnect*', async (route) => {
    const source = new URL(route.request().url());
    const result = await page.request.post('http://127.0.0.1:43401/wechat-login/code', {
      data: { openid: subject },
    });
    const value = (await result.json()) as { code: string };
    const target = new URL(source.searchParams.get('redirect_uri')!);
    target.searchParams.set('state', source.searchParams.get('state')!);
    target.searchParams.set('code', value.code);
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="zh"><meta charset="UTF-8"><body><p>隔离测试微信授权页面</p><a target="_top" href="${target.toString().replaceAll('&', '&amp;')}">测试微信确认授权</a></body></html>`,
    });
  });
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '第三方登录', exact: true }).click();
  await page.getByLabel('AppID', { exact: true }).fill(fixture.appId);
  await page.getByLabel('AppSecret', { exact: true }).fill(fixture.appSecret);
  await page.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(page.getByText('配置已保存，请完成扫码验证后启用。', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '扫码验证配置', exact: true }).click();
  await expect(page.getByRole('link', { name: '打开扫码测试页面' })).toBeVisible();
  const launchUrl = await page.getByRole('link', { name: '打开扫码测试页面' }).getAttribute('href');
  const testPage = await page.context().newPage();
  await testPage.goto(launchUrl!);
  await testPage
    .frameLocator('iframe[title="微信扫码登录"]')
    .getByRole('link', { name: '测试微信确认授权' })
    .click();
  await expect(testPage.getByRole('heading', { name: '扫码验证通过' })).toBeVisible();
  expect((await readApi(testPage.request, `${web}/api/v1/auth/me`)).status()).toBe(200);
  // 同源测试保留原管理员 Cookie；扫码测试本身没有改变正式会话。
  await expect(page.getByText('扫码验证通过，可以启用微信登录。', { exact: true })).toBeVisible({
    timeout: 12000,
  });
  await page.getByRole('switch', { name: '启用微信登录' }).click();
  await expect(page.getByRole('switch', { name: '启用微信登录' })).toBeChecked();
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
  }
  await page.screenshot({ path: testInfo.outputPath('wechat-admin-1440.png'), fullPage: true });
  await testPage.close();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '登录后台' })).toBeVisible();
  await page.goto(`${web}/login`);
  await expect(page.getByRole('link', { name: '微信登录', exact: true })).toBeVisible();
  const [forgotBox, loginBtnBox] = await Promise.all([
    page.getByRole('link', { name: '忘记密码？', exact: true }).boundingBox(),
    page.getByRole('button', { name: '登录', exact: true }).boundingBox(),
  ]);
  expect(forgotBox!.y).toBeLessThan(loginBtnBox!.y);
  const loginPw = page.getByLabel('密码', { exact: true });
  await page.getByRole('button', { name: '显示密码', exact: true }).click();
  await expect(loginPw).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: '隐藏密码', exact: true }).click();
  await expect(loginPw).toHaveAttribute('type', 'password');
  await page.screenshot({ path: testInfo.outputPath('wechat-login-1440.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await page.screenshot({ path: testInfo.outputPath('auth-login-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${web}/register`);
  await expect(page.getByRole('link', { name: '微信扫码注册', exact: true })).toBeVisible();
  await expect(page.locator('#home-access form')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('auth-register-1440.png'), fullPage: true });
  await page.goto(`${web}/login`);
  subject = 'wechat_register_browser';
  await page.getByRole('link', { name: '微信登录', exact: true }).click();
  await expect(page).toHaveURL(/\/\?auth=login&wechat=1#home-access$/);
  const access = page.locator('#home-access');
  await expect(access.locator('.wechat-qr-countdown')).toBeVisible();
  await expect(access.locator('iframe[title="微信扫码登录"]')).toBeVisible();
  await expect(access.locator('.wechat-qr-box')).toHaveCSS('aspect-ratio', '300 / 384');
  const qrBox = (await access.locator('.wechat-qr-box').boundingBox())!;
  const countdown = (await access.locator('.wechat-qr-countdown').boundingBox())!;
  expect(countdown.y - (qrBox.y + qrBox.height)).toBeLessThanOrEqual(4);
  expect((await access.boundingBox())!.x).toBeGreaterThan(1440 / 2);
  await page.screenshot({ path: testInfo.outputPath('wechat-qr-1440.png'), fullPage: true });
  await page
    .frameLocator('iframe[title="微信扫码登录"]')
    .getByRole('link', { name: '测试微信确认授权' })
    .click();
  await expect(access.getByRole('heading', { name: '关联你的平台账号' })).toBeVisible();
  await expect(page.locator('.status-label')).toHaveCSS('background-color', 'rgb(6, 118, 71)');
  expect((await readApi(page.request, `${web}/api/v1/auth/me`)).status()).toBe(401);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByText(/不能解绑|永久关联|更换微信或转移/)).toHaveCount(0);
  await expect(page.getByLabel('绑定邮箱（原账号无邮箱时填写）')).toHaveCount(0);
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    await expect(access.locator('.wechat-link-columns form')).toBeVisible();
    if (width === 390 || width === 1440)
      await page.screenshot({
        path: testInfo.outputPath(`wechat-link-${width}.png`),
        fullPage: true,
      });
  }
  const registerTab = page.getByRole('tab', { name: '注册并关联' });
  await registerTab.hover();
  await expect(registerTab).not.toHaveCSS('background-color', 'rgb(52, 52, 52)');
  await registerTab.click();
  const registerForm = access.locator('.wechat-link-columns form');
  await expect(registerForm.getByRole('heading', { name: '创建平台账号并关联' })).toBeVisible();
  const username = registerForm.getByLabel('用户名', { exact: true });
  const password = registerForm.getByLabel('密码', { exact: true });
  await expect(registerForm.locator('label + small')).toHaveText([
    /3–32 位，英文字母开头/,
    /8–16 位，且至少包含一个英文字母和一个数字/,
  ]);
  await expect(username).toHaveAccessibleDescription(/3–32 位，英文字母开头/);
  await expect(password).toHaveAccessibleDescription(/8–16 位/);
  await page.screenshot({ path: testInfo.outputPath('wechat-register-1440.png'), fullPage: true });
  await username.fill('wechat_browser_new');
  await password.fill('OnlyLetters');
  await expect
    .poll(() => password.evaluate((input: HTMLInputElement) => input.validity.patternMismatch))
    .toBe(true);
  await password.fill('Abc1234!');
  await expect(password).toHaveJSProperty('validationMessage', '');
  await page.getByRole('button', { name: '注册并关联', exact: true }).click();
  await expectAssistant(page, 'wechat_browser_new');
  await page.goto(`${web}/dashboard/settings`);
  await expect(page.getByText('已关联', { exact: true })).toBeVisible();
  await expect(page.getByText('当前设备', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /解绑|解除关联/ })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('settings-wechat-1440.png'), fullPage: true });
  await logout(page);
  await page.getByRole('link', { name: '微信登录', exact: true }).click();
  await page
    .frameLocator('iframe[title="微信扫码登录"]')
    .getByRole('link', { name: '测试微信确认授权' })
    .click();
  await expectAssistant(page, 'wechat_browser_new');

  // 使用第二个隔离浏览器账号，验证已有账号的归属沿用。
  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    await register(other, 'wechat_existing_browser');
    await skipSetup(other);
    const original = (await (await readApi(other.request, `${web}/api/v1/auth/me`)).json()) as {
      id: string;
    };
    await logout(other);
    await context.route('https://open.weixin.qq.com/connect/qrconnect*', async (route) => {
      const source = new URL(route.request().url());
      const value = (await (
        await other.request.post('http://127.0.0.1:43401/wechat-login/code', {
          data: { openid: 'wechat_existing_browser_subject' },
        })
      ).json()) as { code: string };
      const target = new URL(source.searchParams.get('redirect_uri')!);
      target.searchParams.set('state', source.searchParams.get('state')!);
      target.searchParams.set('code', value.code);
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<a target="_top" href="${target.toString().replaceAll('&', '&amp;')}">测试微信确认授权</a>`,
      });
    });
    await other.getByRole('link', { name: '微信登录', exact: true }).click();
    await other
      .frameLocator('iframe[title="微信扫码登录"]')
      .getByRole('link', { name: '测试微信确认授权' })
      .click();
    await other.getByLabel('用户名或邮箱').fill('wechat_existing_browser');
    await other.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await other.getByRole('button', { name: '验证并关联', exact: true }).click();
    await expectAssistant(other, 'wechat_existing_browser');
    expect((await (await readApi(other.request, `${web}/api/v1/auth/me`)).json()).id).toBe(
      original.id,
    );
  } finally {
    await context.close();
  }
});

test('后台保存可选 SMTP、测试投递、绑定管理员邮箱并开启注册邮箱验证', async ({
  page,
}, testInfo) => {
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('heading', { name: '运营总览' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '工作空间概览' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'SMTP 与邮件验证' }).click();
  await page.getByRole('button', { name: '邮件模板预览' }).click();
  const dialog = page.getByRole('dialog', { name: '邮件模板预览' });
  await expect(dialog.getByText('以下内容为示例', { exact: false })).toBeVisible();
  const frame = page.frameLocator('iframe[title="邮件正文预览"]');
  await expect(frame.getByRole('heading', { name: '验证你的注册邮箱' })).toBeVisible();
  await expect(frame.getByText('123456', { exact: true })).toBeVisible();
  await dialog.getByRole('combobox', { name: '邮件类型' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('密码重置成功', { exact: true }).click();
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(frame.getByRole('heading', { name: '你的密码已重置' })).toBeVisible();
  await expect(frame.getByRole('link', { name: '重新登录' })).toHaveAttribute(
    'href',
    `${web}/login`,
  );
  await dialog.getByText('手机', { exact: true }).click();
  await expect(dialog.getByRole('radio', { name: '手机', exact: true })).toBeChecked();
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 1000 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await page.screenshot({
    path: testInfo.outputPath('mail-preview-mobile.png'),
    animations: 'disabled',
  });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize(viewport);
  // 直接渲染同一个服务端模板，覆盖最窄 320px 的实际邮件排版，而不只检查后台面板。
  const sample = await page.context().newPage();
  try {
    for (const template of [
      'REGISTER_CODE',
      'BIND_CODE',
      'WECHAT_REGISTER_CODE',
      'RESET_PASSWORD_CODE',
      'PASSWORD_RESET',
      'WECHAT_LINKED',
      'SMTP_TEST',
    ]) {
      const preview = await readApi(
        page.request,
        `${admin}/api/v1/admin/smtp/preview?template=${template}`,
      );
      expect(preview.status()).toBe(200);
      const { html } = (await preview.json()) as { html: string };
      for (const width of [320, 390, 640]) {
        await sample.setViewportSize({ width, height: 1000 });
        await sample.setContent(html);
        expect(
          await sample.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${template} at ${width}px`,
        ).toBe(true);
        await expect(sample.getByRole('heading')).toBeVisible();
        if (
          (template === 'BIND_CODE' && width !== 320) ||
          (template === 'PASSWORD_RESET' && width === 390)
        )
          await sample.screenshot({
            path: testInfo.outputPath(`email-${template}-${width}.png`),
            fullPage: true,
          });
      }
    }
  } finally {
    await sample.close();
  }
  const { smtpConfig } = (await (await readApi(page.request, 'http://127.0.0.1:43401')).json()) as {
    smtpConfig: { port: number };
  };
  await page.getByLabel('SMTP 服务器', { exact: true }).fill('127.0.0.1');
  await page.getByLabel('端口', { exact: true }).fill(String(smtpConfig.port));
  await page.getByLabel('连接安全').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('无加密（仅开发测试）', { exact: true }).click();
  await page.getByLabel('SMTP 用户名').fill('smtp-test');
  await page.getByLabel('SMTP 密码 / 授权码').fill('smtp-password-fixture');
  await page.getByLabel('发件邮箱', { exact: true }).fill('noreply@example.test');
  await page.getByRole('button', { name: '保存 SMTP 配置' }).click();
  await expect(page.getByText('操作成功', { exact: true })).toBeVisible();
  await page.getByLabel('测试收件邮箱').fill('delivery@example.test');
  const testMailResponse = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/admin/smtp/test') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '发送测试邮件' }).click();
  expect((await testMailResponse).status()).toBe(201);
  await page.getByLabel('管理员邮箱', { exact: true }).fill('admin@example.test');
  const bindEmailResponse = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/admin/email/code') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '发送绑定验证码' }).click();
  const binding = await bindEmailResponse;
  expect(binding.request().postDataJSON()).toEqual({ email: 'admin@example.test' });
  expect(binding.status()).toBe(200);
  await expect(page.getByLabel('邮件验证码')).toBeVisible();
  await page.getByLabel('邮件验证码').fill(await mailCode(page, 'admin@example.test'));
  await page.getByRole('button', { name: '验证管理员邮箱' }).click();
  await expect(page.getByText('已验证邮箱：admin@example.test')).toBeVisible();
  await page.getByRole('switch', { name: '启用注册邮箱验证' }).click();
  await page.getByRole('button', { name: '保存 SMTP 配置' }).click();
  await expect(page.getByText('操作成功', { exact: true }).last()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('smtp-admin.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await logout(page);
  await page.goto(`${web}/register`);
  await page.getByLabel('用户名', { exact: true }).fill('verified_hotel');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByLabel('邮箱', { exact: true }).fill('verified@example.test');
  await expect(page.locator('#home-access form')).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('auth-register-smtp-1440.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: '发送邮箱验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码已发送');
  await page.getByLabel('邮件验证码').fill(await mailCode(page, 'verified@example.test'));
  await page.getByRole('button', { name: '注册并进入控制台' }).click();
  await expectAssistant(page, 'verified_hotel');
  await skipSetup(page);
  await logout(page);
  await login(page, 'verified@example.test');
  await expect(page.getByLabel('邮件验证码')).toHaveCount(0);
  await expectAssistant(page, 'verified_hotel');
});

test('SMTP 开启时注册验证邮箱，密码登录及微信登录和关联均无需额外验证码', async ({
  page,
}, testInfo) => {
  test.setTimeout(60000);
  const email = 'wechat-smtp-browser@example.test';
  await page.goto(`${web}/register`);
  await page.getByLabel('用户名', { exact: true }).fill('wechat_smtp_browser');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  await page.getByRole('button', { name: '发送邮箱验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码已发送');
  await page.getByLabel('邮件验证码').fill(await mailCode(page, email));
  await page.getByRole('button', { name: '注册并进入控制台' }).click();
  await expectAssistant(page, 'wechat_smtp_browser');
  await skipSetup(page);
  await logout(page);
  let subject = 'wechat_smtp_existing';
  await page.context().route('https://open.weixin.qq.com/connect/qrconnect*', async (route) => {
    const source = new URL(route.request().url());
    const value = (await (
      await page.request.post('http://127.0.0.1:43401/wechat-login/code', {
        data: { openid: subject },
      })
    ).json()) as { code: string };
    const target = new URL(source.searchParams.get('redirect_uri')!);
    target.searchParams.set('state', source.searchParams.get('state')!);
    target.searchParams.set('code', value.code);
    await route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<a target="_top" href="${target.toString().replaceAll('&', '&amp;')}">测试微信确认授权</a>`,
    });
  });
  async function scan() {
    await page.getByRole('link', { name: '微信登录', exact: true }).click();
    await page
      .frameLocator('iframe[title="微信扫码登录"]')
      .getByRole('link', {
        name: '测试微信确认授权',
      })
      .click();
  }
  await scan();
  await expect(page.getByRole('heading', { name: '关联你的平台账号' })).toBeVisible();
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('邮件验证码')).toHaveCount(0);
  for (const mode of ['关联已有账号', '注册并关联']) {
    await page.getByRole('tab', { name: mode, exact: true }).click();
    for (const width of [360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      await expect(page.locator('#home-access .wechat-link-columns form')).toBeVisible();
      if (width === 390 || width === 1440)
        await page.screenshot({
          path: testInfo.outputPath(
            `wechat-smtp-${mode === '关联已有账号' ? 'link' : 'register'}-${width}.png`,
          ),
          fullPage: true,
        });
    }
  }
  await expect(page.getByLabel('邮箱', { exact: true })).toBeVisible();
  await expect(page.getByLabel('邮件验证码')).toBeVisible();
  await page.getByRole('tab', { name: '关联已有账号', exact: true }).click();
  await page.getByLabel('用户名或邮箱').fill(email);
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/auth/wechat/link') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '验证并关联', exact: true }).click();
  expect((await response).status()).toBe(201);
  await expectAssistant(page, 'wechat_smtp_browser');
  expect((await readApi(page.request, `${web}/api/v1/auth/me`)).status()).toBe(200);
  await logout(page);
  await scan();
  await expect(page.getByLabel('邮件验证码')).toHaveCount(0);
  await expectAssistant(page, 'wechat_smtp_browser');
  await logout(page);
  subject = 'wechat_smtp_new';
  await scan();
  await page.getByRole('tab', { name: '注册并关联', exact: true }).click();
  const registeredEmail = 'wechat-smtp-new@example.test';
  await page.getByLabel('用户名', { exact: true }).fill('wechat_smtp_new');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByLabel('邮箱', { exact: true }).fill(registeredEmail);
  await expect(page.getByRole('button', { name: '注册并关联', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '发送邮箱验证码', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('验证码已发送');
  await page.getByLabel('邮件验证码').fill(await mailCode(page, registeredEmail));
  await page.getByRole('button', { name: '注册并关联', exact: true }).click();
  await expectAssistant(page, 'wechat_smtp_new');
});

test('智能助手配置、首次资料引导、对话文案、图片成果与持续改写', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120000);
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '智能助手', exact: true }).click();
  const settings = (await (
    await readApi(page.request, admin + '/api/v1/admin/agent/settings')
  ).json()) as { models: { id: string; name: string; kind: string }[] };
  const text = settings.models.find((m) => m.kind === 'text')!,
    image = settings.models.find((m) => m.kind === 'image-generation')!;
  // Keep this multi-step UI case within the fixture account's remaining credits.
  const csrf = (await (await readApi(page.request, admin + '/api/v1/auth/csrf')).json()).csrfToken;
  const price = await page.request.patch(admin + '/api/v1/admin/models/' + image.id + '/price', {
    headers: { Origin: admin, 'x-csrf-token': csrf },
    data: {
      creditRates: { schemaVersion: 2, kind: 'image-generation', creditsPerImage: '1' },
    },
  });
  expect(price.status()).toBe(200);
  for (const label of ['规划模型', '文案模型', '图片模型'])
    await expect(page.getByRole('combobox', { name: label, exact: true })).toHaveCount(0);
  await page.getByLabel('启用智能助手').click();
  await page.getByRole('button', { name: '发布配置', exact: true }).click();
  await expect(page.getByText('助手配置已发布', { exact: true })).toBeVisible();
  const published = await (
    await readApi(page.request, admin + '/api/v1/admin/agent/settings')
  ).json();
  expect(published.published).toMatchObject({
    plannerModelId: text.id,
    imageModelId: image.id,
    enabled: true,
  });
  expect(published).not.toHaveProperty('versions');
  await expect(page.getByText('最近已发布配置版本', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('密码', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('agent-admin.png'), fullPage: true });
  await page.getByRole('tab', { name: '联网搜索', exact: true }).click();
  const searchFixture = (await (await readApi(page.request, 'http://127.0.0.1:43401')).json())
    .searchFixture;
  await page.getByLabel('DeepSeek API Key', { exact: true }).fill(searchFixture.apiKey);
  await page.getByRole('switch', { name: '启用联网搜索', exact: true }).click();
  await page.getByLabel('每次搜索积分', { exact: true }).fill('1');
  await page.getByRole('button', { name: '保存联网搜索配置', exact: true }).click();
  await expect(page.getByText('联网搜索配置已保存', { exact: true })).toBeVisible();
  await expect(page.getByLabel('DeepSeek API Key', { exact: true })).toHaveValue('');
  await page.screenshot({ path: testInfo.outputPath('agent-search-settings.png'), fullPage: true });
  const context = await browser.newContext(),
    user = await context.newPage();
  try {
    await login(user, 'billing_browser_user');
    await expectAssistant(user, 'billing_browser_user');
    await expect(
      user.locator('.sidebar').getByRole('link', { name: '运营策划', exact: true }),
    ).toHaveCount(0);
    const removedPage = await user.goto(web + '/dashboard/operations');
    expect(removedPage?.status()).toBe(404);
    await user.goto(web + '/dashboard/agent');
    // Use the real personal API to reset this test account to its empty, first-use state.
    await user.evaluate(async () => {
      const m = await (await fetch('/api/v1/agent/memory')).json();
      const c = await (await fetch('/api/v1/auth/csrf')).json();
      const response = await fetch('/api/v1/agent/memory', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': c.csrfToken },
        body: JSON.stringify({ ...m, saveMode: 'clear' }),
      });
      if (!response.ok) throw new Error('memory reset failed');
    });
    await user.reload();
    const memory = user.getByRole('dialog', { name: '酒店资料与偏好', exact: true });
    await expect(memory.getByRole('heading', { name: '先让助手认识你的酒店' })).toBeVisible();
    await expect(memory.getByRole('button', { name: '稍后填写', exact: true })).toHaveCount(0);
    await memory.getByRole('button', { name: '下一步', exact: true }).click();
    await expect(memory.getByText('请填写或选择酒店名称', { exact: true })).toBeVisible();
    await expect(memory).toContainText('仅在智能助手中使用');
    await expectTextFocus(memory.getByLabel(/^酒店名称/));
    await memory.getByLabel(/^酒店名称/).fill('示例杭州酒店');
    await memory.getByRole('button', { name: '保存草稿并开始聊天', exact: true }).click();
    await expect(memory).toBeHidden();
    await expect(user).toHaveURL(web + '/dashboard/agent');
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(memory.getByLabel(/^酒店名称/)).toHaveValue('示例杭州酒店');
    await memory.getByLabel('城市', { exact: true }).fill('杭州市');
    await memory.getByLabel('区/县', { exact: true }).fill('西湖区');
    await memory.getByRole('checkbox', { name: '商务酒店', exact: true }).check();
    await memory.getByRole('button', { name: '下一步', exact: true }).click();
    await memory.getByLabel(/^已确认卖点/).fill('客房采光好');
    await memory.getByRole('button', { name: '亲子家庭', exact: true }).click();
    await memory.getByRole('button', { name: '下一步', exact: true }).click();
    for (const width of [320, 390, 768, 1440]) {
      await user.setViewportSize({ width, height: 800 });
      expect(await memory.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await expect(
        memory.getByRole('button', { name: '保存并启用 Agent', exact: true }),
      ).toBeInViewport();
      await user.screenshot({ path: testInfo.outputPath('agent-onboarding-' + width + '.png') });
    }
    await memory.getByRole('button', { name: '保存并启用 Agent', exact: true }).click();
    await expect(memory).toBeHidden();
    await user.reload();
    await expect(memory).toHaveCount(0);
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await expect(memory.getByLabel(/^酒店名称/)).toHaveValue('示例杭州酒店');
    await memory.getByRole('tab', { name: '品牌素材', exact: true }).click();
    const hotelLogo = await sharp(randomBytes(256 * 256 * 3), {
      raw: { width: 256, height: 256, channels: 3 },
    })
      .png()
      .toBuffer();
    await uploadWithVisibleProgress(
      user,
      () =>
        memory
          .getByLabel('上传酒店 Logo', { exact: true })
          .setInputFiles({ name: 'hotel-logo.png', mimeType: 'image/png', buffer: hotelLogo }),
      async () => {
        await expect(memory.getByRole('status').filter({ hasText: '正在上传图片' })).toBeVisible();
        await expect(memory.getByRole('button', { name: '保存资料', exact: true })).toBeDisabled();
      },
    );
    await expect(memory.getByRole('img', { name: '酒店 Logo 1', exact: true })).toBeVisible();
    for (const width of [390, 1440]) {
      await user.setViewportSize({ width, height: 1000 });
      await expect(memory).toBeVisible();
      await memory.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(
        memory.getByRole('heading', { name: '酒店资料与偏好', exact: true }),
      ).toBeVisible();
      await expect(memory.getByRole('img', { name: '酒店 Logo 1', exact: true })).toBeVisible();
      expect(await memory.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await user.screenshot({ path: testInfo.outputPath('agent-logo-editor-' + width + '.png') });
    }
    await memory.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(memory).toBeHidden();
    await expect(user.locator('.agent-reference-limit')).toContainText('Logo');
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await memory.getByRole('tab', { name: '品牌素材', exact: true }).click();
    await expect(memory.getByRole('img', { name: '酒店 Logo 1', exact: true })).toBeVisible();
    const firstLogoUrl = await memory
      .getByRole('img', { name: '酒店 Logo 1', exact: true })
      .getAttribute('src');
    await memory
      .getByLabel('上传酒店 Logo', { exact: true })
      .setInputFiles({ name: 'replacement-logo.png', mimeType: 'image/png', buffer: hotelLogo });
    await expect(memory.getByRole('img', { name: '酒店 Logo 1', exact: true })).not.toHaveAttribute(
      'src',
      firstLogoUrl!,
    );
    await memory.getByRole('button', { name: '从素材库选择', exact: true }).click();
    const logos = user.getByRole('dialog', { name: '从素材库选择', exact: true });
    await expect(logos).toContainText('选择酒店 Logo');
    await logos.locator('.material-card:not(.selected) .material-cover').first().click();
    await expect(logos.locator('.material-card.selected')).toHaveCount(1);
    await logos.getByRole('button', { name: '使用此 Logo', exact: true }).click();
    await expect(logos).toBeHidden();
    await memory.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(memory).toBeHidden();
    await user.getByRole('button', { name: '酒店资料与偏好', exact: true }).click();
    await memory.getByRole('tab', { name: '品牌素材', exact: true }).click();
    await expect(memory.getByRole('img', { name: '酒店 Logo 1', exact: true })).toBeVisible();
    await memory.getByRole('button', { name: '移除酒店 Logo 1', exact: true }).click();
    await memory.getByRole('button', { name: '保存资料', exact: true }).click();
    await expect(memory).toBeHidden();
    const shortcuts = user.getByRole('region', { name: '快捷卡片' });
    await shortcuts.hover();
    const starter = shortcuts.getByRole('button').first();
    const starterPrompt = (await starter.getAttribute('title'))!;
    await starter.click();
    await expect(user.getByLabel('创作需求', { exact: true })).toHaveValue(starterPrompt);
    await expect(user.locator('.agent-composer > small')).toHaveCount(0);
    await expect(user.getByRole('checkbox', { name: '联网搜索', exact: true })).toBeChecked();
    await user
      .getByLabel('创作需求', { exact: true })
      .dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await expect(user).toHaveURL(web + '/dashboard/agent');
    await user.getByLabel('创作需求', { exact: true }).fill('');
    await user.getByLabel('添加图片', { exact: true }).click();
    await expect(user.getByRole('button', { name: '从素材库选择', exact: true })).toBeVisible();
    await user.getByLabel('添加图片', { exact: true }).press('Escape');
    const expectComposerAlignment = async () => {
      const controls = [
        user.getByLabel('添加图片', { exact: true }),
        user.locator('.agent-search-toggle'),
        user.locator('.agent-send'),
      ];
      const boxes = await Promise.all(controls.map((control) => control.boundingBox()));
      expect(boxes.every(Boolean)).toBe(true);
      const centers = boxes.map((box) => box!.y + box!.height / 2);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
      expect(new Set(boxes.map((box) => box!.height)).size).toBe(1);
    };
    for (const width of [1440, 768, 390, 320]) {
      await user.setViewportSize({ width, height: 1000 });
      await expectTextFocus(user.getByLabel('创作需求', { exact: true }));
      await expect(user.locator('.agent-composer')).toHaveCSS('border-color', 'rgb(114, 114, 114)');
      await expectComposerAlignment();
      await expect
        .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await user.screenshot({
        path: testInfo.outputPath('agent-home-' + width + '.png'),
        fullPage: true,
      });
    }
    await user.setViewportSize({ width: 1440, height: 1000 });
    const navigationGeometry = () =>
      user.locator('.sidebar').evaluate((el) =>
        [...el.querySelectorAll('nav a, .settings-link')].map((a) => {
          const rect = a.getBoundingClientRect();
          return {
            text: a.textContent?.trim(),
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          };
        }),
      );
    const workspaceLinks = [
      '智能助手',
      '视图工厂',
      'OTA 运营',
      '酒店供应链',
      '素材库',
      '系统公告',
      '订阅与积分',
      '推广中心',
    ];
    const commonNavigation = await navigationGeometry();
    expect(commonNavigation.map((x) => x.text)).toEqual([...workspaceLinks, '账号设置']);
    await expect(user.locator('.console-header')).toBeVisible();
    await user.getByLabel('创作需求', { exact: true }).fill('切换页面后仍保留的未发送草稿');
    await user.getByRole('checkbox', { name: '联网搜索', exact: true }).uncheck();
    for (const [name, path] of [
      ['系统公告', '/announcements'],
      ['视图工厂', '/visual-factory'],
      ['酒店供应链', '/suppliers'],
      ['素材库', '/materials'],
      ['推广中心', '/promotion'],
    ]) {
      await user.locator('.sidebar').getByRole('link', { name, exact: true }).click();
      await expect(user).toHaveURL(web + '/dashboard' + path);
      expect(await navigationGeometry()).toEqual(commonNavigation);
    }
    await user.locator('.sidebar').getByRole('link', { name: '智能助手', exact: true }).click();
    await expect(user.getByLabel('创作需求', { exact: true })).toHaveValue(
      '切换页面后仍保留的未发送草稿',
    );
    await expect(user.getByRole('checkbox', { name: '联网搜索', exact: true })).not.toBeChecked();
    expect(await navigationGeometry()).toEqual(commonNavigation);
    await user.getByRole('button', { name: '新建对话', exact: true }).click();
    await expect(user.getByLabel('创作需求', { exact: true })).toHaveValue('');
    await expect(user.getByRole('checkbox', { name: '联网搜索', exact: true })).toBeChecked();
    await user.request.post('http://127.0.0.1:43401/upstream/agent', {
      data: [
        { tools: [{ name: 'read_profile', arguments: {} }] },
        {
          tools: [
            {
              name: 'generate_image',
              arguments: { description: '制作一张周末亲子宣传图，不写价格', size: 'auto' },
            },
          ],
        },
        { content: '## 周末亲子推广\n\n在采光明亮的客房里，和家人一起享受周末。配图已完成。' },
      ],
    });
    await user
      .getByLabel('创作需求', { exact: true })
      .fill('做一篇小红书文案和一张周末亲子宣传图，不写价格');
    await expect(user.getByRole('button', { name: '开始创作', exact: true })).toBeEnabled();
    await user.getByLabel('创作需求', { exact: true }).press('Enter');
    await expect(user.locator('.agent-artifact')).toHaveCount(1, { timeout: 30000 });
    await expect(user.locator('.agent-task-status')).toContainText('已完成');
    await expect(user.locator('.agent-preview')).toHaveCount(0);
    const taskUrl = user.url();
    await user.reload();
    await expect(user.locator('.agent-artifact')).toHaveCount(1);
    await expect(user.locator('.agent-turn')).toContainText('在采光明亮的客房里');
    await user.request.post('http://127.0.0.1:43401/upstream/agent', {
      data: [{ content: '周末留给家人，在明亮客房里享受相伴时光。' }],
    });
    await user.getByLabel('添加图片', { exact: true }).click();
    await user.getByRole('button', { name: '从素材库选择', exact: true }).click();
    const refPicker = user.getByRole('dialog', { name: '从素材库选择', exact: true });
    await refPicker.locator('.material-card .material-cover').first().click();
    await refPicker.locator('.mp-confirm-btn').click();
    await expect(refPicker).toBeHidden();
    await user.getByLabel('创作需求', { exact: true }).fill('只调整文案更自然，图片保持原样');
    await user.getByRole('button', { name: '发送', exact: true }).click();
    await expect(user.locator('.agent-artifact')).toHaveCount(1, { timeout: 30000 });
    await expect(user.locator('.agent-task-status')).toContainText('已完成');
    await expect(user.locator('.agent-turn').last()).toContainText('周末留给家人');
    await expect(user.locator('.agent-turn').last().locator('.agent-user-ref-card')).toHaveCount(1);
    await user.locator('.agent-turn').last().locator('.agent-user-ref-card').click();
    const lightbox = user.getByRole('dialog', { name: '参考图预览', exact: true });
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator('.agent-lightbox-img')).toBeVisible();
    await lightbox.press('Escape');
    await expect(lightbox).toBeHidden();
    await user.locator('.agent-artifact').getByRole('button').click();
    await expect(user.getByRole('link', { name: '在视图工厂中打开' })).toHaveAttribute(
      'href',
      /revision=/,
    );
    await expect(user.locator('.agent-turn')).toHaveCount(2);
    await user.getByLabel('创作需求', { exact: true }).fill('继续调整之前先查看其他页面');
    await user.locator('.sidebar').getByRole('link', { name: '智能助手', exact: true }).click();
    await expect(user).toHaveURL(taskUrl);
    await user.locator('.sidebar').getByRole('link', { name: '素材库', exact: true }).click();
    await expect(user).toHaveURL(web + '/dashboard/materials');
    await user.locator('.sidebar').getByRole('link', { name: '智能助手', exact: true }).click();
    await expect(user).toHaveURL(taskUrl);
    await expect(user.locator('.agent-artifact')).toHaveCount(1);
    await expect(user.getByLabel('创作需求', { exact: true })).toHaveValue(
      '继续调整之前先查看其他页面',
    );
    await expect(user.getByLabel('成果版本', { exact: true })).toHaveValue(/./);
    await expect(user.getByLabel('成果版本', { exact: true }).locator('option:checked')).toHaveText(
      'V1',
    );
    await user.getByRole('button', { name: '历史对话', exact: true }).click();
    const historyPanel = user.getByRole('dialog', { name: '历史对话', exact: true });
    await expect(historyPanel.locator('.agent-history-item')).toHaveCount(1);
    await expect(user.locator('.agent-preview')).toHaveCount(0);
    await historyPanel.press('Escape');
    await expect(historyPanel).toBeHidden();
    await expect(user.getByRole('button', { name: '历史对话', exact: true })).toBeFocused();
    await user.getByRole('button', { name: '成果', exact: true }).click();
    for (const width of [1440, 1024, 768, 390, 320]) {
      await user.setViewportSize({ width, height: 1000 });
      await expect(user.locator('.agent-preview')).toBeVisible();
      await expect
        .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await user.screenshot({
        path: testInfo.outputPath('agent-results-' + width + '.png'),
        fullPage: true,
      });
    }
    await user.setViewportSize({ width: 1440, height: 1000 });
    await user.goto(taskUrl);
    await expect(user.locator('.agent-artifact')).toHaveCount(1);
    await expect(user.locator('.agent-user-ref-card')).toHaveCount(1);
    await user.getByRole('button', { name: '新建对话', exact: true }).click();
    await expect(user.getByRole('checkbox', { name: '联网搜索', exact: true })).toBeChecked();
    await user.request.post('http://127.0.0.1:43401/upstream/agent', {
      data: [
        { tools: [{ name: 'web_search', arguments: { query: '杭州文旅公开活动' } }] },
        {
          content:
            '## 周末推广建议\n\n可以参考杭州文旅公开活动安排周末推广[1]。以主办方公告为准。\n\n**执行要点**\n- 使用已确认的酒店特色\n- 不编造活动权益\n\n<script>window.agentUnsafe = true</script>\n\n[危险链接](javascript:alert(1))',
        },
      ],
    });
    await user
      .getByLabel('创作需求', { exact: true })
      .fill('搜索杭州近期文旅活动，给我一个周末推广建议');
    const searchSubmission = user.waitForRequest(
      (request) => request.url().endsWith('/api/v1/agent/tasks') && request.method() === 'POST',
    );
    await user.getByRole('button', { name: /开始创作/ }).click();
    expect((await searchSubmission).postDataJSON().webSearch).toBe(true);
    await expect(user.getByRole('checkbox', { name: '联网搜索', exact: true })).toBeChecked();
    await expect(user.locator('.agent-sources a')).toHaveCount(2, { timeout: 30000 });
    await expect(user.locator('.agent-citation')).toHaveAttribute(
      'href',
      'https://www.example.com/events',
    );
    await expect(user.locator('.agent-task-status')).toContainText('已完成');
    await expect(user.getByRole('checkbox', { name: '联网搜索', exact: true })).toBeChecked();
    await expect(user.getByRole('heading', { name: '周末推广建议', exact: true })).toBeVisible();
    await expect(user.locator('.agent-rich-text script')).toHaveCount(0);
    await expect(user.locator('.agent-rich-text a[href^="javascript:"]')).toHaveCount(0);
    const searchUrl = user.url();
    for (const width of [1440, 768, 390, 360]) {
      await user.setViewportSize({ width, height: 1000 });
      await expectComposerAlignment();
      await expect
        .poll(() => user.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await user.screenshot({
        path: testInfo.outputPath('agent-search-' + width + '.png'),
        fullPage: true,
      });
    }
    // The next message keeps the explicit search choice; turning it off changes the actual request.
    for (const enabled of [true, false]) {
      if (!enabled) await user.getByRole('checkbox', { name: '联网搜索', exact: true }).uncheck();
      await user.request.post('http://127.0.0.1:43401/upstream/agent', {
        data: [{ content: enabled ? '继续参考已查到的资料。' : '仅使用已提供的资料。' }],
      });
      await user.getByLabel('创作需求', { exact: true }).fill('再补充一条建议');
      const followup = user.waitForRequest(
        (request) => request.url().endsWith('/messages') && request.method() === 'POST',
      );
      await user.getByRole('button', { name: '发送', exact: true }).click();
      expect((await followup).postDataJSON().webSearch).toBe(enabled);
      await expect(user.locator('.agent-turn')).toHaveCount(enabled ? 2 : 3);
      await expect(user.locator('.agent-task-status')).toContainText('已完成');
      await expect(user.getByRole('checkbox', { name: '联网搜索', exact: true })).toBeChecked({
        checked: enabled,
      });
    }
    await user.goto(searchUrl);
    await expect(user.locator('.agent-sources a')).toHaveCount(2);
    await user.setViewportSize({ width: 390, height: 800 });
    await user.getByRole('button', { name: '打开导航', exact: true }).click();
    const navigation = user.getByRole('dialog', { name: '控制台导航', exact: true });
    await expect(navigation.getByRole('navigation').getByRole('link')).toHaveText(workspaceLinks);
    await expect(navigation.getByRole('button', { name: '新建对话', exact: true })).toHaveCount(0);
    await expect(navigation.getByRole('link', { name: '账号设置', exact: true })).toBeVisible();
    await navigation.getByRole('button', { name: '关闭窗口', exact: true }).click();
    await expect(user.getByRole('button', { name: '打开导航', exact: true })).toBeFocused();
    await user.getByRole('button', { name: '历史对话', exact: true }).click();
    await expect(historyPanel).toBeVisible();
    await expect(historyPanel.locator('.agent-history-item')).toHaveCount(2);
    await historyPanel.getByLabel('搜索历史对话', { exact: true }).fill('小红书');
    await expect(historyPanel.locator('.agent-history-item')).toHaveCount(1);
    await expect(historyPanel.locator('.agent-history-item')).toContainText('做一篇小红书');
    await historyPanel.getByLabel('清除搜索', { exact: true }).click();
    await expect(historyPanel.locator('.agent-history-item')).toHaveCount(2);
    await user.screenshot({
      path: testInfo.outputPath('agent-history-mobile.png'),
      fullPage: true,
    });
    await historyPanel.locator('.agent-history-item').filter({ hasText: '做一篇小红书' }).click();
    await expect(historyPanel).toBeHidden();
    await expect(user).toHaveURL(taskUrl);
    await expect(user.locator('.agent-artifact')).toHaveCount(1);
    await expect(user.locator('.agent-user-ref-card')).toHaveCount(1);
    const ledger = await (await readApi(user.request, web + '/api/v1/billing/ledger')).json();
    expect(ledger.items.some((l: { reason: string }) => l.reason.includes('联网搜索'))).toBe(true);
    await user.getByRole('button', { name: '新建对话', exact: true }).click();
    await user.request.post('http://127.0.0.1:43401/upstream/agent', {
      data: [{ content: '未完整返回的回复' }],
    });
    await user.request.post('http://127.0.0.1:43401/upstream/missing-usage');
    try {
      await user.getByLabel('创作需求', { exact: true }).fill('验证失败后可立即重试');
      await user.getByRole('button', { name: '开始创作', exact: true }).click();
      await expect(user.locator('.agent-task-status')).toContainText('执行失败');
      await expect(user.getByRole('button', { name: '重试失败步骤', exact: true })).toBeEnabled();
      await expect(user.locator('.agent-turn')).toContainText('本次失败调用不收积分');
      await expect(user.getByRole('button', { name: '停止任务', exact: true })).toHaveCount(0);
      for (const width of [390, 1440]) {
        await user.setViewportSize({ width, height: 1000 });
        expect(await user.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await user.screenshot({
          path: testInfo.outputPath('agent-failed-retry-' + width + '.png'),
          fullPage: true,
        });
      }
    } finally {
      await user.request.delete('http://127.0.0.1:43401/upstream/missing-usage');
    }
    await user.request.post('http://127.0.0.1:43401/upstream/agent', {
      data: [{ content: '重试后已恢复，可以继续创作。' }],
    });
    const feedback = user.getByRole('region', { name: '任务反馈', exact: true });
    await expect(feedback).toBeVisible();
    await user.request.post('http://127.0.0.1:43401/upstream/reasoning-stream');
    try {
      await user.getByRole('button', { name: '重试失败步骤', exact: true }).click();
      await expect(user.getByRole('button', { name: '停止任务', exact: true })).toBeVisible();
      await expect(feedback).toHaveCount(0);
    } finally {
      await user.request.delete('http://127.0.0.1:43401/upstream/reasoning-stream');
    }
    await expect(user.locator('.agent-task-status')).toContainText('已完成');
    await expect(user.locator('.agent-turn')).toHaveCount(2);
    await expect(user.locator('.agent-turn').last()).toContainText('重试后已恢复');
    await expect(feedback.getByText('这次结果对你有帮助吗？', { exact: true })).toBeVisible();
    await feedback.getByRole('button', { name: '有帮助', exact: true }).click();
    const thanks = user.getByText('感谢反馈，这会帮助助手持续改进。', { exact: true });
    await expect(thanks).toBeVisible();
    await user.reload();
    await expect(thanks).toBeVisible();
    await expect(feedback).toHaveCount(0);
  } catch (error) {
    await user.screenshot({ path: testInfo.outputPath('agent-user-failure.png'), fullPage: true });
    await testInfo.attach('agent-user-state.txt', {
      body: Buffer.from(await user.locator('body').innerText()),
      contentType: 'text/plain',
    });
    const id = new URL(user.url()).searchParams.get('task');
    if (id) {
      const detail = await readApi(user.request, web + '/api/v1/agent/tasks/' + id);
      await testInfo.attach('agent-task-state.json', {
        body: await detail.body(),
        contentType: 'application/json',
      });
    }
    throw error;
  } finally {
    await context.close();
  }
});

test('用户端及后台找回密码、确认校验、新密码登录和旧设备会话失效', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(60000);
  await page.goto(`${web}/register`);
  await page.getByLabel('用户名', { exact: true }).fill('recovery_browser');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByLabel('邮箱', { exact: true }).fill('recovery-browser@example.test');
  await page.getByRole('button', { name: '发送邮箱验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码已发送');
  await page.getByLabel('邮件验证码').fill(await mailCode(page, 'recovery-browser@example.test'));
  await page.getByRole('button', { name: '注册并进入控制台' }).click();
  await expectAssistant(page, 'recovery_browser');
  await skipSetup(page);
  const oldDevice = await browser.newContext({ storageState: await page.context().storageState() });
  try {
    // 首页只对未登录访客显示登录表单，先退出这台设备，oldDevice 的会话副本仍保留。
    await logout(page);
    await page.goto(`${web}/login`);
    await page.getByRole('link', { name: '忘记密码？' }).click();
    await expect(page.getByRole('heading', { name: '找回密码', exact: true })).toBeVisible();
    await page.getByLabel('已验证邮箱').fill('recovery-browser@example.test');
    await page.getByRole('button', { name: '发送重置验证码' }).click();
    await expect(page.getByRole('status')).toContainText('如该邮箱已绑定并验证');
    await page
      .getByLabel('邮件验证码')
      .fill(await recoveryCode(page, 'recovery-browser@example.test'));
    await page.getByLabel('新密码', { exact: true }).fill('Browser-2026!');
    await page.getByLabel('确认新密码').fill('Different-2026!');
    await page.getByRole('button', { name: '重置密码', exact: true }).click();
    await expect(page.getByText('两次输入的密码不一致', { exact: true })).toBeVisible();
    await page.getByLabel('确认新密码').fill('Browser-2026!');
    for (const width of [360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      if (width === 360 || width === 1440) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: testInfo.outputPath(`password-recovery-${width}.png`),
          fullPage: true,
          animations: 'disabled',
        });
      }
    }
    await page.getByRole('button', { name: '重置密码', exact: true }).click();
    await expect(page.getByRole('heading', { name: '密码已重置' })).toBeVisible();
    expect((await readApi(oldDevice.request, `${web}/api/v1/auth/me`)).status()).toBe(401);
    await page.getByRole('link', { name: '返回登录' }).click();
    await page.getByLabel('邮箱或用户名').fill('recovery-browser@example.test');
    await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(
      page.getByText('登录失败，请检查账号和密码后重试。', { exact: true }),
    ).toBeVisible();
    await page.getByLabel('密码', { exact: true }).fill('Browser-2026!');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.getByLabel('邮件验证码')).toHaveCount(0);
    await expectAssistant(page, 'recovery_browser');
    await logout(page);
    await page.goto(admin);
    await page.getByRole('button', { name: '忘记密码？' }).click();
    await page.getByLabel('已验证邮箱').fill('admin@example.test');
    await page.getByRole('button', { name: '发送重置验证码' }).click();
    await page.getByLabel('邮件验证码').fill(await recoveryCode(page, 'admin@example.test'));
    await page.getByLabel('新密码', { exact: true }).fill('Admin-2026!');
    await page.getByLabel('确认新密码').fill('Admin-2026!');
    for (const width of [360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      if (width === 360 || width === 1440) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: testInfo.outputPath(`admin-password-recovery-${width}.png`),
          fullPage: true,
          animations: 'disabled',
        });
      }
    }
    // Ant Design 的装饰性 loading 图标可能仍出现在可访问名称中，按按钮文字匹配。
    await page.getByRole('button', { name: /重置密码/ }).click();
    await expect(page.getByRole('heading', { name: '密码已重置' })).toBeVisible();
    await page.getByRole('button', { name: '返回登录' }).click();
    await page.getByLabel('用户名或邮箱').fill('platform_admin');
    await page.getByLabel('密码', { exact: true }).fill('Admin-2026!');
    const [adminLogin] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === `${admin}/api/v1/auth/login` && response.request().method() === 'POST',
      ),
      page.getByRole('button', { name: '登录后台' }).click(),
    ]);
    expect(adminLogin.status()).toBe(200);
    await expect(page.getByLabel('邮件验证码')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '运营总览' })).toBeVisible();
  } finally {
    await oldDevice.close();
  }
});
