import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findActiveSubscriptionPeriod, spendableGrants } from '../../packages/billing/src/credits';
import {
  createSubscriptionGift,
  revokeSubscriptionGift,
  subscriptionGiftOptions,
} from '../../packages/billing/src/subscription-gifts';
import { confirmOrder, createOrder, refundOrder } from '../../packages/billing/src/subscriptions';
import { BYTES_PER_GIB } from '../../packages/contracts/src/materials';
import { periodEnd } from '../../packages/contracts/src/subscription-policy';
import { fixturePassword, testApplication } from '../support/application';

describe('管理员赠送订阅', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: ReturnType<typeof request.agent>;
  let adminId: string;
  let starter: string;
  let advanced: string;

  const start = new Date('2028-06-30T02:00:00Z');
  const nextDay = new Date('2028-07-01T02:00:00Z');
  const tx = <T>(fn: (client: Prisma.TransactionClient) => Promise<T>) =>
    fixture.database.$transaction(fn, { timeout: 10000 });
  const agent = () => request.agent(fixture.app.getHttpServer());
  async function post(
    client: ReturnType<typeof request.agent>,
    path: string,
    body: object,
    status = 201,
  ) {
    const { csrfToken } = (await client.get('/api/v1/auth/csrf').expect(200)).body;
    return client
      .post(`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrfToken)
      .send(body)
      .expect(status);
  }
  async function account() {
    const client = agent();
    const username = `gift_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const response = await post(client, '/auth/register', { username, password: fixturePassword });
    return { client, username, userId: response.body.user.id as string };
  }
  function giftInput(planId: string, expectedCurrentPeriodId: string | null = null) {
    return {
      planId,
      planRevision: 1,
      expectedCurrentPeriodId,
      reason: '运营体验赠送',
      idempotencyKey: randomUUID(),
    };
  }
  async function purchase(userId: string, planId: string, now: Date) {
    const order = await tx((t) =>
      createOrder(t, userId, { planId: planId, planRevision: 1 }, randomUUID(), now),
    );
    return tx((t) => confirmOrder(t, order.id, adminId, '已核对实际到账', now));
  }

  beforeAll(async () => {
    fixture = await testApplication();
    admin = agent();
    adminId = (
      await post(admin, '/auth/setup', {
        username: 'gift_admin',
        password: fixturePassword,
      })
    ).body.user.id;
    for (const [code, periodCredits, priceMinor] of [
      ['starter', 10025n, 1500n],
      ['advanced', 100000n, 3000n],
    ] as const) {
      const plan = await fixture.database.plan.create({
        data: {
          code,
          name: code === 'starter' ? '入门套餐' : '进阶套餐',
          enabled: true,
          periodCredits,
          priceMinor,
          materialQuotaBytes: BigInt(5 * BYTES_PER_GIB),
          entitlements: {},
        },
      });
      if (code === 'starter') starter = plan.id;
      else advanced = plan.id;
    }
  });
  afterAll(async () => {
    await fixture?.close();
  });

  it('管理员可即时开通权益，用户只能看到本人的赠送且无付款或推广记录', async () => {
    const { client, username, userId } = await account();
    const stranger = await account();
    const path = `/admin/billing/users/${userId}/gifts`;
    await client.get(`/api/v1${path}/options`).expect(403);
    await client.get('/api/v1/admin/billing/gifts').expect(403);
    await agent().get('/api/v1/billing/gifts').expect(401);
    const options = (await admin.get(`/api/v1${path}/options`).expect(200)).body;
    expect(options).toMatchObject({
      blockedReason: null,
      currentPeriodId: null,
      plans: expect.arrayContaining([
        { planId: starter, planRevision: 1, planName: '入门套餐', periodCredits: '100.25' },
      ]),
    });
    const input = giftInput(starter);
    await admin
      .post(`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .send(input)
      .expect(403);
    await post(client, path, input, 403);
    const created = (await post(admin, path, input)).body;
    expect(created).toMatchObject({
      status: 'ACTIVE',
      username,
      createdBy: 'gift_admin',
      reason: input.reason,
      periodCredits: '100.25',
    });
    expect(created.endsAt).toBe(periodEnd(new Date(created.startsAt)).toISOString());
    expect((await post(admin, path, input)).body.id).toBe(created.id);
    await post(admin, path, { ...input, reason: '另一笔请求' }, 409);
    await post(admin, `/admin/billing/gifts/${created.id}/revoke`, { reason: '尝试撤销' }, 409);
    expect((await client.get('/api/v1/billing/summary').expect(200)).body).toMatchObject({
      available: '100.25',
      subscription: { source: 'GIFT', startsAt: created.startsAt, endsAt: created.endsAt },
    });
    expect((await client.get('/api/v1/materials/summary').expect(200)).body).toMatchObject({
      quotaBytes: String(5 * BYTES_PER_GIB),
      quotaSource: 'PLAN',
    });
    expect((await client.get('/api/v1/billing/ledger').expect(200)).body.items).toEqual([
      expect.objectContaining({ kind: 'GRANT', deltaRemaining: '100.25', subscriptionGift: true }),
    ]);
    const personal = (await client.get('/api/v1/billing/gifts').expect(200)).body;
    expect(personal.total).toBe(1);
    expect(personal.items[0]).toMatchObject({ id: created.id });
    for (const key of ['reason', 'createdBy', 'revokedBy', 'revokeReason'])
      expect(personal.items[0]).not.toHaveProperty(key);
    expect((await stranger.client.get('/api/v1/billing/gifts').expect(200)).body.items).toEqual([]);
    expect((await client.get('/api/v1/billing/orders').expect(200)).body.items).toEqual([]);
    expect(await fixture.database.paymentEvent.count()).toBe(0);
    expect(await fixture.database.promotionOrder.count()).toBe(0);
    expect(await tx((t) => findActiveSubscriptionPeriod(t, userId, new Date()))).not.toBeNull();
    await fixture.database.dailyCheckInSettings.update({
      where: { id: 'default' },
      data: { enabled: true },
    });
    expect((await client.get('/api/v1/billing/check-in').expect(200)).body.state).toBe('AVAILABLE');
    const localDate = new Date(Date.parse(created.createdAt) + 8 * 3600000)
      .toISOString()
      .slice(0, 10);
    const query = new URLSearchParams({
      username,
      status: 'ACTIVE',
      from: localDate,
      to: localDate,
    });
    expect((await admin.get(`/api/v1/admin/billing/gifts?${query}`).expect(200)).body.total).toBe(
      1,
    );
  });

  it('同一下一期并发只发放一次，付费升级后保留并顺延获赠下期', async () => {
    const { userId } = await account();
    const current = await purchase(userId, starter, start);
    const input = giftInput(starter, current.periodId);
    const results = await Promise.all([
      tx((t) => createSubscriptionGift(t, userId, adminId, input, () => nextDay)),
      tx((t) => createSubscriptionGift(t, userId, adminId, input, () => nextDay)),
    ]);
    expect(results[0].id).toBe(results[1].id);
    await expect(
      tx((t) =>
        createSubscriptionGift(
          t,
          userId,
          adminId,
          giftInput(starter, current.periodId),
          () => nextDay,
        ),
      ),
    ).rejects.toThrow('下一期已安排');
    await expect(
      tx((t) =>
        createOrder(t, userId, { planId: starter, planRevision: 1 }, randomUUID(), nextDay),
      ),
    ).rejects.toThrow('下期已获赠');
    const gifted = await fixture.database.subscriptionGift.findUniqueOrThrow({
      where: { id: results[0].id },
      include: { period: { include: { grants: true } } },
    });
    const grant = gifted.period.grants[0]!;
    expect(gifted.period.startsAt).toEqual(periodEnd(start));
    expect(
      (await tx((t) => spendableGrants(t, userId, 0, nextDay))).map((g) => g.id),
    ).not.toContain(grant.id);
    await purchase(userId, advanced, nextDay);
    const shifted = await fixture.database.creditGrant.findUniqueOrThrow({
      where: { id: grant.id },
    });
    expect(shifted).toMatchObject({
      validFrom: periodEnd(nextDay),
      expiresAt: periodEnd(periodEnd(nextDay)),
      amount: 10025n,
    });
    expect(
      await tx((t) => findActiveSubscriptionPeriod(t, userId, shifted.validFrom)),
    ).toMatchObject({
      id: gifted.periodId,
      planId: starter,
    });
    expect(
      (await tx((t) => spendableGrants(t, userId, shifted.creditEpoch, shifted.validFrom))).map(
        (g) => g.id,
      ),
    ).toEqual([grant.id]);
    await expect(
      tx((t) =>
        revokeSubscriptionGift(t, gifted.id, adminId, '已生效不可撤销', () => shifted.validFrom),
      ),
    ).rejects.toThrow('仅可撤销待生效');
  });

  it('待生效赠送可撤销，回收积分并释放付费退款与续订所需的下期名额', async () => {
    const { userId } = await account();
    const current = await purchase(userId, starter, start);
    const gift = await tx((t) =>
      createSubscriptionGift(
        t,
        userId,
        adminId,
        giftInput(starter, current.periodId),
        () => nextDay,
      ),
    );
    await expect(
      tx((t) => refundOrder(t, current.id, adminId, '已在线下退回款项', nextDay)),
    ).rejects.toThrow('待生效的赠送');
    const revoke = () =>
      tx((t) => revokeSubscriptionGift(t, gift.id, adminId, '运营录入有误', () => nextDay));
    expect(await revoke()).toMatchObject({ revokedAt: nextDay, revokedById: adminId });
    await revoke();
    expect(
      await fixture.database.creditLedger.count({
        where: { operationKey: `gift-revoke:${gift.id}` },
      }),
    ).toBe(1);
    expect(
      await fixture.database.creditGrant.findUnique({ where: { periodId: gift.periodId } }),
    ).toMatchObject({
      remaining: 0n,
      revokedAt: nextDay,
    });
    expect(
      await fixture.database.subscriptionPeriod.findUnique({ where: { id: gift.periodId } }),
    ).toMatchObject({ voidedAt: nextDay });
    await tx((t) => refundOrder(t, current.id, adminId, '已在线下退回款项', nextDay));
    expect(
      (await tx((t) => subscriptionGiftOptions(t, userId, () => nextDay))).blockedReason,
    ).toBeNull();
  });

  it('赠送提交重新校验待付款、旧预览、停用和当前套餐', async () => {
    const { userId } = await account();
    const input = giftInput(starter);
    const pending = await tx((t) =>
      createOrder(t, userId, { planId: starter, planRevision: 1 }, randomUUID(), start),
    );
    await expect(
      tx((t) => createSubscriptionGift(t, userId, adminId, input, () => start)),
    ).rejects.toThrow('待付款或待核对');
    const confirmed = await tx((t) => confirmOrder(t, pending.id, adminId, '已核实到账', start));
    await expect(
      tx((t) => createSubscriptionGift(t, userId, adminId, input, () => start)),
    ).rejects.toThrow('订阅排期已变化');
    await expect(
      tx((t) =>
        createSubscriptionGift(
          t,
          userId,
          adminId,
          giftInput(advanced, confirmed.periodId),
          () => start,
        ),
      ),
    ).rejects.toThrow('仅可赠送同套餐');
    await fixture.database.user.update({ where: { id: userId }, data: { status: 'DISABLED' } });
    await expect(
      tx((t) =>
        createSubscriptionGift(
          t,
          userId,
          adminId,
          giftInput(starter, confirmed.periodId),
          () => start,
        ),
      ),
    ).rejects.toThrow('账号已停用');
  });

  it('数据库拒绝跨账户赠送关系与历史篡改', async () => {
    const { userId } = await account();
    const other = await account();
    const gift = await tx((t) =>
      createSubscriptionGift(t, userId, adminId, giftInput(starter), () => start),
    );
    await expect(
      fixture.database.subscriptionGift.create({
        data: {
          userId: other.userId,
          periodId: gift.periodId,
          createdById: adminId,
          reason: '错误账户',
          idempotencyKey: randomUUID(),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      fixture.database.subscriptionGift.update({
        where: { id: gift.id },
        data: { reason: '尝试改写' },
      }),
    ).rejects.toThrow('immutable subscription gift');
    await expect(
      fixture.database.subscriptionGift.delete({
        where: { id: gift.id },
      }),
    ).rejects.toThrow('subscription gift history cannot be deleted');
  });

  it('已过期订单的微信交易仍待查或已收款待核对时暂停赠送', async () => {
    const { userId } = await account();
    const order = await tx((t) =>
      createOrder(t, userId, { planId: starter, planRevision: 1 }, randomUUID(), start),
    );
    const config = await fixture.database.wechatConfiguration.create({
      data: {
        merchantId: '1234567890',
        appId: 'wx0123456789abcdef',
        merchantSerial: 'fixture',
        verificationId: 'fixture',
        notifyUrl: 'https://example.test/notify',
        encryptedCredentials: 'fixture',
      },
    });
    const payment = await fixture.database.wechatPayment.create({
      data: {
        orderId: order.id,
        configurationId: config.id,
        outTradeNo: randomUUID().replaceAll('-', ''),
        description: '待核对交易',
        status: 'UNKNOWN',
      },
    });
    await fixture.database.order.update({
      where: { id: order.id },
      data: { paymentProvider: 'WECHAT', status: 'EXPIRED' },
    });
    const input = giftInput(starter);
    const create = () =>
      tx((t) => createSubscriptionGift(t, userId, adminId, input, () => nextDay));
    await expect(create()).rejects.toThrow('待付款或待核对');
    await fixture.database.wechatPayment.update({
      where: { id: payment.id },
      data: {
        status: 'SUCCESS',
        fulfillment: 'REVIEW',
        transactionId: 'fixture-transaction',
        successAt: start,
      },
    });
    await expect(create()).rejects.toThrow('待付款或待核对');
    expect(await fixture.database.subscriptionGift.count({ where: { userId } })).toBe(0);
  });
});
