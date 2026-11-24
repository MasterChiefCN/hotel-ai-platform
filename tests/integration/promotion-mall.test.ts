import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { fixturePassword, testApplication } from '../support/application';
import { postPromotionEntry } from '../../packages/promotion/src/ledger';
import { PromotionProductImages } from '../../packages/promotion/src/product-images';
import { prepareUpload } from '../../packages/materials/src/images';
import { CosObjectStore, MemoryObjectStore } from '../../packages/storage/src';
import type {
  AdminPromotionProduct,
  PromotionProduct,
  SubscriptionRedemptionQuote,
} from '../../packages/contracts/src/promotion';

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
  let product: Extract<PromotionProduct, { kind: 'CASH' }>;

  const agent = () => request.agent(f.app.getHttpServer());
  const csrf = async (client: Agent) =>
    (await client.get('/api/v1/auth/csrf').expect(200)).body.csrfToken as string;
  async function write(client: Agent, path: string, body: object = {}) {
    const token = await csrf(client);
    return client.post(path).set('Origin', origin).set('x-csrf-token', token).send(body);
  }

  async function save(client: Agent, data: object, file?: Buffer) {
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
    expect(result.status, result.text).toBe(201);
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

  async function createPlan(code: string, extra: object = {}) {
    const result = await write(admin, '/api/v1/admin/billing/plans', {
      code,
      name: code,
      enabled: true,
      priceMinor: '9900',
      periodCredits: '120.00',
      materialQuotaBytes: '2147483648',
      ...extra,
    });
    expect(result.status).toBe(201);
    return f.database.plan.findUniqueOrThrow({ where: { code } });
  }

  async function preview(client: Agent, chosen: AdminPromotionProduct) {
    const result = await client.get(mall + '/products/' + chosen.id + '/subscription').expect(200);
    const quote: SubscriptionRedemptionQuote = result.body;
    if (quote.blockedReason !== null) throw new Error(quote.blockedReason);
    return quote;
  }

  function subscriptionRequest(
    chosen: AdminPromotionProduct,
    quote: Awaited<ReturnType<typeof preview>>,
    key = requestId(),
  ) {
    return {
      productId: chosen.id,
      productRevision: chosen.revision,
      requestId: key,
      planRevision: quote.planRevision,
      currentPeriodId: quote.currentPeriodId,
      scheduledStart: quote.timing === 'NEXT' ? quote.startsAt : null,
    };
  }

  beforeAll(async () => {
    f = await testApplication({ storageProbe: { check: async () => {} } });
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
    const offline = vi.spyOn(f.storage.local, 'put').mockRejectedValue(new Error('disk'));
    try {
      expect((await save(admin, draft, image)).body).toEqual(created.body);
      expect(offline).not.toHaveBeenCalled();
    } finally {
      offline.mockRestore();
    }
    const stored = await f.database.promotionProduct.findUniqueOrThrow({
      where: { id: draft.id },
      include: { imageFile: true },
    });
    expect(stored).toMatchObject({
      image: null,
      imageFile: { storageDriver: 'local', state: 'READY' },
    });
    expect(stored.imageFile?.objectKey).toMatch(/^hotel-ai\/promotion-products\/.+\.webp$/);
    expect(await f.storage.local.get(stored.imageFile!.objectKey, 262144)).toEqual(
      (await prepareUpload(image)).thumbnail,
    );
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
    expect((await user.get(mall + '/products').expect(200)).body.items).toEqual([
      expect.objectContaining({ id: product.id, kind: 'CASH', cashAmount: '10.25' }),
    ]);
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

  it('旧商品图在迁移失败时继续展示，读回一致后清除数据库字节并保留商品修订', async () => {
    const legacy = (await prepareUpload(image)).thumbnail;
    const id = randomUUID();
    await f.database.promotionProduct.create({
      data: {
        id,
        name: '旧现金奖励',
        active: true,
        revision: 7,
        image: legacy,
        pointCost: 100n,
        cashMinor: 100,
      },
    });
    const images = new PromotionProductImages(f.database, f.storage);
    const read = () => user.get(mall + '/products/' + id + '/image').expect(200);
    const row = () =>
      f.database.promotionProduct.findUniqueOrThrow({
        where: { id },
        include: { imageFile: true },
      });
    const originalUpdatedAt = (await row()).updatedAt;
    expect((await read()).body).toEqual(legacy);

    const mismatch = vi.spyOn(f.storage.local, 'get').mockResolvedValueOnce(Buffer.from('wrong'));
    try {
      expect(await images.maintain()).toEqual({ failed: 1 });
    } finally {
      mismatch.mockRestore();
    }
    expect((await row()).image).toEqual(new Uint8Array(legacy));
    expect((await read()).body).toEqual(legacy);

    expect(await images.maintain()).toEqual({ failed: 0 });
    expect(await images.maintain()).toEqual({ failed: 0 });
    expect(await row()).toMatchObject({
      revision: 7,
      updatedAt: originalUpdatedAt,
      image: null,
      imageFile: { state: 'READY', storageDriver: 'local' },
    });
    expect((await read()).body).toEqual(legacy);
  });

  it('上传失败或并发替换冲突保留有效图片，后台可重试清理旧文件', async () => {
    const created = await save(
      admin,
      {
        id: randomUUID(),
        name: '替换测试',
        active: true,
        revision: 0,
        pointCost: '1.00',
        cashAmount: '1.00',
      },
      image,
    );
    expect(created.status).toBe(200);
    const original = created.body as PromotionProduct;
    const row = () =>
      f.database.promotionProduct.findUniqueOrThrow({
        where: { id: original.id },
        include: { imageFile: true },
      });
    const previous = (await row()).imageFile!;
    const failure = vi.spyOn(f.storage.local, 'put').mockRejectedValueOnce(new Error('disk'));
    try {
      expect((await save(admin, original, image)).status).toBe(503);
    } finally {
      failure.mockRestore();
    }
    expect(await row()).toMatchObject({ revision: 1, imageFileId: previous.id });

    const replacement = await sharp({
      create: { width: 240, height: 160, channels: 3, background: '#827025' },
    })
      .png()
      .toBuffer();
    // 两个保存都使用上一份修订，只允许一份成为商品的当前图片。
    const attempts = await Promise.all([
      save(admin, original, replacement),
      save(secondAdmin, original, replacement),
    ]);
    expect(attempts.map((result) => result.status).sort()).toEqual([200, 409]);
    const current = await row();
    expect(current).toMatchObject({ revision: 2, image: null, imageFile: { state: 'READY' } });
    expect(current.imageFileId).not.toBe(previous.id);
    expect((await user.get(mall + '/products/' + original.id + '/image').expect(200)).body).toEqual(
      (await prepareUpload(replacement)).thumbnail,
    );
    expect(
      await f.database.promotionProductImage.findUnique({ where: { id: previous.id } }),
    ).toMatchObject({ state: 'DELETING' });

    const images = new PromotionProductImages(f.database, f.storage);
    const deletion = vi.spyOn(f.storage.local, 'delete').mockRejectedValueOnce(new Error('disk'));
    try {
      expect(await images.maintain()).toEqual({ failed: 1 });
    } finally {
      deletion.mockRestore();
    }
    expect(await images.maintain()).toEqual({ failed: 0 });
    expect(await f.database.promotionProductImage.count({ where: { state: 'DELETING' } })).toBe(0);
    await expect(f.storage.local.get(previous.objectKey, 262144)).rejects.toThrow();
    await expect(f.storage.local.get(current.imageFile!.objectKey, 262144)).resolves.toEqual(
      (await prepareUpload(replacement)).thumbnail,
    );
  });

  it('启用 COS 后新图写入 COS，停用后旧商品图仍按原位置读取并受上架状态控制', async () => {
    const cos = new MemoryObjectStore();
    const put = vi
      .spyOn(CosObjectStore.prototype, 'put')
      .mockImplementation((...args) => cos.put(...args));
    const get = vi
      .spyOn(CosObjectStore.prototype, 'get')
      .mockImplementation((...args) => cos.get(...args));
    const config = async () => (await admin.get('/api/v1/admin/storage').expect(200)).body;
    const change = async (data: object, path = '/api/v1/admin/storage') => {
      const result = await write(admin, path, { revision: (await config()).revision, ...data });
      expect(result.status).toBe(201);
    };
    try {
      await change({
        enabled: false,
        configuration: {
          bucket: 'hotel-assets-1250000000',
          region: 'ap-guangzhou',
          prefix: 'mall-test',
          endpoint: 'https://cos.example.com',
          cdnDomain: 'https://cdn.example.com',
          signedUrlTtlSeconds: 300,
        },
        credentials: { secretId: 'fake-id', secretKey: 'fake-secret' },
      });
      await change({}, '/api/v1/admin/storage/test');
      await change({ enabled: true });
      const draft = {
        id: randomUUID(),
        name: '对象存储奖励',
        active: true,
        revision: 0,
        pointCost: '1.00',
        cashAmount: '1.00',
      };
      const created = await save(admin, draft, image);
      expect(created.status).toBe(200);
      const stored = await f.database.promotionProduct.findUniqueOrThrow({
        where: { id: draft.id },
        include: { imageFile: true },
      });
      expect(stored).toMatchObject({
        image: null,
        imageFile: { storageDriver: 'cos', bucket: 'hotel-assets-1250000000', state: 'READY' },
      });
      const key = stored.imageFile!.objectKey;
      expect(key).toMatch(/^mall-test\/promotion-products\/.+\.webp$/);
      expect(put).toHaveBeenCalledWith(key, expect.any(Buffer), 'image/webp');

      await change({ enabled: false });
      const path = '/products/' + draft.id + '/image';
      const response = await user.get(mall + path).expect('Cache-Control', 'private, no-store');
      expect(response.status).toBe(200);
      expect(response.headers.location).toBeUndefined();
      expect(get).toHaveBeenCalledWith(key, 262144);
      expect(response.body).toEqual((await prepareUpload(image)).thumbnail);

      expect((await save(admin, { ...created.body, active: false })).status).toBe(200);
      await user.get(mall + path).expect(404);
      await admin.get(adminMall + path).expect(200);
    } finally {
      put.mockRestore();
      get.mockRestore();
    }
  });

  it('推广经理仍是普通用户，多组商品命中任一组可兑换，移出后列表、图片和兑换都受限', async () => {
    const groups = '/api/v1/admin/user-groups';
    const manager = agent();
    const managerId = await register(manager, 'mall_manager');
    const partner = agent();
    await register(partner, 'mall_partner');
    const managerGroup = (await admin.get(groups).expect(200)).body.find(
      (group: { builtIn: boolean }) => group.builtIn,
    );
    expect(managerGroup.name).toBe('推广经理');
    const partnerGroup = await write(admin, groups, { name: '商城合作伙伴' });
    expect(partnerGroup.status).toBe(201);

    async function membership(client: Agent, groupId: string, username: string, member: boolean) {
      return client
        .patch(groups + '/' + groupId + '/members')
        .set('Origin', origin)
        .set('x-csrf-token', await csrf(client))
        .send({ username, member });
    }
    expect((await membership(manager, managerGroup.id, 'mall_manager', true)).status).toBe(403);
    expect((await membership(admin, managerGroup.id, 'mall_manager', true)).status).toBe(200);
    expect((await membership(admin, partnerGroup.body.id, 'mall_partner', true)).status).toBe(200);
    await manager.get(groups).expect(403);
    expect((await manager.get('/api/v1/auth/me').expect(200)).body.platformRole).toBe('USER');

    const plan = await createPlan('mall_member_subscription');
    const created = await save(
      admin,
      {
        id: randomUUID(),
        revision: 0,
        name: '专享正式订阅',
        pointCost: '12.00',
        active: true,
        kind: 'SUBSCRIPTION',
        planId: plan.id,
        groupIds: [managerGroup.id, partnerGroup.body.id],
      },
      image,
    );
    expect(created.status).toBe(200);
    const chosen: AdminPromotionProduct = created.body;
    const item = mall + '/products/' + chosen.id;
    for (const member of [manager, partner]) {
      const response = await member
        .get(mall + '/products')
        .expect('Cache-Control', 'private, no-store')
        .expect(200);
      const visible = response.body.items.find((row: { id: string }) => row.id === chosen.id);
      expect(visible).toMatchObject({ kind: 'SUBSCRIPTION', planId: plan.id });
      expect(visible).not.toHaveProperty('groupIds');
      await member.get(item + '/image').expect(200);
    }
    expect((await outsider.get(mall + '/products').expect(200)).body.items).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: chosen.id })]),
    );
    await outsider.get(item + '/image').expect(404);
    await outsider.get(item + '/subscription').expect(404);
    const quote = await preview(manager, chosen);
    const oldRequest = subscriptionRequest(chosen, quote);
    expect((await write(outsider, mall + '/redemptions', oldRequest)).status).toBe(409);
    await f.database.promotionAccount.create({ data: { userId: managerId, balance: 5000n } });
    expect(quote).toMatchObject({ timing: 'NOW', materialQuotaBytes: '2147483648' });

    await f.database.plan.update({
      where: { id: plan.id },
      data: { revision: { increment: 1 }, periodCredits: 15000n },
    });
    expect((await write(manager, mall + '/redemptions', oldRequest)).status).toBe(409);
    const request = subscriptionRequest(chosen, await preview(manager, chosen));
    const results = await Promise.all([
      write(manager, mall + '/redemptions', request),
      write(manager, mall + '/redemptions', request),
    ]);
    expect(results.map((result) => result.status)).toEqual([201, 201]);
    expect(results[0]!.body).toEqual(results[1]!.body);
    const receipt = results[0]!.body;
    expect(receipt).toMatchObject({
      status: 'FULFILLED',
      cashAmount: null,
      maskedAccount: null,
      subscription: { planName: plan.name },
    });
    expect(
      Date.parse(receipt.subscription.endsAt) - Date.parse(receipt.subscription.startsAt),
    ).toBe(720 * 60 * 60 * 1000);
    expect((await manager.get('/api/v1/billing/summary').expect(200)).body).toMatchObject({
      available: '150.00',
      subscription: { source: 'PROMOTION', nextPeriod: null, orderAmountMinor: null },
    });
    expect(await f.database.order.count({ where: { userId: managerId } })).toBe(0);
    expect(await f.database.promotionLedger.count({ where: { redemptionId: receipt.id } })).toBe(1);

    const renewal = await preview(manager, chosen);
    expect(renewal).toMatchObject({ timing: 'NEXT', startsAt: receipt.subscription.endsAt });
    const next = await write(manager, mall + '/redemptions', subscriptionRequest(chosen, renewal));
    expect(next.status).toBe(201);
    expect((await manager.get('/api/v1/billing/summary').expect(200)).body).toMatchObject({
      available: '150.00',
      subscription: { nextPeriod: { source: 'PROMOTION', startsAt: renewal.startsAt } },
    });
    const blocked = await manager.get(item + '/subscription').expect(200);
    expect(blocked.body.blockedReason).toContain('下一期已安排');

    expect((await membership(admin, managerGroup.id, 'mall_manager', false)).status).toBe(200);
    await manager.get(item + '/image').expect(404);
    await manager.get(item + '/subscription').expect(404);
    expect(
      (await write(manager, mall + '/redemptions', subscriptionRequest(chosen, renewal))).status,
    ).toBe(409);
    expect(
      (await manager.get(mall + '/redemptions').expect(200)).body.items.map(
        (row: { id: string }) => row.id,
      ),
    ).toEqual([next.body.id, receipt.id]);
    expect((await write(manager, mall + '/redemptions', request)).body.id).toBe(receipt.id);

    const canceled = await action(admin, next.body.id, {
      action: 'close',
      reason: '测试退回',
      revision: 1,
    });
    expect(canceled.status).toBe(200);
    expect(canceled.body.status).toBe('CLOSED');
    expect(
      (await action(admin, next.body.id, { action: 'close', reason: '测试退回', revision: 1 }))
        .status,
    ).toBe(409);
    expect((await manager.get('/api/v1/promotion').expect(200)).body.balance).toBe('38.00');
    expect(
      (await manager.get('/api/v1/billing/summary').expect(200)).body.subscription.nextPeriod,
    ).toBeNull();
    expect(
      (await action(admin, receipt.id, { action: 'close', reason: '已生效', revision: 1 })).status,
    ).toBe(409);
  });

  it('体验转正式保留原批次，续订兑换与付费申请争用同一个下期名额', async () => {
    const settings = await f.database.registrationTrialSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    await createPlan('mall_trial', {
      kind: 'GIFT_ONLY',
      enabled: false,
      priceMinor: '0',
      periodCredits: '30.00',
      registrationTrial: { automatic: true, dailyLimit: null, expectedRevision: settings.revision },
    });
    const client = agent();
    const id = await register(client, 'mall_trial_member');
    const old = (await client.get('/api/v1/billing/summary').expect(200)).body;
    expect(old.subscription.source).toBe('REGISTRATION_TRIAL');
    await f.database.promotionAccount.create({ data: { userId: id, balance: 5000n } });
    const plan = await createPlan('mall_trial_upgrade');
    const created = await save(
      admin,
      {
        id: randomUUID(),
        revision: 0,
        name: '体验转正式',
        pointCost: '12.00',
        active: true,
        kind: 'SUBSCRIPTION',
        planId: plan.id,
      },
      image,
    );
    expect(created.status).toBe(200);
    const chosen: AdminPromotionProduct = created.body;
    const quote = await preview(client, chosen);
    expect(quote.timing).toBe('NOW');
    expect(
      (await write(client, mall + '/redemptions', subscriptionRequest(chosen, quote))).status,
    ).toBe(201);
    expect((await client.get('/api/v1/billing/summary').expect(200)).body).toMatchObject({
      available: '150.00',
      subscription: { source: 'PROMOTION' },
      registrationTrial: { status: 'ENDED', expiresAt: old.registrationTrial.expiresAt },
      grants: expect.arrayContaining([
        expect.objectContaining({
          registrationTrial: true,
          remaining: '30.00',
          expiresAt: old.registrationTrial.expiresAt,
        }),
      ]),
    });
    const renewal = await preview(client, chosen);
    const [redemption, purchase] = await Promise.all([
      write(client, mall + '/redemptions', subscriptionRequest(chosen, renewal)),
      write(client, '/api/v1/billing/orders', {
        planId: plan.id,
        planRevision: plan.revision,
        idempotencyKey: 'mall-racing-renewal',
        acceptBillingRules: true,
      }),
    ]);
    expect([redemption.status, purchase.status].sort()).toEqual([201, 409]);
    expect((await client.get('/api/v1/promotion').expect(200)).body.balance).toBe(
      redemption.status === 201 ? '26.00' : '38.00',
    );
  });
});
