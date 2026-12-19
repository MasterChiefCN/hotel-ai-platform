import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import {
  businessDateAt,
  claimDailyCheckIn,
  dailyCheckInStatus,
} from '../../packages/billing/src/daily-check-in';
import { expireCredits, lockAccount, spendableGrants } from '../../packages/billing/src/credits';
import { confirmOrder, createOrder, refundOrder } from '../../packages/billing/src/subscriptions';
import { DAILY_CHECK_IN_SOURCE } from '../../packages/contracts/src/billing';
import { periodEnd } from '../../packages/contracts/src/subscription-policy';
import { fixturePassword, testApplication } from '../support/application';

type Agent = ReturnType<typeof request.agent>;
describe('有效订阅每日签到', () => {
  let f: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  let adminId: string;
  let basic: string;
  let advanced: string;
  const tx = <T>(operation: (client: Prisma.TransactionClient) => Promise<T>) =>
    f.database.$transaction(operation, { timeout: 10000 });
  const at = (value: string) => new Date(value);
  const start = at('2028-06-30T15:00:00Z');
  const beforeMidnight = at('2028-06-30T15:59:59.999Z');
  const midnight = at('2028-06-30T16:00:00Z');
  const getAgent = () => request.agent(f.app.getHttpServer());
  const checkInPath = '/api/v1/billing/check-in';
  const settingsPath = '/api/v1/admin/billing/check-in/settings';
  const recordsPath = '/api/v1/admin/billing/check-in/records';
  async function write(
    agent: Agent,
    path: string,
    body: object,
    status: number,
    method: 'post' | 'patch' = 'post',
  ) {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken;
    return agent[method](path)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send(body)
      .expect(status);
  }
  async function register(username: string) {
    const agent = getAgent();
    const response = await write(
      agent,
      '/api/v1/auth/register',
      { username, password: fixturePassword },
      201,
    );
    return { agent, userId: response.body.user.id as string };
  }
  async function buy(userId: string, planId: string, now: Date) {
    return tx(async (t) => {
      const order = await createOrder(
        t,
        userId,
        { planId: planId, planRevision: 1 },
        randomUUID(),
        now,
      );
      return confirmOrder(t, order.id, adminId, '收款已核对', now);
    });
  }
  const claim = (userId: string, date: string, now: Date) =>
    tx((t) => claimDailyCheckIn(t, userId, date, () => now));
  const statusAt = (userId: string, now: Date) => tx((t) => dailyCheckInStatus(t, userId, now));

  beforeAll(async () => {
    f = await testApplication();
    admin = getAgent();
    adminId = (
      await write(
        admin,
        '/api/v1/auth/setup',
        { username: 'daily_admin', password: fixturePassword },
        201,
      )
    ).body.user.id;
    async function createPlan(
      code: string,
      name: string,
      periodCredits: bigint,
      priceMinor: bigint,
    ) {
      const plan = await f.database.plan.create({
        data: { code, name, enabled: true, periodCredits, priceMinor, entitlements: {} },
      });
      return plan.id;
    }
    [basic, advanced] = await Promise.all([
      createPlan('daily-basic', '签到基础套餐', 10000n, 9900n),
      createPlan('daily-advanced', '签到进阶套餐', 20000n, 19900n),
    ]);
  });
  afterAll(async () => {
    await f?.close();
  });

  it('默认关闭。只有管理员可修改配置和查记录，新奖励按最新版本发放', async () => {
    const { agent, userId } = await register('daily_subscriber');
    await buy(userId, basic, new Date());
    const path = checkInPath;
    const configuration = { enabled: true, rewardAmount: '10.25', expectedRevision: 1 };
    const businessDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    expect((await admin.get(settingsPath).expect(200)).body).toEqual({
      enabled: false,
      expiration: { mode: 'DURATION', hours: 24 },
      rewardPolicy: { mode: 'FIXED', streakAmounts: [] },
      rewardAmount: '10.00',
      revision: 1,
    });
    await getAgent().get(path).expect(401);
    await agent.get(recordsPath).expect(403);
    await agent.get(settingsPath).expect(403);
    await write(agent, settingsPath, configuration, 403, 'patch');
    await write(admin, settingsPath, { ...configuration, rewardAmount: '0' }, 400, 'patch');
    await write(admin, settingsPath, { ...configuration, rewardAmount: '10.250' }, 400, 'patch');
    for (const expiration of [
      { mode: 'DURATION' },
      { mode: 'DURATION', hours: 0 },
      { mode: 'DURATION', hours: 1.5 },
      { mode: 'DURATION', hours: 87601 },
      { mode: 'PERMANENT', hours: 24 },
    ]) {
      await write(admin, settingsPath, { ...configuration, expiration }, 400, 'patch');
    }
    expect((await agent.get(path)).body).toEqual({ state: 'UNAVAILABLE' });
    await write(agent, path, { businessDate }, 409);
    await write(admin, settingsPath, configuration, 200, 'patch');
    await write(admin, settingsPath, configuration, 409, 'patch');

    const day = (await agent.get(path).expect(200)).body.businessDate;
    await agent
      .post(path)
      .set('Origin', 'http://localhost:3000')
      .send({ businessDate: day })
      .expect(403);
    const result = (await write(agent, path, { businessDate: day }, 200)).body;
    expect(result.amount).toBe('10.25');
    expect(Date.parse(result.expiresAt) - Date.parse(result.claimedAt)).toBe(86400000);
    expect((await write(agent, path, { businessDate: day }, 200)).body).toEqual(result);
    expect((await agent.get(path)).body).toMatchObject({ state: 'CLAIMED', receipt: result });
    expect((await agent.get('/api/v1/billing/summary')).body).toMatchObject({
      available: '110.25',
      periodUsed: '0.00',
      grants: expect.arrayContaining([
        expect.objectContaining({ dailyCheckIn: true, remaining: '10.25' }),
      ]),
    });
    const ledger = (await agent.get('/api/v1/billing/ledger?kind=GRANT')).body;
    expect(
      ledger.items.filter((row: { checkInExpiresAt?: string }) => row.checkInExpiresAt),
    ).toEqual([
      expect.objectContaining({
        deltaRemaining: '10.25',
        reason: '每日签到奖励',
        checkInExpiresAt: result.expiresAt,
      }),
    ]);
    const history = (
      await admin.get(recordsPath).query({ username: 'daily_subscriber', businessDate: day })
    ).body;
    expect(history).toMatchObject({
      items: [{ ...result, userId, username: 'daily_subscriber', planName: '签到基础套餐' }],
      total: 1,
    });
    expect((await admin.get(recordsPath).query({ username: 'unrelated' })).body.total).toBe(0);
    await write(
      admin,
      settingsPath,
      {
        ...configuration,
        expectedRevision: 2,
        rewardAmount: '10.00',
        expiration: { mode: 'SUBSCRIPTION_END' },
      },
      200,
      'patch',
    );
    expect((await agent.get(path)).body.receipt).toEqual(result);
    expect(
      await f.database.auditLog.count({ where: { action: 'billing.daily-check-in-settings' } }),
    ).toBe(2);
  });

  it('无订阅或只有待支付订单不能领，零余额仍可领，到期边界不可领且签到积分作废', async () => {
    const { userId } = await register('daily_zero');
    expect(await statusAt(userId, start)).toEqual({ state: 'UNAVAILABLE' });
    const purchase = await tx((t) =>
      createOrder(t, userId, { planId: basic, planRevision: 1 }, randomUUID(), start),
    );
    await expect(claim(userId, '2028-06-30', start)).rejects.toMatchObject({ status: 402 });
    await tx((t) => confirmOrder(t, purchase.id, adminId, '收款已核对', start));
    await f.database.creditGrant.updateMany({ where: { userId }, data: { remaining: 0 } });
    const receipt = await claim(userId, '2028-06-30', beforeMidnight);
    expect(receipt.expiresAt).toBe(periodEnd(start).toISOString());
    expect(
      (await tx((t) => spendableGrants(t, userId, 0, beforeMidnight))).map((g) => g.id),
    ).toEqual([receipt.grantId]);
    const end = periodEnd(start);
    expect(await statusAt(userId, end)).toEqual({ state: 'UNAVAILABLE' });
    await expect(claim(userId, '2028-07-30', end)).rejects.toMatchObject({ status: 402 });
    await tx(async (t) => {
      await lockAccount(t, userId);
      await expireCredits(t, userId, end);
    });
    expect(
      await f.database.creditLedger.findFirst({
        where: { grantId: receipt.grantId, kind: 'EXPIRE' },
      }),
    ).toMatchObject({ deltaRemaining: -1000n, reason: '签到积分到期作废' });
  });

  it('并发请求只发一次，跨北京时间零点后可领新一天，迟到的重试仍指向原日期', async () => {
    const { userId } = await register('daily_midnight');
    await buy(userId, basic, start);
    const results = await Promise.all(
      Array.from({ length: 3 }, () => claim(userId, '2028-06-30', beforeMidnight)),
    );
    expect(results).toEqual(Array(3).fill(results[0]));
    expect(await statusAt(userId, midnight)).toMatchObject({
      state: 'AVAILABLE',
      businessDate: '2028-07-01',
    });
    expect(await claim(userId, '2028-06-30', midnight)).toEqual(results[0]);
    const nextDay = await claim(userId, '2028-07-01', midnight);
    expect(nextDay.grantId).not.toBe(results[0]!.grantId);
    await expect(claim(userId, '2028-07-02', midnight)).rejects.toMatchObject({ status: 409 });
    expect(
      await f.database.creditGrant.count({ where: { userId, source: DAILY_CHECK_IN_SOURCE } }),
    ).toBe(2);
    expect(await f.database.creditLedger.count({ where: { userId, reason: '每日签到奖励' } })).toBe(
      2,
    );
  });

  it('当日升级无法再领。升级前奖励保留原到期，升级后奖励使用新周期', async () => {
    const { userId } = await register('daily_upgrade');
    const first = await buy(userId, basic, start);
    const oldReward = await claim(userId, '2028-06-30', start);
    const upgrade = await buy(userId, advanced, beforeMidnight);
    expect(await claim(userId, '2028-06-30', beforeMidnight)).toEqual(oldReward);
    const newReward = await claim(userId, '2028-07-01', midnight);
    expect(oldReward.expiresAt).toBe(periodEnd(start).toISOString());
    expect(newReward.expiresAt).toBe(periodEnd(beforeMidnight).toISOString());
    expect(
      await f.database.dailyCheckIn.findMany({
        where: { userId },
        orderBy: { businessDate: 'asc' },
      }),
    ).toMatchObject([{ periodId: first.periodId }, { periodId: upgrade.periodId }]);
    const grants = await tx((t) => spendableGrants(t, userId, 1, midnight));
    expect(grants.findIndex((g) => g.id === oldReward.grantId)).toBeLessThan(
      grants.findIndex((g) => g.id === newReward.grantId),
    );
  });

  it('退款只撤回对应周期的未用签到奖励，撤回后当日仍计为已领取', async () => {
    const { userId } = await register('daily_refund');
    await buy(userId, basic, start);
    const old = await claim(userId, '2028-06-30', start);
    const upgrade = await buy(userId, advanced, beforeMidnight);
    const reward = await claim(userId, '2028-07-01', midnight);
    const refund = await tx((t) => refundOrder(t, upgrade.id, adminId, '线下已退款', midnight));
    expect(refund.status).toBe('REFUNDED');
    expect((await claim(userId, '2028-07-01', midnight)).revokedAt).toBe(midnight.toISOString());
    expect(await statusAt(userId, midnight)).toEqual({ state: 'UNAVAILABLE' });
    expect(await f.database.creditGrant.findUnique({ where: { id: old.grantId } })).toMatchObject({
      remaining: 1000n,
      revokedAt: null,
    });
    expect(
      await f.database.creditLedger.findFirst({
        where: { grantId: reward.grantId, kind: 'ADJUST' },
      }),
    ).toMatchObject({ deltaRemaining: -1000n, reason: '订阅退款撤回签到积分' });
    await buy(userId, basic, midnight);
    expect(await statusAt(userId, midnight)).toMatchObject({
      state: 'CLAIMED',
      receipt: { grantId: reward.grantId, revokedAt: midnight.toISOString() },
    });
    expect(await f.database.dailyCheckIn.count({ where: { userId } })).toBe(2);
  });

  it('当期签到积分已有消费或冻结时阻止全额退款', async () => {
    const { userId } = await register('daily_spent');
    const paid = await buy(userId, basic, start);
    const reward = await claim(userId, '2028-06-30', start);
    for (const state of [
      { remaining: 999n, held: 0n },
      { remaining: 1000n, held: 1n },
    ]) {
      await f.database.creditGrant.update({ where: { id: reward.grantId }, data: state });
      await expect(
        tx((t) => refundOrder(t, paid.id, adminId, '管理员尝试退款', beforeMidnight)),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining('签到积分已有消费或冻结'),
      });
    }
    expect(await f.database.order.findUnique({ where: { id: paid.id } })).toMatchObject({
      status: 'PAID',
    });
    expect(
      await f.database.creditLedger.count({ where: { grantId: reward.grantId, kind: 'ADJUST' } }),
    ).toBe(0);
  });

  it('约束拒绝异账号批次、错位日期和改写签到历史', async () => {
    await expect(
      f.database.dailyCheckInSettings.update({
        where: { id: 'default' },
        data: { expirationMode: 'PERMANENT', expirationHours: 24 },
      }),
    ).rejects.toThrow('daily_check_in_expiration_valid');
    const { userId } = await register('daily_constraints');
    const { userId: other } = await register('daily_other');
    const purchase = await buy(userId, basic, start);
    const mine = await claim(userId, '2028-06-30', start);
    await buy(other, basic, start);
    const theirs = await claim(other, '2028-07-01', midnight);
    await expect(
      f.database.dailyCheckIn.create({
        data: {
          userId,
          periodId: purchase.periodId!,
          businessDate: at('2028-07-01T00:00:00Z'),
          grantId: theirs.grantId,
          claimedAt: midnight,
        },
      }),
    ).rejects.toThrow('daily check-in grant schedule mismatch');
    await expect(
      f.database.dailyCheckIn.updateMany({
        where: { grantId: mine.grantId },
        data: { claimedAt: beforeMidnight },
      }),
    ).rejects.toThrow();
    await expect(
      tx(async (t) => {
        const grant = await t.creditGrant.create({
          data: {
            userId,
            source: DAILY_CHECK_IN_SOURCE,
            sourceKey: randomUUID(),
            amount: 1000n,
            remaining: 1000n,
            validFrom: midnight,
            expiresAt: periodEnd(start),
          },
        });
        await t.dailyCheckIn.create({
          data: {
            userId,
            periodId: purchase.periodId!,
            businessDate: at('2028-07-02T00:00:00Z'),
            grantId: grant.id,
            claimedAt: midnight,
          },
        });
      }),
    ).rejects.toThrow('daily_check_in_local_date');
  });

  it('限时签到积分越过套餐结束仍保留，套餐到期拒绝提交 AI，续订后可用', async () => {
    const { agent, userId } = await register('daily_renewal');
    const now = new Date();
    const beganAt = new Date(now.getTime() - 30 * 86400000 - 60000);
    const claimedAt = new Date(now.getTime() - 120000);
    await buy(userId, basic, beganAt);
    const { revision } = (await admin.get(settingsPath).expect(200)).body;
    await write(
      admin,
      settingsPath,
      {
        enabled: true,
        rewardAmount: '10.00',
        expectedRevision: revision,
        expiration: { mode: 'DURATION', hours: 48 },
      },
      200,
      'patch',
    );
    const receipt = await claim(userId, businessDateAt(claimedAt), claimedAt);
    expect(Date.parse(receipt.expiresAt!) - claimedAt.getTime()).toBe(48 * 3600000);
    expect((await agent.get('/api/v1/billing/summary').expect(200)).body).toMatchObject({
      subscription: null,
      available: '10.00',
      grants: [expect.objectContaining({ id: receipt.grantId, dailyCheckIn: true })],
    });
    const generation = await write(
      agent,
      '/api/v1/generations',
      {
        prompt: '写酒店文案',
        idempotencyKey: randomUUID(),
      },
      402,
    );
    expect(generation.body).toMatchObject({
      code: 'SUBSCRIPTION_REQUIRED',
      message: expect.stringContaining('签到积分仍为你保留'),
    });
    expect((await agent.get(checkInPath).expect(200)).body.state).toBe('UNAVAILABLE');
    await buy(userId, basic, new Date());
    expect((await agent.get('/api/v1/billing/summary').expect(200)).body).toMatchObject({
      subscription: { planId: basic },
      available: '110.00',
    });
    const available = await tx((t) => spendableGrants(t, userId, 5, new Date()));
    expect(available[0]?.id).toBe(receipt.grantId);
    const expiration = new Date(receipt.expiresAt!);
    expect(
      (await tx((t) => spendableGrants(t, userId, 5, expiration))).some(
        (g) => g.id === receipt.grantId,
      ),
    ).toBe(false);
  });

  it('永久模式无到期时间，配置变更不追溯，先消耗有限期的批次', async () => {
    const { userId } = await register('daily_permanent');
    await buy(userId, basic, start);
    await f.database.dailyCheckInSettings.update({
      where: { id: 'default' },
      data: { expirationMode: 'PERMANENT', expirationHours: null },
    });
    const receipt = await claim(userId, '2028-06-30', start);
    expect(receipt.expiresAt).toBeNull();
    await f.database.dailyCheckInSettings.update({
      where: { id: 'default' },
      data: { expirationMode: 'DURATION', expirationHours: 24 },
    });
    const next = await claim(userId, '2028-07-01', midnight);
    const grants = await tx((t) => spendableGrants(t, userId, 0, midnight));
    expect(grants[0]?.id).toBe(next.grantId);
    expect(grants.at(-1)?.id).toBe(receipt.grantId);
    const later = new Date(start.getTime() + 90 * 86400000);
    await tx(async (t) => {
      await lockAccount(t, userId);
      await expireCredits(t, userId, later);
    });
    expect((await tx((t) => spendableGrants(t, userId, 0, later))).map((g) => g.id)).toEqual([
      receipt.grantId,
    ]);
  });

  it('当天有效模式以北京时间零点为排他的到期边界', async () => {
    const { userId } = await register('daily_today');
    await buy(userId, basic, start);
    const { revision } = (await admin.get(settingsPath).expect(200)).body;
    await write(
      admin,
      settingsPath,
      {
        enabled: true,
        rewardAmount: '10.00',
        expectedRevision: revision,
        expiration: { mode: 'BUSINESS_DAY_END' },
      },
      200,
      'patch',
    );
    expect(await statusAt(userId, beforeMidnight)).toMatchObject({
      state: 'AVAILABLE',
      expiresAt: midnight.toISOString(),
      refreshAfterMs: 1,
    });
    const receipt = await claim(userId, '2028-06-30', beforeMidnight);
    expect(receipt.expiresAt).toBe(midnight.toISOString());
    expect(
      (await tx((t) => spendableGrants(t, userId, 0, beforeMidnight))).map((g) => g.id),
    ).toContain(receipt.grantId);
    expect(
      (await tx((t) => spendableGrants(t, userId, 0, midnight))).map((g) => g.id),
    ).not.toContain(receipt.grantId);
    const next = await claim(userId, '2028-07-01', midnight);
    expect(next.expiresAt).toBe(new Date(midnight.getTime() + 86400000).toISOString());
    await f.database.dailyCheckInSettings.update({
      where: { id: 'default' },
      data: { expirationMode: 'DURATION', expirationHours: 24 },
    });
  });

  it('签到积分未消费而自然过期后，仍可登记套餐退款', async () => {
    const { userId } = await register('daily_expired_refund');
    const paid = await buy(userId, basic, start);
    const reward = await claim(userId, '2028-06-30', start);
    const now = new Date(start.getTime() + 2 * 86400000);
    await tx(async (t) => {
      await lockAccount(t, userId);
      await expireCredits(t, userId, now);
    });
    const refund = await tx((t) => refundOrder(t, paid.id, adminId, '已线下退款', now));
    expect(refund.status).toBe('REFUNDED');
    expect(
      await f.database.creditLedger.count({ where: { grantId: reward.grantId, kind: 'EXPIRE' } }),
    ).toBe(1);
  });

  it('连续签到可设七档，末档沿用，漏签重置，切换模式保留原固定额与已发放积分', async () => {
    const { userId } = await register('daily_streak');
    await buy(userId, basic, start);
    async function configure(settings: object, status = 200) {
      const { revision } = (await admin.get(settingsPath).expect(200)).body;
      return write(
        admin,
        settingsPath,
        {
          enabled: true,
          expectedRevision: revision,
          ...settings,
        },
        status,
        'patch',
      );
    }
    await configure({ rewardAmount: '9.00', expiration: { mode: 'DURATION', hours: 48 } });
    const first = await claim(userId, businessDateAt(beforeMidnight), beforeMidnight);
    expect(first.amount).toBe('9.00');

    for (const streakAmounts of [[], ['0'], ['-1'], ['1.111']]) {
      await configure({ rewardPolicy: { mode: 'STREAK', streakAmounts } }, 400);
    }
    await expect(
      f.database.dailyCheckInSettings.update({
        where: { id: 'default' },
        data: { rewardMode: 'STREAK', streakRewards: [] },
      }),
    ).rejects.toThrow('daily_check_in_streak_rewards_valid');
    await expect(
      f.database.dailyCheckInSettings.update({
        where: { id: 'default' },
        data: { rewardMode: 'STREAK', streakRewards: [100n, -1n] },
      }),
    ).rejects.toThrow('daily_check_in_streak_rewards_valid');

    const amounts = ['10.00', '15.00', '20.00', '20.00', '25.00', '30.00', '35.00'];
    await configure({ rewardPolicy: { mode: 'STREAK', streakAmounts: amounts } });
    const dateAt = (day: number) => new Date(midnight.getTime() + (day - 2) * 86400000);
    for (let day = 2; day <= 9; day++) {
      const date = dateAt(day);
      const tier = Math.min(day, amounts.length);
      const amount = amounts[tier - 1]!;
      const streak = {
        nextAmount: amounts[Math.min(tier, amounts.length - 1)],
        atLastTier: tier === amounts.length,
      };
      expect(await statusAt(userId, date)).toMatchObject({
        state: 'AVAILABLE',
        amount,
        streakTier: tier,
        streak,
      });
      const claims = await Promise.all([
        claim(userId, businessDateAt(date), date),
        claim(userId, businessDateAt(date), date),
      ]);
      expect(claims[0]).toEqual(claims[1]);
      expect(claims[0]).toMatchObject({
        amount,
        expiresAt: new Date(date.getTime() + 48 * 3600000).toISOString(),
      });
      expect(await statusAt(userId, date)).toMatchObject({ state: 'CLAIMED', streak });
    }

    const resetDate = dateAt(11);
    expect(await statusAt(userId, resetDate)).toMatchObject({
      state: 'AVAILABLE',
      amount: '10.00',
      streakTier: 1,
      streak: { nextAmount: '15.00', atLastTier: false },
    });
    const reset = await claim(userId, businessDateAt(resetDate), resetDate);
    expect(reset.amount).toBe('10.00');

    const fixed = await configure({ rewardPolicy: { mode: 'FIXED' } });
    expect(fixed.body).toMatchObject({
      rewardAmount: '9.00',
      rewardPolicy: { mode: 'FIXED', streakAmounts: amounts },
    });
    const fixedDate = dateAt(12);
    expect(await statusAt(userId, fixedDate)).not.toHaveProperty('streak');
    expect(await claim(userId, businessDateAt(fixedDate), fixedDate)).toMatchObject({
      amount: '9.00',
    });
    expect(await claim(userId, businessDateAt(resetDate), fixedDate)).toEqual(reset);

    await configure({ rewardPolicy: { mode: 'STREAK', streakAmounts: ['6', '7'] } });
    const shorter = dateAt(13);
    expect(await statusAt(userId, shorter)).toMatchObject({
      state: 'AVAILABLE',
      amount: '7.00',
      streakTier: 2,
    });
    expect(await claim(userId, businessDateAt(shorter), shorter)).toMatchObject({ amount: '7.00' });
    expect(await f.database.dailyCheckIn.count({ where: { userId } })).toBe(12);
  });
});
