import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { fixturePassword, testApplication } from '../support/application';
import { postPromotionEntry } from '../../packages/promotion/src/ledger';
import type { PromotionProduct } from '../../packages/contracts/src/promotion';

type Agent = ReturnType<typeof request.agent>;
const origin = 'http://localhost:3000';
const mall = '/api/v1/promotion/mall';
const adminMall = '/api/v1/admin/promotion/mall';
const alipayAccount = 'mall-test-account@example.test';
const requestId = () => randomUUID().replaceAll('-', '');

describe('推广积分商城', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let secondAdmin: Agent;
  let user: Agent;
  let outsider: Agent;
  let userId: string;
  let image: Buffer;
  let product: PromotionProduct;

  const agent = () => request.agent(f.app.getHttpServer());
  const csrf = async (client: Agent) =>
    (await client.get('/api/v1/auth/csrf').expect(200)).body.csrfToken as string;
  async function write(client: Agent, path: string, body: object = {}) {
    const token = await csrf(client);
    return client.post(path).set('Origin', origin).set('x-csrf-token', token).send(body);
  }

  async function save(client: Agent, data: PromotionProduct, file?: Buffer) {
    const token = await csrf(client);
    const req = client
      .post(adminMall + '/products/save')
      .set('Origin', origin)
      .set('x-csrf-token', token)
      .field('data', JSON.stringify(data));
    if (file) req.attach('file', file, 'reward.png');
    return req;
  }

  async function register(client: Agent, username: string) {
    const result = await write(client, '/api/v1/auth/register', {
      username,
      password: fixturePassword,
    });
    expect(result.status).toBe(201);
    return result.body.user.id as string;
  }

  async function points(delta: bigint) {
    await f.database.$transaction((tx) =>
      postPromotionEntry(tx, {
        userId,
        delta,
        kind: 'ADJUST',
        operationKey: requestId(),
        reason: '测试后台扣减',
      }),
    );
  }

  async function credit(amount: bigint) {
    // 商城只读取已到账余额，推广奖励发放在 promotion.test.ts 独立验证。
    await f.database.promotionAccount.upsert({
      where: { userId },
      create: { userId, balance: amount },
      update: { balance: { increment: amount } },
    });
  }

  const balance = async () => (await user.get('/api/v1/promotion').expect(200)).body.balance;
  const order = (id: string) => admin.get(adminMall + '/redemptions/' + id).expect(200);
  const action = (client: Agent, id: string, body: object) =>
    write(client, adminMall + '/redemptions/' + id + '/action', body);
  const submit = (chosen = product, key = requestId(), account = alipayAccount) =>
    write(user, mall + '/redemptions', {
      productId: chosen.id,
      productRevision: chosen.revision,
      requestId: key,
      alipayAccount: account,
    });

  beforeAll(async () => {
    f = await testApplication();
    await f.app.listen(0, '127.0.0.1');
    admin = agent();
    const setup = await write(admin, '/api/v1/auth/setup', {
      username: 'mall_admin',
      password: fixturePassword,
    });
    expect(setup.status).toBe(201);
    secondAdmin = agent();
    const otherAdminId = await register(secondAdmin, 'mall_cashier');
    await f.database.user.update({ where: { id: otherAdminId }, data: { platformRole: 'ADMIN' } });
    user = agent();
    userId = await register(user, 'mall_member');
    outsider = agent();
    await register(outsider, 'mall_outsider');
    image = await sharp({ create: { width: 220, height: 140, channels: 3, background: '#647e65' } })
      .png()
      .toBuffer();
  });

  afterAll(async () => await f?.close());

  it('只展示已上架商品，上传受 CSRF、角色和图像解码保护，重复上架请求不会重复建商品', async () => {
    const draft = {
      id: randomUUID(),
      name: '现金奖励',
      cashAmount: '10.25',
      pointCost: '70.50',
      active: false,
      revision: 0,
    };
    expect((await save(user, draft, image)).status).toBe(403);
    expect(
      (
        await admin
          .post(adminMall + '/products/save')
          .set('Origin', origin)
          .field('data', JSON.stringify(draft))
      ).status,
    ).toBe(403);
    expect((await save(admin, draft)).status).toBe(400);
    expect((await save(admin, draft, Buffer.from('fake image'))).status).toBe(400);
    const created = await save(admin, draft, image);
    expect(created.status).toBe(200);
    expect((await save(admin, draft, image)).body).toEqual(created.body);
    expect((await user.get(mall + '/products').expect(200)).body).toEqual({ items: [], total: 0 });
    await user.get(mall + '/products/' + draft.id + '/image').expect(404);
    await admin
      .get(adminMall + '/products/' + draft.id + '/image')
      .expect('Content-Type', /image\/webp/)
      .expect(200);
    const published = await save(admin, { ...created.body, active: true });
    expect(published.status).toBe(200);
    product = published.body;
    expect(product.revision).toBe(2);
    expect((await user.get(mall + '/products').expect(200)).body.items).toEqual([product]);
    await user
      .get(mall + '/products/' + product.id + '/image')
      .expect('X-Content-Type-Options', 'nosniff')
      .expect(200);
    await agent()
      .get(mall + '/products')
      .expect(401);
  });

  it('并发及重复兑换只扣一次，商品下架和改价保留已下单快照，拒绝并发只退一次', async () => {
    await credit(10000n);
    await csrf(user);
    const same = requestId();
    const competing = requestId();
    const [first, second, third] = await Promise.all([
      submit(product, same),
      submit(product, same),
      submit(product, competing),
    ]);
    expect(second.status).toBe(first.status);
    expect([first.status, third.status].sort()).toEqual([201, 409]);
    const winner = first.status === 201 ? first : third;
    const key = first.status === 201 ? same : competing;
    expect((await submit(product, key)).body.id).toBe(winner.body.id);
    expect(await balance()).toBe('29.50');
    expect((await submit()).status).toBe(409);
    expect((await submit(product, key, 'different@example.test')).status).toBe(409);
    const id = winner.body.id as string;
    const saved = await f.database.promotionRedemption.findUniqueOrThrow({ where: { id } });
    expect(saved.encryptedAccount).not.toContain(alipayAccount);
    expect(JSON.stringify(winner.body)).not.toContain(alipayAccount);
    expect((await outsider.get(mall + '/redemptions').expect(200)).body.items).toEqual([]);
    await user.get(adminMall + '/redemptions/' + id).expect(403);
    const updated = await save(admin, {
      ...product,
      cashAmount: '20.00',
      pointCost: '50.00',
      active: false,
    });
    expect(updated.status).toBe(200);
    expect((await submit()).status).toBe(409);
    expect((await submit(product, key)).body.id).toBe(id);
    expect((await order(id)).body).toMatchObject({
      pointCost: '70.50',
      cashAmount: '10.25',
      status: 'PENDING',
    });

    const reject = { action: 'reject', revision: 1, reason: '收款账号需重新核对' };
    const actions = await Promise.all([action(admin, id, reject), action(admin, id, reject)]);
    expect(actions.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await balance()).toBe('100.00');
    const rows = await f.database.promotionLedger.findMany({
      where: { redemptionId: id },
      orderBy: { delta: 'asc' },
    });
    expect(rows.map(({ kind, delta }) => [kind, delta])).toEqual([
      ['REDEEM', -7050n],
      ['REDEEM_BACK', 7050n],
    ]);
    await expect(
      f.database.promotionRedemption.update({ where: { id }, data: { cashMinor: 1 } }),
    ).rejects.toThrow(/immutable promotion redemption snapshot/);
    await expect(
      f.database.promotionLedger.update({ where: { id: rows[0]!.id }, data: { delta: -1n } }),
    ).rejects.toThrow(/immutable/);
    expect((await user.get(mall + '/redemptions').expect(200)).body.items[0]).toMatchObject({
      status: 'REJECTED',
      reason: reject.reason,
      maskedAccount: '••••est',
    });
    const reactivated = await save(admin, { ...updated.body, active: true });
    expect(reactivated.status).toBe(200);
    product = reactivated.body;
  });

  it('负余额拦截领取，管理员互斥领取，确认金额和交易流水号唯一，已打款凭证可重试', async () => {
    const created = await submit();
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect((await write(admin, adminMall + '/redemptions/' + id + '/account')).status).toBe(403);
    expect((await action(admin, id, { action: 'approve', revision: 1 })).status).toBe(200);
    await points(-6000n);
    expect(await balance()).toBe('-10.00');
    expect((await submit()).status).toBe(409);
    expect((await action(admin, id, { action: 'claim', revision: 2 })).body.message).toContain(
      '余额为负',
    );
    await credit(11000n);
    const claims = await Promise.all([
      action(admin, id, { action: 'claim', revision: 2 }),
      action(secondAdmin, id, { action: 'claim', revision: 2 }),
    ]);
    expect(claims.map((response) => response.status).sort()).toEqual([200, 409]);
    const claimant = claims[0]!.status === 200 ? admin : secondAdmin;
    const other = claimant === admin ? secondAdmin : admin;
    expect((await write(other, adminMall + '/redemptions/' + id + '/account')).status).toBe(403);
    expect((await write(claimant, adminMall + '/redemptions/' + id + '/account')).body).toEqual({
      alipayAccount,
    });
    const confirm = {
      action: 'confirm',
      revision: 3,
      paidAmount: '20.00',
      transactionNo: '2026112312345678',
    };
    expect((await action(other, id, confirm)).status).toBe(403);
    expect((await action(claimant, id, { ...confirm, paidAmount: '19.99' })).status).toBe(409);
    await points(-12000n);
    expect((await action(claimant, id, confirm)).body.status).toBe('PAID');
    expect((await action(claimant, id, confirm)).body.status).toBe('PAID');
    expect(await balance()).toBe('-20.00');

    await credit(12000n);
    const next = await submit();
    expect(next.status).toBe(201);
    const nextId = next.body.id as string;
    expect((await action(admin, nextId, { action: 'approve', revision: 1 })).status).toBe(200);
    expect((await action(admin, nextId, { action: 'claim', revision: 2 })).status).toBe(200);
    expect((await action(admin, nextId, confirm)).body.message).toContain('流水号已用于其他兑换单');
    expect((await order(nextId)).body.status).toBe('PROCESSING');
    expect(
      (await action(admin, nextId, { action: 'release', revision: 3, reason: '支付宝未发出转账' }))
        .status,
    ).toBe(200);
    expect((await action(admin, nextId, confirm)).status).toBe(409);
    expect(
      (
        await action(admin, nextId, {
          action: 'close',
          revision: 4,
          reason: '确认未打款，终止申请',
        })
      ).status,
    ).toBe(200);
    expect(await balance()).toBe('100.00');
    const audits = await f.database.auditLog.findMany({
      where: { targetId: id, action: { startsWith: 'promotion.mall.' } },
    });
    expect(audits.filter((entry) => entry.action === 'promotion.mall.confirm')).toHaveLength(1);
    expect(audits.filter((entry) => entry.action === 'promotion.mall.account.view')).toHaveLength(
      1,
    );
    expect(JSON.stringify(audits)).not.toContain(alipayAccount);
  });

  it('我的兑换列表支持按状态服务端筛选，非法状态返回 400', async () => {
    const pendingOrder = await submit();
    expect(pendingOrder.status).toBe(201);

    const pendingRes = await user.get(mall + '/redemptions?status=PENDING').expect(200);
    expect(pendingRes.body.total).toBe(1);
    expect(pendingRes.body.items[0].id).toBe(pendingOrder.body.id);

    const activeRes = await user
      .get(mall + '/redemptions?status=PENDING,APPROVED,PROCESSING')
      .expect(200);
    expect(activeRes.body.total).toBe(1);
    expect(activeRes.body.items[0].status).toBe('PENDING');

    const paidRes = await user.get(mall + '/redemptions?status=PAID').expect(200);
    expect(paidRes.body.total).toBe(1);
    expect(paidRes.body.items[0].status).toBe('PAID');

    const returnedRes = await user.get(mall + '/redemptions?status=REJECTED,CLOSED').expect(200);
    expect(returnedRes.body.total).toBe(2);
    expect(
      returnedRes.body.items.every(
        (item: { status: string }) => item.status === 'REJECTED' || item.status === 'CLOSED',
      ),
    ).toBe(true);

    await user.get(mall + '/redemptions?status=UNKNOWN').expect(400);
  });
});
