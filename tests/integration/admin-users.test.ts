import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';
import type { AdminUserPage } from '../../packages/contracts/src/identity';

describe('管理后台用户列表', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    fixture = await testApplication();
    admin = request.agent(fixture.app.getHttpServer());
    const csrf = await admin.get('/api/v1/auth/csrf').expect(200);
    await admin
      .post('/api/v1/auth/setup')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf.body.csrfToken)
      .send({ username: 'platform_owner', password: fixturePassword })
      .expect(201);

    const now = Date.now();
    await fixture.database.user.createMany({
      data: Array.from({ length: 27 }, (_, index) => ({
        username: `account_${String(index).padStart(2, '0')}`,
        email: index === 26 ? 'only@example.test' : null,
        passwordHash: 'unused',
        platformRole: index < 2 ? 'ADMIN' : 'USER',
        status: index === 0 || index === 2 ? 'DISABLED' : 'ACTIVE',
        createdAt: new Date(now + (index + 1) * 1000),
      })),
    });
  });

  afterAll(async () => {
    await fixture?.close();
  });

  async function load(query = ''): Promise<AdminUserPage> {
    return (await admin.get('/api/v1/admin/users' + query).expect(200)).body;
  }

  it('默认 20 条，按所选条数分页，分类计数跨页保持一致', async () => {
    const all = await load();
    expect(all.items).toHaveLength(20);
    expect(all.counts).toEqual({ ALL: 28, ADMIN: 3, USER: 25, DISABLED: 2 });
    const second = await load('?page=2&pageSize=10');
    expect(second.page).toBe(2);
    expect(second.items.map((user) => user.username)).toEqual(
      all.items.slice(10).map((user) => user.username),
    );
    expect(second.counts).toEqual(all.counts);
    expect((await load('?pageSize=50')).items).toHaveLength(28);
    await admin.get('/api/v1/admin/users?pageSize=101').expect(400);
  });

  it('先按所选类别筛选再分页，搜索更新所有类别数字', async () => {
    const admins = await load('?filter=ADMIN&page=8&pageSize=10');
    expect(admins).toMatchObject({ total: 3, page: 1, counts: { ALL: 28, ADMIN: 3 } });
    expect(admins.items.map((user) => user.username)).toEqual([
      'account_01',
      'account_00',
      'platform_owner',
    ]);
    const disabled = await load('?filter=DISABLED');
    expect(disabled.total).toBe(2);
    expect(disabled.items.map((user) => user.platformRole)).toEqual(['USER', 'ADMIN']);
    const searched = await load('?search=only%40example.test&filter=ADMIN');
    expect(searched).toEqual({
      total: 0,
      page: 1,
      items: [],
      counts: { ALL: 1, ADMIN: 0, USER: 1, DISABLED: 0 },
    });
  });
});
