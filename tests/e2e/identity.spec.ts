import { test, expect, type Page } from '@playwright/test';
import { fixturePassword } from '../support/constants';

test.describe.configure({ mode: 'serial', retries: 0 });
const web = 'http://127.0.0.1:3000';
const admin = 'http://127.0.0.1:3001';
async function register(page: Page, username: string) {
  await page.goto(`${web}/register`);
  await page.getByLabel('用户名', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '注册并进入工作空间' }).click();
  await expect(page.getByRole('heading', { name: `你好，${username}` })).toBeVisible();
}
async function login(page: Page, identifier: string) {
  await page.goto(`${web}/login`);
  await page.getByLabel('用户名或邮箱').fill(identifier);
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录', exact: true }).click();
}
async function mailCode(page: Page, email: string) {
  const inbox = (await (await page.request.get('http://127.0.0.1:43401')).json()) as {
    messages: { to: string; text: string }[];
  };
  const code = inbox.messages
    .filter((m) => m.to === email)
    .at(-1)
    ?.text.match(/\b\d{6}\b/)?.[0];
  expect(code).toBeTruthy();
  return code!;
}

test('网页初始化创建首位管理员，默认用户名密码注册登录及后台隔离', async ({ page }, testInfo) => {
  await page.goto(`${web}/register`);
  await expect(page.getByRole('heading', { name: '初始化 Hotel AI 平台' })).toBeVisible();
  await expect(page.getByLabel('一次性安装码')).toHaveCount(0);
  await page.getByLabel('用户名', { exact: true }).fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '创建平台管理员' }).click();
  await expect(page.getByRole('heading', { name: '你好，platform_admin' })).toBeVisible();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await register(page, 'hotel_owner');
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveCount(0);
  await page.goto(admin);
  await expect(page.getByText('没有平台管理员权限', { exact: true })).toBeVisible();
  await page.goto(`${web}/dashboard`);
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await login(page, 'HOTEL_OWNER');
  await expect(page.getByRole('heading', { name: '你好，hotel_owner' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('workspace.png'), fullPage: true });
});

test('后台保存渠道后自动拉取、确认模型、测试连接并配置平台路由和价格', async ({
  page,
}, testInfo) => {
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await page.getByRole('menuitem', { name: '渠道与模型', exact: true }).click();
  const { channelFixture } = (await (await page.request.get('http://127.0.0.1:43401')).json()) as {
    channelFixture: { baseUrl: string; apiKey: string };
  };
  await page.getByRole('button', { name: '新增渠道', exact: true }).click();
  await page.getByLabel('渠道名称', { exact: true }).fill('浏览器测试渠道');
  await page.getByLabel('渠道 API 地址', { exact: true }).fill(channelFixture.baseUrl);
  await page.getByLabel('API 密钥', { exact: true }).fill(channelFixture.apiKey);
  await page.getByRole('switch', { name: '启用渠道', exact: true }).click();
  await page.getByRole('button', { name: '保存渠道', exact: true }).click();
  await expect(page.getByText('待确认的同步差异', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '确认同步差异', exact: true }).click();
  await page.getByRole('button', { name: '配置 auto', exact: true }).click();
  await page.getByLabel('模型协议与能力').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('Chat Completions · 文本', { exact: true }).last().click();
  await page.getByRole('switch', { name: '启用上游模型', exact: true }).click();
  await page.getByRole('button', { name: '保存模型配置', exact: true }).click();
  await expect(page.getByText('模型能力与状态已保存。', { exact: true })).toBeVisible();
  const textRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: '配置 auto', exact: true }) });
  await textRow.getByRole('button', { name: '测试连接', exact: true }).click();
  await page.getByRole('checkbox', { name: '我确认使用渠道额度进行测试' }).check();
  await page.getByLabel('测试操作确认密码').fill(fixturePassword);
  await page.getByRole('button', { name: '执行连接测试' }).click();
  await expect(page.getByText(/上游响应验证通过/)).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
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
  await page.getByLabel('每百万输入 Token 积分').fill('100');
  await page.getByLabel('每百万缓存输入 Token 积分').fill('10');
  await page.getByLabel('每百万输出 Token 积分').fill('200');
  await page.getByRole('button', { name: '追加价格版本' }).click();
  await expect(
    page.getByText('新的价格版本已追加，历史版本保持不变。', { exact: true }),
  ).toBeVisible();
  await page.getByRole('switch', { name: '启用平台模型 酒店文本' }).click();
  await expect(page.getByRole('switch', { name: '启用平台模型 酒店文本' })).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('channels-models.png'), fullPage: true });
});

test('两个酒店账号通过站内邀请协作，仅被分配酒店可见，成员不能提权', async ({ page, browser }) => {
  await login(page, 'hotel_owner');
  await expect(page.getByRole('heading', { name: '你好，hotel_owner' })).toBeVisible();
  await page.getByLabel('新酒店名称').fill('临江酒店');
  await page.getByRole('button', { name: '创建酒店', exact: true }).click();
  await expect(page.getByRole('button', { name: /临江酒店/ })).toBeVisible();
  await page.getByLabel('新酒店名称').fill('山景酒店');
  await page.getByRole('button', { name: '创建酒店', exact: true }).click();
  await expect(page.getByRole('button', { name: /山景酒店/ })).toBeVisible();
  const context = await browser.newContext();
  const colleague = await context.newPage();
  try {
    await register(colleague, 'hotel_staff');
    await page.getByLabel('用户名或邮箱', { exact: true }).fill('hotel_staff');
    await page.getByRole('button', { name: '发送邀请', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('站内邀请');
    await colleague.reload();
    await colleague.getByRole('button', { name: '接受邀请' }).click();
    await expect(colleague.getByRole('status')).toContainText('已加入');
    await page.reload();
    await page.getByRole('button', { name: /临江酒店/ }).click();
    await page.getByLabel('分配工作空间成员').selectOption({ label: 'hotel_staff' });
    await page.getByLabel('酒店权限', { exact: true }).selectOption('VIEWER');
    await page.getByRole('button', { name: '分配到酒店' }).click();
    await expect(page.getByRole('status')).toContainText('操作已完成');
    await colleague.reload();
    await colleague
      .getByLabel('当前工作空间')
      .selectOption({ label: 'hotel_owner 的工作空间 · 成员' });
    await expect(colleague.getByRole('button', { name: /临江酒店/ })).toBeVisible();
    await expect(colleague.getByRole('button', { name: /山景酒店/ })).toHaveCount(0);
    await expect(colleague.getByRole('button', { name: '创建酒店', exact: true })).toHaveCount(0);
    await colleague.getByRole('button', { name: /临江酒店/ }).click();
    await expect(colleague.getByRole('button', { name: '编辑酒店名称' })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('账号安全展示设备会话并可退出其他设备', async ({ page, browser }) => {
  await login(page, 'hotel_owner');
  await expect(page.getByRole('heading', { name: '你好，hotel_owner' })).toBeVisible();
  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    await login(other, 'hotel_owner');
    await expect(other.getByRole('heading', { name: '你好，hotel_owner' })).toBeVisible();
    await page.getByRole('button', { name: '账号安全与会话', exact: true }).click();
    await expect(page.getByText('当前设备', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '退出其他设备', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('操作成功');
    await other.reload();
    await expect(other.getByRole('heading', { name: '登录 Hotel AI' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('后台保存可选 SMTP、测试投递、绑定管理员邮箱并开启邮件注册登录验证', async ({
  page,
}, testInfo) => {
  await page.goto(admin);
  await page.getByLabel('用户名或邮箱').fill('platform_admin');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('heading', { name: '用户管理' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'SMTP 与邮件验证' }).click();
  const { smtpConfig } = (await (await page.request.get('http://127.0.0.1:43401')).json()) as {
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
  await page.getByRole('button', { name: '发送测试邮件' }).click();
  await expect(page.getByText('操作成功', { exact: true }).last()).toBeVisible();
  await page.getByLabel('管理员邮箱', { exact: true }).fill('admin@example.test');
  await page.getByLabel('当前管理员密码', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: '发送绑定验证码' }).click();
  await expect(page.getByLabel('邮件验证码')).toBeVisible();
  await page.getByLabel('邮件验证码').fill(await mailCode(page, 'admin@example.test'));
  await page.getByRole('button', { name: '验证管理员邮箱' }).click();
  await expect(page.getByText('已验证邮箱：admin@example.test')).toBeVisible();
  await page.getByRole('switch', { name: '启用全平台邮箱验证' }).click();
  await page.getByRole('button', { name: '保存 SMTP 配置' }).click();
  await expect(page.getByText('操作成功', { exact: true }).last()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('smtp-admin.png'), fullPage: true });
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.goto(`${web}/register`);
  await page.getByLabel('用户名', { exact: true }).fill('verified_hotel');
  await page.getByLabel('密码', { exact: true }).fill(fixturePassword);
  await page.getByLabel('邮箱', { exact: true }).fill('verified@example.test');
  await page.getByRole('button', { name: '发送邮箱验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码已发送');
  await page.getByLabel('邮件验证码').fill(await mailCode(page, 'verified@example.test'));
  await page.getByRole('button', { name: '注册并进入工作空间' }).click();
  await expect(page.getByRole('heading', { name: '你好，verified_hotel' })).toBeVisible();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await login(page, 'verified@example.test');
  await expect(page.getByLabel('邮件验证码')).toBeVisible();
  await page.getByLabel('邮件验证码').fill(await mailCode(page, 'verified@example.test'));
  await page.getByRole('button', { name: '验证并登录' }).click();
  await expect(page.getByRole('heading', { name: '你好，verified_hotel' })).toBeVisible();
});
