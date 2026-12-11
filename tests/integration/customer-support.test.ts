import { toBuffer } from 'qrcode';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixturePassword, testApplication } from '../support/application';

type Client = ReturnType<typeof request.agent>;
const origin = 'http://localhost:3000';
const blankGuide = { guideRevision: 0, guideUrl: '', guideEnabled: true };

describe('概览页客服二维码', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: Client;
  let user: Client;
  let guest: Client;

  const csrf = async (client: Client) =>
    (await client.get('/api/v1/auth/csrf').expect(200)).body.csrfToken as string;

  async function save(client: Client, revision: number, description?: string, image?: Buffer) {
    const token = await csrf(client);
    const req = client
      .post('/api/v1/admin/customer-support')
      .set('Origin', origin)
      .set('x-csrf-token', token)
      .field('revision', String(revision));
    if (description !== undefined) req.field('description', description);
    if (image) req.attach('file', image, { filename: 'qr.png', contentType: 'image/png' });
    return req;
  }

  async function visibility(client: Client, revision: number, enabled: boolean) {
    const token = await csrf(client);
    return client
      .patch('/api/v1/admin/customer-support/visibility')
      .set('Origin', origin)
      .set('x-csrf-token', token)
      .send({ revision, enabled });
  }

  async function guide(client: Client, guideRevision: number, value: string | boolean) {
    const token = await csrf(client);
    return client
      .patch('/api/v1/admin/usage-guide')
      .set('Origin', origin)
      .set('x-csrf-token', token)
      .send({
        guideRevision,
        ...(typeof value === 'string' ? { guideUrl: value } : { guideEnabled: value }),
      });
  }

  beforeAll(async () => {
    fixture = await testApplication();
    const server = fixture.app.getHttpServer();
    admin = request.agent(server);
    user = request.agent(server);
    guest = request.agent(server);
    const adminToken = await csrf(admin);
    await admin
      .post('/api/v1/auth/setup')
      .set('Origin', origin)
      .set('x-csrf-token', adminToken)
      .send({ username: 'support_admin', password: fixturePassword })
      .expect(201);
    const userToken = await csrf(user);
    await user
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .set('x-csrf-token', userToken)
      .send({ username: 'support_user', password: fixturePassword })
      .expect(201);
  });
  afterAll(async () => {
    await fixture?.close();
  });

  it('管理员上传、更换二维码或单独保存选填说明，普通用户只能读取当前版本', async () => {
    await guest.get('/api/v1/customer-support').expect(401);
    await guest.get('/api/v1/public/customer-support').expect(403);
    await user
      .get('/api/v1/customer-support')
      .expect(200, { revision: 0, description: '', enabled: true, ...blankGuide });
    await user.get('/api/v1/customer-support/qr/0').expect(404);
    const first = await toBuffer('customer-support-test-a', { width: 320 });
    const second = await toBuffer('customer-support-test-b', { width: 320 });
    expect((await save(user, 0, '', first)).status).toBe(403);
    await admin
      .post('/api/v1/admin/customer-support')
      .set('Origin', origin)
      .field('revision', '0')
      .attach('file', first, 'qr.png')
      .expect(403);
    expect((await save(admin, 0)).status).toBe(400);
    expect((await save(admin, 0, '', Buffer.from('<svg/>'))).status).toBe(400);

    const created = await save(admin, 0, undefined, first);
    expect(created.status).toBe(200);
    expect(created.body).toEqual({ revision: 1, description: '', enabled: true, ...blankGuide });
    const initial = await user
      .get('/api/v1/customer-support/qr/1')
      .expect('Content-Type', 'image/png')
      .expect('X-Content-Type-Options', 'nosniff')
      .expect(200);

    const changed = await save(admin, 1, '  工作日 9:00–18:00  ', second);
    expect(changed.status).toBe(200);
    await user.get('/api/v1/customer-support').expect(200, {
      revision: 2,
      description: '工作日 9:00–18:00',
      enabled: true,
      ...blankGuide,
    });
    const current = await user.get('/api/v1/customer-support/qr/2').expect(200);
    expect(current.body).not.toEqual(initial.body);
    expect((await save(admin, 1, '过期配置', first)).status).toBe(409);
    await user.get('/api/v1/customer-support/qr/1').expect(404);
    expect((await save(admin, 2, '   ')).body).toEqual({
      revision: 3,
      description: '',
      enabled: true,
      ...blankGuide,
    });
    const same = await user.get('/api/v1/customer-support/qr/3').expect(200);
    expect(same.body).toEqual(current.body);
    expect(
      await fixture.database.auditLog.count({
        where: { action: 'platform.customer-support.updated', targetId: 'default' },
      }),
    ).toBe(3);

    const adminToken = await csrf(admin);
    await admin
      .patch('/api/v1/admin/platform-settings')
      .set('Origin', origin)
      .set('x-csrf-token', adminToken)
      .send({ revision: 0, guestModeEnabled: true })
      .expect(200);
    await guest
      .get('/api/v1/public/customer-support')
      .expect(200, { revision: 3, description: '', enabled: true, ...blankGuide });
    await guest.get('/api/v1/public/customer-support/qr/3').expect(200, current.body);

    const description = '工作日接待';
    expect((await save(admin, 3, description)).body).toEqual({
      revision: 4,
      description,
      enabled: true,
      ...blankGuide,
    });
    expect((await visibility(user, 4, false)).status).toBe(403);
    expect((await visibility(admin, 3, false)).status).toBe(409);
    const hidden = await visibility(admin, 4, false);
    expect(hidden.status).toBe(200);
    expect(hidden.body).toEqual({ revision: 5, description, enabled: false, ...blankGuide });
    await admin.get('/api/v1/customer-support').expect(200, hidden.body);
    await admin.get('/api/v1/customer-support/qr/5').expect(200, current.body);
    const empty = { revision: 0, description: '', enabled: false, ...blankGuide };
    await user.get('/api/v1/customer-support').expect(200, empty);
    await guest.get('/api/v1/public/customer-support').expect(200, empty);
    await user.get('/api/v1/customer-support/qr/5').expect(404);
    await guest.get('/api/v1/public/customer-support/qr/5').expect(404);

    const visible = await visibility(admin, 5, true);
    expect(visible.status).toBe(200);
    expect(visible.body).toEqual({ revision: 6, description, enabled: true, ...blankGuide });
    await user.get('/api/v1/customer-support').expect(200, visible.body);
    await user.get('/api/v1/customer-support/qr/6').expect(200, current.body);
    expect(
      await fixture.database.auditLog.count({
        where: { action: 'platform.customer-support.visibility-updated', targetId: 'default' },
      }),
    ).toBe(2);
  });

  it('教程链接可独立配置，客服关闭时仍可读取教程', async () => {
    const link = 'https://docs.example.test/docx/guide';
    const support = (await admin.get('/api/v1/customer-support').expect(200)).body;
    expect((await guide(user, 0, link)).status).toBe(403);
    expect((await guide(admin, 0, 'javascript:alert(1)')).status).toBe(400);
    expect((await guide(admin, 0, 'https://name:secret@docs.example.test')).status).toBe(400);
    expect((await guide(admin, 0, 'not-a-url')).status).toBe(400);
    const published = await guide(admin, 0, '  ' + link + '  ');
    expect(published.status).toBe(200);
    expect(published.body).toEqual({ guideRevision: 1, guideUrl: link, guideEnabled: true });
    await admin.get('/api/v1/customer-support').expect(200, { ...support, ...published.body });
    expect((await guide(admin, 0, '')).status).toBe(409);

    expect((await visibility(admin, support.revision, false)).status).toBe(200);
    const hidden = { revision: 0, description: '', enabled: false, ...published.body };
    await user.get('/api/v1/customer-support').expect(200, hidden);
    await guest.get('/api/v1/public/customer-support').expect(200, hidden);

    expect((await guide(user, 1, false)).status).toBe(403);
    expect((await guide(admin, 0, false)).status).toBe(409);
    const disabled = await guide(admin, 1, false);
    expect(disabled.status).toBe(200);
    expect(disabled.body).toEqual({ guideRevision: 2, guideUrl: link, guideEnabled: false });
    await admin.get('/api/v1/customer-support').expect(200, {
      ...support,
      revision: support.revision + 1,
      enabled: false,
      ...disabled.body,
    });
    const hiddenGuide = { ...hidden, ...disabled.body, guideUrl: '' };
    await user.get('/api/v1/customer-support').expect(200, hiddenGuide);
    await guest.get('/api/v1/public/customer-support').expect(200, hiddenGuide);

    const restored = await guide(admin, 2, true);
    expect(restored.body).toEqual({ guideRevision: 3, guideUrl: link, guideEnabled: true });
    await user.get('/api/v1/customer-support').expect(200, { ...hidden, ...restored.body });
    expect((await guide(admin, 3, '')).body).toEqual({
      guideRevision: 4,
      guideUrl: '',
      guideEnabled: true,
    });
  });
});
