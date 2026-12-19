import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  countRegistrationTrialsToday,
  issueRegistrationTrial,
} from '../../packages/billing/src/registration-trials';
import { confirmOrder, createOrder } from '../../packages/billing/src/subscriptions';
import { BYTES_PER_GIB } from '../../packages/contracts/src/materials';
import { periodEnd } from '../../packages/contracts/src/subscription-policy';
import { fixturePassword, testApplication } from '../support/application';

type Agent = ReturnType<typeof request.agent>;

describe('新用户体验', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: Agent;
  const routes = '/api/v1';
  const settingsPath = '/admin/billing/registration-trial/settings';
  const agent = () => request.agent(fixture.app.getHttpServer());
  async function write(
    client: Agent,
    path: string,
    body: object,
    status = 201,
    method: 'post' | 'patch' = 'post',
  ) {
    const { csrfToken } = (await client.get(routes + '/auth/csrf').expect(200)).body;
    return client[method](routes + path)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrfToken)
      .send(body)
      .expect(status);
  }
  async function register() {
    const client = agent();
    const username = 'trial_' + randomUUID().slice(0, 8);
    const { user } = (
      await write(client, '/auth/register', { username, password: fixturePassword })
    ).body;
    return { client, userId: user.id as string, username };
  }
  const trialPlan = {
    kind: 'GIFT_ONLY',
    name: '注册体验套餐',
    enabled: false,
    periodCredits: '30.25',
  };
  async function trialSettings() {
    return (await admin.get(routes + settingsPath).expect(200)).body;
  }

  beforeAll(async () => {
    fixture = await testApplication();
    admin = agent();
    await write(admin, '/auth/setup', { username: 'trial_admin', password: fixturePassword });
  });
  afterAll(async () => {
    await fixture?.close();
  });

  it('开启前不发，启用不限后发放一次，允许签到和购买额度更少的正式套餐', async () => {
    const older = await register();
    expect(
      (await older.client.get(routes + '/billing/summary').expect(200)).body.subscription,
    ).toBeNull();
    const created = await write(admin, '/admin/billing/plans', {
      ...trialPlan,
      code: 'registration-trial',
      materialQuotaBytes: String(2 * BYTES_PER_GIB),
      registrationTrial: { automatic: true, dailyLimit: null, expectedRevision: 1 },
    });
    const trial = created.body.find((plan: { code: string }) => plan.code === 'registration-trial');
    expect(trial).toMatchObject({ kind: 'GIFT_ONLY', priceMinor: '0' });
    const paid = (
      await write(admin, '/admin/billing/plans', {
        code: 'trial-conversion',
        name: '付费入门',
        enabled: true,
        periodCredits: '12.00',
        priceMinor: '1500',
        materialQuotaBytes: String(5 * BYTES_PER_GIB),
      })
    ).body.find((plan: { code: string }) => plan.code === 'trial-conversion');
    const member = await register();
    const readQuota = async () =>
      (await member.client.get(routes + '/materials/summary').expect(200)).body;
    expect(await readQuota()).toMatchObject({
      quotaBytes: String(2 * BYTES_PER_GIB),
      quotaSource: 'PLAN',
    });
    const second = await register();
    await second.client.get(routes + settingsPath).expect(403);
    const summary = (await member.client.get(routes + '/billing/summary').expect(200)).body;
    expect(summary).toMatchObject({
      available: '30.25',
      subscription: { source: 'REGISTRATION_TRIAL', planId: trial.id },
      registrationTrial: { status: 'ACTIVE', hasGenerated: false },
    });
    expect(
      Date.parse(summary.subscription.endsAt) - Date.parse(summary.subscription.startsAt),
    ).toBe(720 * 3600 * 1000);
    expect(await fixture.database.registrationTrial.count()).toBe(2);
    expect(await fixture.database.order.count({ where: { userId: member.userId } })).toBe(0);
    expect(await fixture.database.promotionOrder.count()).toBe(0);
    expect(
      (await older.client.get(routes + '/billing/summary').expect(200)).body.subscription,
    ).toBeNull();
    await fixture.database.$transaction((tx) => issueRegistrationTrial(tx, member.userId));
    expect(await fixture.database.creditGrant.count({ where: { userId: member.userId } })).toBe(1);
    expect(await trialSettings()).toMatchObject({
      planId: trial.id,
      dailyLimit: null,
      issuedToday: 2,
    });
    const ledger = (await member.client.get(routes + '/billing/ledger').expect(200)).body;
    expect(ledger.items).toEqual([
      expect.objectContaining({ kind: 'GRANT', registrationTrial: true }),
    ]);
    for (const path of ['/public/billing/plans', '/billing/plans']) {
      const plans = (await member.client.get(routes + path).expect(200)).body;
      expect(plans.map((plan: { id: string }) => plan.id)).not.toContain(trial.id);
    }
    const orderInput = { acceptBillingRules: true, idempotencyKey: randomUUID() };
    await write(
      member.client,
      '/billing/orders',
      { ...orderInput, planId: trial.id, planRevision: trial.revision },
      409,
    );

    await write(
      admin,
      '/admin/billing/check-in/settings',
      {
        enabled: true,
        rewardAmount: '10.00',
        expectedRevision: 1,
      },
      200,
      'patch',
    );
    const checkIn = (await member.client.get(routes + '/billing/check-in').expect(200)).body;
    expect(checkIn).toMatchObject({
      state: 'AVAILABLE',
      expiration: { mode: 'DURATION', hours: 24 },
    });
    const receipt = (
      await write(
        member.client,
        '/billing/check-in',
        {
          businessDate: checkIn.businessDate,
        },
        200,
      )
    ).body;
    const repeated = (
      await write(
        member.client,
        '/billing/check-in',
        {
          businessDate: checkIn.businessDate,
        },
        200,
      )
    ).body;
    expect(repeated).toEqual(receipt);
    expect(receipt.amount).toBe('10.00');
    expect(Date.parse(receipt.expiresAt) - Date.parse(receipt.claimedAt)).toBe(86400000);

    const { body: order } = await write(member.client, '/billing/orders', {
      ...orderInput,
      planId: paid.id,
      planRevision: paid.revision,
    });
    expect(order).toMatchObject({ kind: 'UPGRADE', amountMinor: '1500' });
    await write(admin, '/admin/billing/orders/' + order.id + '/confirm', {
      amountMinor: '1500',
      reason: '已核对线下到账',
    });
    expect(await readQuota()).toMatchObject({
      quotaBytes: String(5 * BYTES_PER_GIB),
      quotaSource: 'PLAN',
    });
    expect((await member.client.get(routes + '/billing/summary').expect(200)).body).toMatchObject({
      available: '52.25',
      subscription: { planId: paid.id, source: 'PURCHASE' },
      registrationTrial: { status: 'ENDED', expiresAt: summary.subscription.endsAt },
      grants: expect.arrayContaining([
        expect.objectContaining({
          registrationTrial: true,
          expiresAt: summary.subscription.endsAt,
        }),
        expect.objectContaining({ dailyCheckIn: true, expiresAt: receipt.expiresAt }),
      ]),
    });
    const record = await fixture.database.registrationTrial.findUniqueOrThrow({
      where: { userId: member.userId },
    });
    await expect(
      fixture.database.registrationTrial.update({
        where: { userId: member.userId },
        data: { grantedAt: new Date(record.grantedAt.getTime() + 1000) },
      }),
    ).rejects.toThrow();
    await expect(
      fixture.database.registrationTrial.delete({ where: { userId: member.userId } }),
    ).rejects.toThrow();
    await expect(
      fixture.database.plan.update({ where: { id: trial.id }, data: { enabled: true } }),
    ).rejects.toThrow();
    expect(
      (await admin.get(routes + '/admin/billing/registration-trial/records').expect(200)).body
        .items,
    ).toContainEqual(
      expect.objectContaining({ username: member.username, periodCredits: '30.25' }),
    );
    await write(admin, '/admin/billing/orders/' + order.id + '/refund', {
      amountMinor: '1500',
      reason: '已核对线下退款',
    });
    expect(await readQuota()).toMatchObject({
      quotaBytes: String(BYTES_PER_GIB),
      quotaSource: 'PLATFORM_DEFAULT',
    });
    expect((await member.client.get(routes + '/billing/summary').expect(200)).body).toMatchObject({
      subscription: null,
      registrationTrial: { status: 'ENDED', expiresAt: summary.subscription.endsAt },
    });
  });

  it('有限名额不会超发，午夜后重新计数，停用后不再发放', async () => {
    const settings = await trialSettings();
    await write(
      admin,
      '/admin/billing/plans/' + settings.planId,
      {
        ...trialPlan,
        expectedRevision: 1,
        registrationTrial: {
          automatic: true,
          dailyLimit: settings.issuedToday + 1,
          expectedRevision: settings.revision,
        },
      },
      200,
      'patch',
    );
    const people = await Promise.all([register(), register(), register()]);
    expect(
      await fixture.database.registrationTrial.count({
        where: { userId: { in: people.map((person) => person.userId) } },
      }),
    ).toBe(1);

    const { revision, planId } = await trialSettings();
    await write(
      admin,
      '/admin/billing/plans/' + planId,
      {
        ...trialPlan,
        expectedRevision: 1,
        registrationTrial: { automatic: true, dailyLimit: 1, expectedRevision: revision },
      },
      200,
      'patch',
    );
    const [a, b, c] = await Promise.all([register(), register(), register()]);
    for (const [userId, instant] of [
      [a.userId, '2032-06-12T15:59:59.999Z'],
      [b.userId, '2032-06-12T15:59:59.999Z'],
      [c.userId, '2032-06-12T16:00:00.000Z'],
    ] as const) {
      await fixture.database.$transaction((tx) =>
        issueRegistrationTrial(tx, userId, () => new Date(instant)),
      );
    }
    expect(
      await fixture.database.registrationTrial.findUnique({ where: { userId: a.userId } }),
    ).toBeTruthy();
    expect(
      await fixture.database.registrationTrial.findUnique({ where: { userId: b.userId } }),
    ).toBeNull();
    expect(
      await fixture.database.registrationTrial.findUnique({ where: { userId: c.userId } }),
    ).toBeTruthy();
    expect(
      await countRegistrationTrialsToday(fixture.database, new Date('2032-06-12T16:00:00Z')),
    ).toBe(1);

    await write(
      admin,
      '/admin/billing/plans/' + planId,
      {
        ...trialPlan,
        expectedRevision: 1,
        registrationTrial: { automatic: false, dailyLimit: null, expectedRevision: revision + 1 },
      },
      200,
      'patch',
    );
    const stopped = await register();
    expect(
      (await stopped.client.get(routes + '/billing/summary').expect(200)).body.subscription,
    ).toBeNull();
    expect(await trialSettings()).toMatchObject({ planId: null });
  });

  it('体验到期后仍可确认有效订单，重复到账只开通一次', async () => {
    const { revision } = await trialSettings();
    const plan = await fixture.database.plan.findUniqueOrThrow({
      where: { code: 'registration-trial' },
    });
    await write(
      admin,
      '/admin/billing/plans/' + plan.id,
      {
        ...trialPlan,
        expectedRevision: 1,
        registrationTrial: { automatic: true, dailyLimit: null, expectedRevision: revision },
      },
      200,
      'patch',
    );
    const member = await register();
    const trial = await fixture.database.registrationTrial.findUniqueOrThrow({
      where: { userId: member.userId },
      include: { period: true },
    });
    const paid = await fixture.database.plan.findFirstOrThrow({
      where: { code: 'trial-conversion' },
    });
    const endsAt = trial.period.endsAt;
    const order = await fixture.database.$transaction((tx) =>
      createOrder(
        tx,
        member.userId,
        { planId: paid.id, planRevision: paid.revision },
        randomUUID(),
        new Date(endsAt.getTime() - 5_000),
      ),
    );
    const confirm = () =>
      fixture.database.$transaction((tx) =>
        confirmOrder(tx, order.id, null, '到期边界核对到账', endsAt),
      );
    const settled = await confirm();
    expect((await confirm()).periodId).toBe(settled.periodId);
    const periods = await fixture.database.subscriptionPeriod.findMany({
      where: { userId: member.userId },
      orderBy: { startsAt: 'asc' },
    });
    expect(periods).toHaveLength(2);
    expect(periods[0]).toMatchObject({ terminatedAt: null, endsAt });
    expect(periods[1]).toMatchObject({ startsAt: endsAt, endsAt: periodEnd(endsAt) });
  });
});
