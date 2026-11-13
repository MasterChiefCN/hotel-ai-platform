import { expect, test } from '@playwright/test';

test('用户端与后台标签页使用智宿AI标志，ICO包含三种尺寸', async ({ page, request }) => {
  for (const origin of ['http://127.0.0.1:3000', 'http://127.0.0.1:3001']) {
    await page.goto(origin + (origin.endsWith('3000') ? '/login' : '/'));
    const svg = page.locator('link[rel="icon"][type="image/svg+xml"]');
    await expect(svg).toHaveAttribute('href', /\/icon\.svg(?:\?|$)/);
    const icon = await request.get(origin + '/favicon.ico');
    expect(icon.ok()).toBe(true);
    const bytes = await icon.body();
    expect(bytes.readUInt16LE(0)).toBe(0);
    expect(bytes.readUInt16LE(2)).toBe(1);
    expect(bytes.readUInt16LE(4)).toBe(3);
    expect([bytes[6], bytes[22], bytes[38]]).toEqual([16, 32, 48]);
    const vector = await request.get(origin + '/icon.svg');
    expect(vector.ok()).toBe(true);
    expect(await vector.text()).toContain('M3 39V13L15 6v33H3Z');
  }
});
