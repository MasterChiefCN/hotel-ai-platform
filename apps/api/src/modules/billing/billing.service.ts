import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import {
  BYTES_PER_GIB,
  MAX_MATERIAL_QUOTA_GIB,
} from '../../../../../packages/contracts/src/materials';
import {
  BILLING_PAGE_SIZES,
  DAILY_CHECK_IN_SOURCE,
  DEFAULT_PLAN_BENEFITS,
  LEDGER_KINDS,
  MAX_PLAN_BENEFIT_LENGTH,
  MAX_PLAN_BENEFITS,
  REGISTRATION_TRIAL_SOURCE,
  SUBSCRIPTION_GIFT_SOURCE,
  SUBSCRIPTION_GIFT_STATUSES,
  type AdminSubscriptionGiftView,
  type SubscriptionGiftStatus,
  type SubscriptionGiftView,
  type LedgerKind,
  type AdminDailyCheckInRecord,
  type BillingPageResult,
  type DailyCheckInSettingsView,
} from '../../../../../packages/contracts/src/billing';
import {
  creditAmountSchema,
  positiveCreditsSchema,
} from '../../../../../packages/contracts/src/credit-schemas';
import { InfrastructureService } from '../../infrastructure.service';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { parse, uuidSchema } from '../validation';
import { BillingError } from '../../../../../packages/billing/src/calendar';
import { lockAccount } from '../../../../../packages/billing/src/credits';
import { countRegistrationTrialsToday } from '../../../../../packages/billing/src/registration-trials';
import {
  createSubscriptionGift,
  revokeSubscriptionGift,
  subscriptionGiftOptions,
} from '../../../../../packages/billing/src/subscription-gifts';
import {
  claimDailyCheckIn,
  dailyCheckInGrantInclude,
  dailyCheckInReceipt,
  dailyCheckInStatus,
} from '../../../../../packages/billing/src/daily-check-in';
import {
  confirmOrder,
  createOrder,
  refundOrder,
  synchronize,
} from '../../../../../packages/billing/src/subscriptions';

type Tx = Prisma.TransactionClient;
const positive = z.string().regex(/^[1-9][0-9]{0,14}$/, '请输入不超过 15 位的正整数');
const planBenefitsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, '权益文案不能为空')
      .max(MAX_PLAN_BENEFIT_LENGTH, `每条权益最多 ${MAX_PLAN_BENEFIT_LENGTH} 字`)
      .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, '权益文案须为单行文本'),
  )
  .min(1, '自定义权益至少需要一条')
  .max(MAX_PLAN_BENEFITS, `最多添加 ${MAX_PLAN_BENEFITS} 条自定义权益`)
  .refine(
    (benefits) =>
      new Set(benefits.map((benefit) => benefit.toLowerCase())).size === benefits.length,
    '权益文案不能重复',
  );
const planEntitlementsSchema = z.object({
  schemaVersion: z.literal(1),
  displayBenefits: planBenefitsSchema.optional(),
});
const planMaterialQuotaSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,12}$/)
  .refine((bytes) => {
    const value = Number(bytes);
    return value <= MAX_MATERIAL_QUOTA_GIB * BYTES_PER_GIB && value % BYTES_PER_GIB === 0;
  }, `素材库容量须为 1 至 ${MAX_MATERIAL_QUOTA_GIB} GB 的整数`);
const planSchema = z.object({
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  periodCredits: positiveCreditsSchema,
  priceMinor: z.union([positive, z.literal('0')]).optional(),
  kind: z.enum(['PAID', 'GIFT_ONLY']).optional(),
  registrationTrial: z
    .object({
      automatic: z.boolean(),
      dailyLimit: z.number().int().min(1).max(2147483647).nullable(),
      expectedRevision: z.number().int().positive(),
    })
    .strict()
    .optional(),
  expectedVersion: z.number().int().positive().optional(),
  customBenefits: planBenefitsSchema.nullable().optional(),
  materialQuotaBytes: planMaterialQuotaSchema.nullable().optional(),
});
const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine(
      (value) => BILLING_PAGE_SIZES.some((size) => size === value),
      '每页条数须为 10、20 或 50',
    )
    .default(20),
});
const ledgerKindSet = new Set<string>(LEDGER_KINDS);
const checkInSettingsSchema = z
  .object({
    enabled: z.boolean(),
    rewardAmount: creditAmountSchema.refine(
      (amount) => parseCredits(amount) > 0n,
      '签到奖励必须大于零',
    ),
    expectedRevision: z.number().int().positive(),
  })
  .strict();
const checkInRecordQuerySchema = pageSchema.extend({
  username: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[a-z0-9_]+$/i, '请输入有效的用户名')
    .optional(),
  businessDate: z.iso.date().optional(),
});
const giftReason = z.string().trim().min(2).max(300);
const giftQuerySchema = pageSchema
  .extend({
    username: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[a-z0-9_]+$/i)
      .optional(),
    status: z.enum(SUBSCRIPTION_GIFT_STATUSES).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to, '起始日期不能晚于截止日期');
const giftInclude = {
  period: { include: { planVersion: { include: { plan: true } } } },
} as const;
const adminGiftInclude = {
  ...giftInclude,
  user: { select: { username: true } },
  createdBy: { select: { username: true } },
  revokedBy: { select: { username: true } },
} as const;
type GiftRow = Prisma.SubscriptionGiftGetPayload<{ include: typeof giftInclude }>;
type AdminGiftRow = Prisma.SubscriptionGiftGetPayload<{ include: typeof adminGiftInclude }>;

function giftView(gift: GiftRow, now: Date): SubscriptionGiftView {
  const { period } = gift;
  let status: SubscriptionGiftStatus = 'ACTIVE';
  if (gift.revokedAt) status = 'REVOKED';
  else if (period.terminatedAt || period.endsAt <= now) status = 'ENDED';
  else if (period.startsAt > now) status = 'SCHEDULED';
  return {
    id: gift.id,
    planName: period.planVersion.plan.name,
    periodCredits: creditsString(period.planVersion.periodCredits),
    status,
    startsAt: period.startsAt.toISOString(),
    endsAt: period.endsAt.toISOString(),
    terminatedAt: period.terminatedAt?.toISOString() ?? null,
    createdAt: gift.createdAt.toISOString(),
  };
}

function adminGiftView(gift: AdminGiftRow, now: Date): AdminSubscriptionGiftView {
  return {
    ...giftView(gift, now),
    userId: gift.userId,
    username: gift.user.username,
    createdBy: gift.createdBy.username,
    reason: gift.reason,
    revokedAt: gift.revokedAt?.toISOString() ?? null,
    revokedBy: gift.revokedBy?.username ?? null,
    revokeReason: gift.revokeReason,
  };
}
const ledgerQuerySchema = pageSchema.extend({
  kind: z
    .string()
    .transform((value, ctx) => {
      const parts = value.split(',').map((part) => part.trim());
      if (parts.length === 0 || parts.some((part) => !ledgerKindSet.has(part))) {
        ctx.addIssue({ code: 'custom', message: '流水类型参数无效' });
        return z.NEVER;
      }
      return [...new Set(parts)] as LedgerKind[];
    })
    .optional(),
});
const orderInclude = {
  user: { select: { username: true } },
  period: true,
  planVersion: { include: { plan: true } },
} as const;
type OrderWithView = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

function readCustomPlanBenefits(entitlements: Prisma.JsonValue): string[] | null {
  const result = planEntitlementsSchema.safeParse(entitlements);
  return result.success ? (result.data.displayBenefits ?? null) : null;
}

function orderView(o: OrderWithView) {
  return {
    id: o.id,
    orderNo: o.orderNo,
    userId: o.userId,
    username: o.user.username,
    planName: o.planVersion.plan.name,
    planVersionId: o.planVersionId,
    amountMinor: o.amountMinor.toString(),
    currency: o.currency,
    periodCredits: creditsString(o.planVersion.periodCredits),
    status: o.status,
    kind: o.kind,
    startsAt: o.period?.startsAt ?? o.startsAt,
    endsAt: o.period?.endsAt ?? o.endsAt,
    terminatedAt: o.period?.terminatedAt ?? null,
    scheduleConfirmed: Boolean(o.period),
    expiresAt: o.expiresAt,
    paidAt: o.paidAt,
    createdAt: o.createdAt,
    paymentProvider: o.paymentProvider,
  };
}
@Injectable()
export class BillingService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}
  private async run<T>(fn: (tx: Tx) => Promise<T>) {
    try {
      return await this.infra.database.$transaction(fn, { timeout: 10000 });
    } catch (error) {
      if (error instanceof BillingError) throw new HttpException(error.message, error.status);
      throw error;
    }
  }
  private async actor(tx: Tx, req: AuthRequest, admin = false) {
    // 与停用、角色、改密和 SMTP 策略变更互斥。先政策锁，再个人账务锁。
    await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR SHARE`;
    const session = await tx.session.findUnique({
      where: { id: req.identity.session.id },
      include: { user: true },
    });
    const policy = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    if (
      !session ||
      session.userId !== req.identity.user.id ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.authPolicyVersion !== policy.authPolicyVersion ||
      session.user.status !== 'ACTIVE' ||
      session.user.passwordHash !== req.identity.user.passwordHash ||
      (admin && session.user.platformRole !== 'ADMIN')
    )
      throw new ForbiddenException('账号状态或会话已变化，请重新登录');
    return session.user.id;
  }
  async plans(admin = false) {
    const plans = await this.infra.database.plan.findMany({
      where: admin ? {} : { kind: 'PAID', enabled: true },
      include: { versions: { orderBy: { version: 'desc' }, ...(admin ? {} : { take: 1 }) } },
      orderBy: { code: 'asc' },
    });
    return plans.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      enabled: p.enabled,
      ...(admin ? { kind: p.kind } : {}),
      versions: p.versions.map((v) => {
        const customBenefits = readCustomPlanBenefits(v.entitlements);
        return {
          id: v.id,
          version: v.version,
          periodCredits: creditsString(v.periodCredits),
          billingDays: v.billingDays,
          priceMinor: v.priceMinor.toString(),
          currency: v.currency,
          createdAt: v.createdAt,
          materialQuotaBytes: v.materialQuotaBytes?.toString() ?? null,
          benefits: customBenefits ?? [...DEFAULT_PLAN_BENEFITS],
          ...(admin ? { customBenefits } : {}),
        };
      }),
    }));
  }
  async savePlan(req: AuthRequest, id: string | null, body: unknown) {
    const data = parse(
      id
        ? planSchema.strict()
        : planSchema.extend({ code: z.string().regex(/^[a-z][a-z0-9_-]{1,79}$/) }).strict(),
      body,
    );
    await this.run(async (tx) => {
      const actorId = await this.actor(tx, req, true);
      // Lock before touching the plan or its versions, as in automatic issuance.
      const [trialSettings] = await tx.$queryRaw<
        { planId: string | null; dailyLimit: number | null; revision: number }[]
      >`SELECT "planId", "dailyLimit", revision FROM "RegistrationTrialSettings"
        WHERE id = 'default' FOR UPDATE`;
      const trial = data.registrationTrial;
      if (trial && trial.expectedRevision !== trialSettings?.revision)
        throw new ConflictException('自动赠送配置已变化，请刷新套餐列表后重试');
      let plan;
      if (id) {
        await tx.$queryRaw`SELECT id FROM "Plan" WHERE id = ${id}::uuid FOR UPDATE`;
        plan = await tx.plan.findUnique({
          where: { id },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!plan) throw new NotFoundException('套餐不存在');
        if (data.expectedVersion !== plan.versions[0]?.version)
          throw new ConflictException('套餐已变化，请刷新后重试');
      } else {
        if (!('code' in data) || typeof data.code !== 'string')
          throw new BadRequestException('缺少套餐标识');
        plan = {
          ...(await tx.plan.create({
            data: {
              code: data.code,
              name: data.name,
              enabled: data.kind === 'GIFT_ONLY' ? false : data.enabled,
              kind: data.kind ?? 'PAID',
            },
          })),
          versions: [],
        };
      }
      if (data.kind && data.kind !== plan.kind)
        throw new BadRequestException('套餐创建后不能更改类型');
      if (plan.kind === 'PAID' && (trial || !data.priceMinor || data.priceMinor === '0'))
        throw new BadRequestException('正式套餐必须设置大于零的价格');
      if (
        plan.kind === 'GIFT_ONLY' &&
        (data.enabled || (data.priceMinor !== undefined && data.priceMinor !== '0'))
      )
        throw new BadRequestException('仅赠送套餐不设置售价或上架');
      const current = plan.versions[0];
      const previousMaterialQuota = current?.materialQuotaBytes ?? null;
      const materialQuotaBytes =
        data.materialQuotaBytes === undefined
          ? previousMaterialQuota
          : data.materialQuotaBytes === null
            ? null
            : BigInt(data.materialQuotaBytes);
      const previousBenefits = current ? readCustomPlanBenefits(current.entitlements) : null;
      const customBenefits =
        data.customBenefits === undefined ? previousBenefits : data.customBenefits;
      const benefitsChanged =
        customBenefits?.length !== previousBenefits?.length ||
        customBenefits?.some((benefit, index) => benefit !== previousBenefits?.[index]);
      const periodCredits = parseCredits(data.periodCredits);
      const priceMinor = BigInt(data.priceMinor ?? '0');
      if (
        !current ||
        current.periodCredits !== periodCredits ||
        current.priceMinor !== priceMinor ||
        materialQuotaBytes !== previousMaterialQuota ||
        benefitsChanged
      )
        await tx.planVersion.create({
          data: {
            planId: plan.id,
            version: (current?.version ?? 0) + 1,
            periodCredits,
            priceMinor,
            billingDays: current?.billingDays ?? 30,
            concurrency: current?.concurrency ?? 2,
            materialQuotaBytes,
            entitlements: {
              schemaVersion: 1,
              ...(customBenefits ? { displayBenefits: customBenefits } : {}),
            },
          },
        });
      await tx.plan.update({
        where: { id: plan.id },
        data: { name: data.name, enabled: data.enabled },
      });
      if (trial && trialSettings && (trial.automatic || trialSettings.planId === plan.id)) {
        const planId = trial.automatic ? plan.id : null;
        if (planId !== trialSettings.planId || trial.dailyLimit !== trialSettings.dailyLimit) {
          await tx.registrationTrialSettings.update({
            where: { id: 'default' },
            data: { planId, dailyLimit: trial.dailyLimit, revision: { increment: 1 } },
          });
          await tx.auditLog.create({
            data: {
              actorId,
              action: 'billing.registration-trial-settings',
              targetType: 'Plan',
              targetId: plan.id,
              detail: {
                previousPlanId: trialSettings.planId,
                previousDailyLimit: trialSettings.dailyLimit,
                planId,
                dailyLimit: trial.dailyLimit,
              },
            },
          });
        }
      }
      await tx.auditLog.create({
        data: {
          actorId,
          action: id ? 'billing.plan-update' : 'billing.plan-create',
          targetType: 'Plan',
          targetId: plan.id,
          detail: {
            kind: plan.kind,
            enabled: data.enabled,
            periodCredits: data.periodCredits,
            priceMinor: data.priceMinor,
            ...(materialQuotaBytes !== previousMaterialQuota
              ? {
                  previousMaterialQuotaBytes: previousMaterialQuota?.toString() ?? null,
                  materialQuotaBytes: materialQuotaBytes?.toString() ?? null,
                }
              : {}),
            ...(benefitsChanged ? { previousBenefits, customBenefits } : {}),
          },
        },
      });
    });
    return this.plans(true);
  }
  async publicPlans() {
    const plans = await this.plans();
    // 公开目录仅暴露上架套餐和当前版本的展示字段，不传播数据库扩展字段。
    return plans.map((plan) => ({
      id: plan.id,
      code: plan.code,
      name: plan.name,
      enabled: plan.enabled,
      versions: plan.versions,
    }));
  }
  async registrationTrialSettings() {
    return this.run(async (tx) => {
      const settings = await tx.registrationTrialSettings.findUniqueOrThrow({
        where: { id: 'default' },
        select: { planId: true, dailyLimit: true, revision: true },
      });
      return { ...settings, issuedToday: await countRegistrationTrialsToday(tx, new Date()) };
    });
  }
  async registrationTrialRecords(query: unknown) {
    const { page, pageSize } = parse(pageSchema, query);
    const [rows, total] = await this.infra.database.$transaction([
      this.infra.database.registrationTrial.findMany({
        orderBy: [{ grantedAt: 'desc' }, { userId: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          period: {
            include: {
              subscription: { include: { user: { select: { username: true } } } },
              planVersion: { include: { plan: { select: { name: true } } } },
            },
          },
        },
      }),
      this.infra.database.registrationTrial.count(),
    ]);
    return {
      page,
      pageSize,
      total,
      items: rows.map(({ userId, grantedAt, period }) => ({
        userId,
        username: period.subscription.user.username,
        planName: period.planVersion.plan.name,
        version: period.planVersion.version,
        periodCredits: creditsString(period.planVersion.periodCredits),
        grantedAt,
        expiresAt: period.endsAt,
      })),
    };
  }
  async summary(userId: string) {
    return this.run(async (tx) => {
      await lockAccount(tx, userId);
      const now = new Date();
      await synchronize(tx, userId, now);
      const grants = await tx.creditGrant.findMany({
        where: { userId, revokedAt: null, validFrom: { lte: now }, expiresAt: { gt: now } },
        include: { period: { include: { planVersion: { include: { plan: true } } } } },
        orderBy: [{ expiresAt: 'asc' }, { creditEpoch: 'asc' }, { id: 'asc' }],
      });
      const subscription = await tx.subscription.findFirst({
        where: { userId, status: { in: ['ACTIVE', 'PAST_DUE'] }, paidThrough: { gt: now } },
        include: {
          periods: {
            where: {
              voidedAt: null,
              terminatedAt: null,
              endsAt: { gt: now },
              OR: [
                { order: { status: 'PAID' } },
                { gift: { is: { revokedAt: null } } },
                { registrationTrial: { isNot: null } },
              ],
            },
            include: {
              planVersion: { include: { plan: true } },
              gift: { select: { id: true } },
              registrationTrial: { select: { userId: true } },
            },
            orderBy: { startsAt: 'asc' },
          },
        },
      });
      const current = subscription?.periods.find((p) => p.startsAt <= now);
      const next = subscription?.periods.find((p) => p.startsAt > now);
      const trial = await tx.registrationTrial.findUnique({
        where: { userId },
        include: { period: { include: { planVersion: { include: { plan: true } } } } },
      });
      const hasGenerated =
        trial && current?.id === trial.periodId
          ? Boolean(
              await tx.aiRequest.findFirst({
                where: {
                  userId,
                  status: 'SUCCEEDED',
                  createdAt: { gte: trial.grantedAt },
                  failureHandledAt: null,
                },
                select: { id: true },
              }),
            )
          : false;
      const [frozen] = await tx.$queryRaw<{ held: string }[]>`
        SELECT COALESCE(SUM("held"), 0)::text AS held
        FROM "CreditGrant" WHERE "userId"=${userId}::uuid`;
      const [settled] = await tx.$queryRaw<{ used: string }[]>`
        SELECT (-COALESCE(SUM(l."deltaRemaining"),0))::text AS used
        FROM "CreditLedger" l JOIN "CreditGrant" g ON g.id=l."grantId"
        LEFT JOIN "AiRequest" r ON r.id=l."requestId"
        WHERE l."userId"=${userId}::uuid AND l.kind='SETTLE'
          AND g."validFrom"<=${now} AND g."expiresAt">${now} AND g."revokedAt" IS NULL
          AND (${current?.id ?? null}::uuid IS NULL OR g."periodId"=${current?.id ?? null}::uuid)
          AND r."failureHandledAt" IS NULL`;
      return {
        available: creditsString(grants.reduce((sum, g) => sum + g.remaining - g.held, 0n)),
        periodUsed: creditsString(BigInt(settled?.used ?? '0')),
        held: creditsString(BigInt(frozen?.held ?? '0')),
        periodEndsAt: current?.endsAt ?? null,
        ...(trial
          ? {
              registrationTrial: {
                planName: trial.period.planVersion.plan.name,
                amount: creditsString(trial.period.planVersion.periodCredits),
                expiresAt: trial.period.endsAt,
                status:
                  current?.id === trial.periodId
                    ? ('ACTIVE' as const)
                    : trial.period.endsAt <= now
                      ? ('EXPIRED' as const)
                      : ('ENDED' as const),
                hasGenerated,
              },
            }
          : {}),
        subscription:
          subscription && current
            ? {
                id: subscription.id,
                planId: current.planVersion.planId,
                planName: current.planVersion.plan.name,
                paidThrough: subscription.paidThrough,
                periodCredits: creditsString(current.planVersion.periodCredits),
                priceMinor: current.planVersion.priceMinor.toString(),
                startsAt: current.startsAt,
                endsAt: current.endsAt,
                source: current.registrationTrial
                  ? 'REGISTRATION_TRIAL'
                  : current.gift
                    ? 'GIFT'
                    : 'PURCHASE',
                nextPeriod: next
                  ? {
                      startsAt: next.startsAt,
                      endsAt: next.endsAt,
                      periodCredits: creditsString(next.planVersion.periodCredits),
                      planName: next.planVersion.plan.name,
                      source: next.gift ? 'GIFT' : 'PURCHASE',
                    }
                  : null,
              }
            : null,
        grants: grants.map((g) => ({
          id: g.id,
          amount: creditsString(g.amount),
          remaining: creditsString(g.remaining),
          held: creditsString(g.held),
          validFrom: g.validFrom,
          expiresAt: g.expiresAt,
          planName: g.period?.planVersion.plan.name ?? null,
          currentPeriod: current?.id === g.periodId,
          ...(g.source === DAILY_CHECK_IN_SOURCE ? { dailyCheckIn: true as const } : {}),
          ...(g.source === REGISTRATION_TRIAL_SOURCE ? { registrationTrial: true as const } : {}),
        })),
      };
    });
  }
  async orders(query: unknown, userId?: string) {
    const { page, pageSize } = parse(pageSchema, query);
    const where = userId ? { userId } : {};
    const [orders, total] = await Promise.all([
      this.infra.database.order.findMany({
        where,
        include: orderInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: pageSize,
        skip: (page - 1) * pageSize,
      }),
      this.infra.database.order.count({ where }),
    ]);
    return {
      items: orders.map((o) =>
        orderView(
          o.status === 'PENDING' && o.expiresAt <= new Date() ? { ...o, status: 'EXPIRED' } : o,
        ),
      ),
      total,
      page,
      pageSize,
    };
  }
  async ledger(userId: string, query: unknown) {
    const { page, pageSize, kind } = parse(ledgerQuerySchema, query);
    await this.summary(userId);
    const where: Prisma.CreditLedgerWhereInput = kind ? { userId, kind: { in: kind } } : { userId };
    const [items, total] = await Promise.all([
      this.infra.database.creditLedger.findMany({
        where,
        include: { grant: { select: { source: true, expiresAt: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.infra.database.creditLedger.count({ where }),
    ]);
    return {
      items: items.map((l) => ({
        id: l.id,
        kind: l.kind,
        deltaRemaining: creditsString(l.deltaRemaining),
        deltaHeld: creditsString(l.deltaHeld),
        reason: l.reason,
        createdAt: l.createdAt,
        ...(l.kind === 'GRANT' && l.grant.source === DAILY_CHECK_IN_SOURCE
          ? { checkInExpiresAt: l.grant.expiresAt }
          : {}),
        ...((l.kind === 'GRANT' || l.kind === 'ADJUST') &&
        l.grant.source === SUBSCRIPTION_GIFT_SOURCE
          ? { subscriptionGift: true as const }
          : {}),
        ...(l.kind === 'GRANT' && l.grant.source === REGISTRATION_TRIAL_SOURCE
          ? { registrationTrial: true as const }
          : {}),
      })),
      total,
      page,
      pageSize,
    };
  }
  giftOptions(userId: string) {
    return this.run((tx) => subscriptionGiftOptions(tx, userId));
  }
  async giftRecords(
    userId: string,
    query: unknown,
  ): Promise<BillingPageResult<SubscriptionGiftView>> {
    const { page, pageSize } = parse(pageSchema, query);
    const where = { userId };
    const now = new Date();
    const [items, total] = await this.infra.database.$transaction([
      this.infra.database.subscriptionGift.findMany({
        where,
        include: giftInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.infra.database.subscriptionGift.count({ where }),
    ]);
    return { items: items.map((gift) => giftView(gift, now)), total, page, pageSize };
  }
  async adminGiftRecords(query: unknown): Promise<BillingPageResult<AdminSubscriptionGiftView>> {
    const { page, pageSize, username, status, from, to } = parse(giftQuerySchema, query);
    const now = new Date();
    const statusWhere: Record<SubscriptionGiftStatus, Prisma.SubscriptionGiftWhereInput> = {
      REVOKED: { revokedAt: { not: null } },
      SCHEDULED: { revokedAt: null, period: { startsAt: { gt: now }, terminatedAt: null } },
      ACTIVE: {
        revokedAt: null,
        period: { startsAt: { lte: now }, endsAt: { gt: now }, terminatedAt: null },
      },
      ENDED: {
        revokedAt: null,
        period: { OR: [{ endsAt: { lte: now } }, { terminatedAt: { not: null } }] },
      },
    };
    const where: Prisma.SubscriptionGiftWhereInput = {
      ...(username ? { user: { username: username.toLowerCase() } } : {}),
      ...(status ? statusWhere[status] : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: new Date(`${from}T00:00:00+08:00`) } : {}),
              ...(to ? { lte: new Date(`${to}T23:59:59.999+08:00`) } : {}),
            },
          }
        : {}),
    };
    const [items, total] = await this.infra.database.$transaction([
      this.infra.database.subscriptionGift.findMany({
        where,
        include: adminGiftInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.infra.database.subscriptionGift.count({ where }),
    ]);
    return { items: items.map((gift) => adminGiftView(gift, now)), total, page, pageSize };
  }
  async createGift(req: AuthRequest, userId: string, body: unknown) {
    const input = parse(
      z
        .object({
          planVersionId: uuidSchema,
          expectedCurrentPeriodId: uuidSchema.nullable(),
          idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
          reason: giftReason,
        })
        .strict(),
      body,
    );
    await this.security.limit('billing-gift', req.identity.user.id, 20, 900);
    return this.run(async (tx) => {
      const actorId = await this.actor(tx, req, true);
      const { id } = await createSubscriptionGift(tx, userId, actorId, input);
      const gift = await tx.subscriptionGift.findUniqueOrThrow({
        where: { id },
        include: adminGiftInclude,
      });
      return adminGiftView(gift, new Date());
    });
  }
  async revokeGift(req: AuthRequest, giftId: string, body: unknown) {
    const { reason } = parse(z.object({ reason: giftReason }).strict(), body);
    await this.security.limit('billing-gift', req.identity.user.id, 20, 900);
    return this.run(async (tx) => {
      const actorId = await this.actor(tx, req, true);
      const { id } = await revokeSubscriptionGift(tx, giftId, actorId, reason);
      const gift = await tx.subscriptionGift.findUniqueOrThrow({
        where: { id },
        include: adminGiftInclude,
      });
      return adminGiftView(gift, new Date());
    });
  }
  checkInStatus(userId: string) {
    return this.run((tx) => dailyCheckInStatus(tx, userId));
  }
  async checkIn(req: AuthRequest, body: unknown) {
    const { businessDate } = parse(z.object({ businessDate: z.iso.date() }).strict(), body);
    await this.security.limit('billing-check-in', req.identity.user.id, 20, 60);
    return this.run(async (tx) => claimDailyCheckIn(tx, await this.actor(tx, req), businessDate));
  }
  async checkInSettings(): Promise<DailyCheckInSettingsView> {
    const { enabled, rewardAmount, revision } =
      await this.infra.database.dailyCheckInSettings.findUniqueOrThrow({
        where: { id: 'default' },
      });
    return { enabled, rewardAmount: creditsString(rewardAmount), revision };
  }
  async saveCheckInSettings(req: AuthRequest, body: unknown): Promise<DailyCheckInSettingsView> {
    const data = parse(checkInSettingsSchema, body);
    await this.security.limit('billing-check-in-settings', req.identity.user.id, 20, 60);
    return this.run(async (tx) => {
      const actorId = await this.actor(tx, req, true);
      const updated = await tx.dailyCheckInSettings.updateMany({
        where: { id: 'default', revision: data.expectedRevision },
        data: {
          enabled: data.enabled,
          rewardAmount: parseCredits(data.rewardAmount),
          revision: { increment: 1 },
        },
      });
      if (updated.count !== 1) throw new ConflictException('签到设置已更新，请刷新后再保存');
      const view = {
        enabled: data.enabled,
        rewardAmount: data.rewardAmount,
        revision: data.expectedRevision + 1,
      };
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'billing.daily-check-in-settings',
          targetType: 'DailyCheckInSettings',
          targetId: 'default',
          detail: view,
        },
      });
      return view;
    });
  }
  async checkInRecords(query: unknown): Promise<BillingPageResult<AdminDailyCheckInRecord>> {
    const { page, pageSize, businessDate, username } = parse(checkInRecordQuerySchema, query);
    const where: Prisma.DailyCheckInWhereInput = {
      ...(businessDate ? { businessDate: new Date(businessDate) } : {}),
      ...(username ? { user: { username: username.toLowerCase() } } : {}),
    };
    const [records, total] = await this.infra.database.$transaction([
      this.infra.database.dailyCheckIn.findMany({
        where,
        include: {
          ...dailyCheckInGrantInclude,
          user: { select: { username: true } },
          period: { select: { planVersion: { select: { plan: { select: { name: true } } } } } },
        },
        orderBy: [{ businessDate: 'desc' }, { claimedAt: 'desc' }, { grantId: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.infra.database.dailyCheckIn.count({ where }),
    ]);
    return {
      items: records.map((row) => ({
        ...dailyCheckInReceipt(row),
        userId: row.userId,
        username: row.user.username,
        planName: row.period.planVersion.plan.name,
      })),
      total,
      page,
      pageSize,
    };
  }
  async create(req: AuthRequest, body: unknown) {
    const data = parse(
      z
        .object({
          planVersionId: uuidSchema,
          idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
          acceptBillingRules: z.literal(true),
        })
        .strict(),
      body,
    );
    await this.security.limit('billing-order', req.identity.user.id, 20, 900);
    const order = await this.run(async (tx) => {
      const userId = await this.actor(tx, req);
      await lockAccount(tx, userId);
      return createOrder(tx, userId, data.planVersionId, data.idempotencyKey, new Date());
    });
    return orderView(
      await this.infra.database.order.findUniqueOrThrow({
        where: { id: order.id },
        include: orderInclude,
      }),
    );
  }
  async payment(req: AuthRequest, id: string, body: unknown, refund = false) {
    const data = parse(
      z
        .object({
          reason: z.string().trim().min(2).max(300),
          amountMinor: positive,
        })
        .strict(),
      body,
    );
    await this.security.limit('billing-manual', req.identity.user.id, 20, 900);
    const order = await this.run(async (tx) => {
      const actorId = await this.actor(tx, req, true);
      const target = await tx.order.findUnique({ where: { id } });
      if (!target) throw new NotFoundException('订单不存在');
      if (target.amountMinor !== BigInt(data.amountMinor))
        throw new ConflictException('确认金额与订单金额不符');
      await lockAccount(tx, target.userId);
      return refund
        ? refundOrder(tx, id, actorId, data.reason, new Date())
        : confirmOrder(tx, id, actorId, data.reason, new Date());
    });
    return orderView(
      await this.infra.database.order.findUniqueOrThrow({
        where: { id: order.id },
        include: orderInclude,
      }),
    );
  }
}
