import { fork } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { Workbook } from 'exceljs';
import sharp from 'sharp';
import { fixturePassword } from '../support/constants';

const fixtureWeb = 'http://127.0.0.1:3000';
const fixtureAdmin = 'http://127.0.0.1:3001';
const web = process.env.SUPPLIER_TEST_WEB_ORIGIN ?? fixtureWeb;
const admin = process.env.SUPPLIER_TEST_ADMIN_ORIGIN ?? fixtureAdmin;
const catalogue = web + '/dashboard/suppliers';
const company = '浏览器测试用品公司';
const productNames = ['雪松洗发液', '雪松沐浴露', '润肤乳', '旅行牙刷', '棉柔洗脸巾', '挂耳咖啡'];

test('Excel 批量上架后按品类和系列浏览，商品卡片打开单品详情', async ({ browser }) => {
  test.setTimeout(90_000);
  const server = fork(resolve(__dirname, '../support/visual-cards-server.ts'), {
    execArgv: ['--import', 'tsx'],
    silent: true,
    windowsHide: true,
  });
  const managerContext = await browser.newContext();
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const port = await new Promise<number>((resolvePort, reject) => {
      const timeout = setTimeout(() => reject(new Error('供应链测试 API 启动超时')), 30_000);
      server.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      server.once('message', (message: { port?: number }) => {
        clearTimeout(timeout);
        if (message.port) resolvePort(message.port);
        else reject(new Error('供应链测试 API 启动失败'));
      });
    });
    const target = `http://127.0.0.1:${port}`;
    for (const context of [managerContext, guestContext]) {
      await context.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const headers = await route.request().allHeaders();
        if (url.origin === admin) headers['x-hotel-client'] = 'admin';
        if (headers.origin === admin) headers.origin = fixtureAdmin;
        if (headers.origin === web) headers.origin = fixtureWeb;
        const response = await route.fetch({ url: target + url.pathname + url.search, headers });
        await route.fulfill({ response });
      });
    }

    const manager = await managerContext.newPage();
    const guest = await guestContext.newPage();
    const api = target + '/api/v1';
    const csrf = await manager.request.get(api + '/auth/csrf');
    expect(csrf.ok()).toBe(true);
    const setup = await manager.request.post(api + '/auth/setup', {
      headers: { Origin: fixtureWeb, 'x-csrf-token': (await csrf.json()).csrfToken },
      data: { username: 'suppliers_browser', password: fixturePassword },
    });
    expect(setup.ok(), await setup.text()).toBe(true);

    await guest.goto(web);
    const footer = guest.getByRole('navigation', { name: '页脚导航' });
    await expect(footer.getByRole('link', { name: '套餐订阅' })).toBeVisible();
    await expect(footer.getByRole('link', { name: '酒店供应链' })).toHaveCount(0);
    await guest.goto(catalogue);
    await expect(guest.getByRole('heading', { name: '暂无上架品类' })).toBeVisible();
    await manager.goto(admin + '/#hotel-suppliers');
    await manager.getByRole('button', { name: '新增供应商' }).click();
    const editor = manager.getByRole('dialog', { name: '新增供应商' });
    const templatePath = '/admin/hotel-suppliers/template';
    await expect(editor.getByRole('link', { name: '下载 Excel 模板' })).toHaveAttribute(
      'href',
      '/api/v1' + templatePath,
    );
    const template = await manager.request.get(api + templatePath);
    expect(template.ok()).toBe(true);
    expect(template.headers()['content-disposition']).toContain('hotel-supply-template.xlsx');
    const workbook = new Workbook();
    await workbook.xlsx.load(Uint8Array.from(await template.body()).buffer);
    workbook.getWorksheet('供应商')!.getRow(2).values = [
      company,
      '采购联系人',
      '400-000-3100',
      '',
      '可寄样',
    ];
    const sheet = workbook.getWorksheet('产品')!;
    const png = (background: string) =>
      sharp({ create: { width: 90, height: 60, channels: 3, background } })
        .png()
        .toBuffer();
    const photo = await png('#487869');
    const photoId = workbook.addImage({
      base64: `data:image/png;base64,${photo.toString('base64')}`,
      extension: 'png',
    });
    for (const [index, name] of productNames.entries()) {
      sheet.getRow(index + 2).values = [
        index < 5 ? '日用品' : '食品饮料',
        index < 2 ? '雪松系列' : '',
        name,
        '标准装',
        8.5 + index,
        '件',
        12.5 + index,
        '件',
        4,
        '箱',
      ];
      sheet.addImage(photoId, { tl: { col: 10, row: index + 1 }, ext: { width: 85, height: 55 } });
    }
    await editor.locator('input[aria-label="选择供应商 Excel 文件"]').setInputFiles({
      name: '供应链测试模板.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    await expect(editor.getByText('已回填 6 款产品，请检查后保存。')).toBeVisible();
    await expect(editor.getByLabel('公司／品牌名称')).toHaveValue(company);
    await editor.getByLabel('日用品封面上传图片').setInputFiles({
      name: '日用品封面.png',
      mimeType: 'image/png',
      buffer: await png('#a78858'),
    });
    await editor.getByText('上架展示', { exact: true }).click();
    await editor.getByRole('button', { name: '保存并上架' }).click();
    await expect(editor).toBeHidden();
    const row = manager.getByRole('row', { name: new RegExp(company) });
    await expect(row.getByRole('cell', { name: '6', exact: true })).toBeVisible();

    await guest.reload();
    const cards = guest.getByRole('region', { name: '供应链品类' }).getByRole('link');
    await expect(cards).toHaveCount(2);
    const daily = cards.filter({ hasText: '日用品' });
    await expect(daily).toContainText('客房用品');
    await expect(daily).toContainText(company);
    await expect(daily.locator('img')).toHaveAttribute('src', /\/category-covers\//);
    await expect
      .poll(() => daily.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await daily.click();
    await expect(guest.getByRole('heading', { name: '日用品', exact: true })).toBeVisible();
    const series = guest
      .locator('section')
      .filter({ has: guest.getByRole('heading', { name: '雪松系列', exact: true }) });
    await expect(series.getByRole('link')).toHaveCount(2);
    const guestProduct = series.getByRole('link', { name: /雪松沐浴露/ });
    await expect(guestProduct).toContainText('建议售价 登录后查看 / 件');
    await expect(guestProduct).not.toContainText('¥13.50');
    await expect(guest.getByText('挂耳咖啡')).toHaveCount(0);
    await guestProduct.click();
    await expect(guest.getByRole('heading', { name: '登录后查看供货详情' })).toBeVisible();
    const singleItemUrl = guest.url();

    const buyer = await managerContext.newPage();
    await buyer.goto(singleItemUrl);
    await expect(buyer.getByRole('heading', { name: '雪松沐浴露', level: 1 })).toBeVisible();
    await expect(buyer.getByRole('article')).toHaveCount(1);
    await expect(buyer.getByText('供货价', { exact: true })).toBeVisible();
    await expect(buyer.getByText('雪松洗发液', { exact: true })).toHaveCount(0);
    await buyer.getByRole('link', { name: '返回日用品' }).click();
    const buyerProduct = buyer.getByRole('link', { name: /雪松沐浴露/ });
    await expect(buyerProduct).toContainText('建议售价 ¥13.50 / 件');
    await buyer.getByRole('link', { name: '联系供应商', exact: true }).click();
    await expect(buyer.getByRole('link', { name: '400-000-3100' })).toBeVisible();
    await expect(buyer.getByRole('article')).toHaveCount(0);

    await row.getByRole('button', { name: '下架隐藏' }).click();
    await expect(row).toContainText('未上架');
    await guest.goto(catalogue);
    await expect(guest.getByRole('heading', { name: '暂无上架品类' })).toBeVisible();
  } finally {
    await Promise.all([managerContext.close(), guestContext.close()]);
    if (server.connected) {
      const exited = once(server, 'exit');
      server.send('close');
      const timeout = setTimeout(() => server.kill(), 5000);
      try {
        await exited;
      } finally {
        clearTimeout(timeout);
      }
    }
  }
});
