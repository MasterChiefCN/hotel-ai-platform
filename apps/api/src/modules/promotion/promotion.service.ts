import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { BillingError } from '../../../../../packages/billing/src/calendar';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import {
  PROMOTION_ENTRY_KINDS,
  type AdminPromotionOrder,
  type PromotionEntryKind,
  type PromotionPoster,
  type PromotionRules,
  type PromotionSummary,
} from '../../../../../packages/contracts/src/promotion';
import {
  currentPromotionRule,
  lockPromotionOrder,
  postPromotionEntry,
  recordPromotionRefund,
} from '../../../../../packages/promotion/src/ledger';
import {
  activePromotionCode,
  PROMOTION_COOKIE,
  PROMOTION_COOKIE_MS,
  readPromotionCode,
  signPromotionCode,
} from '../../../../../packages/promotion/src/referral';
import { renderPromotionPoster } from '../../../../../packages/promotion/src/poster';
import { randomToken } from '../../../../../packages/security/src';
import { paymentActor } from '../../../../../packages/payments/src/engine';
import { cookie, SecurityService, type AuthRequest } from '../identity/security.service';
import { PaymentsService } from '../payments/payments.service';
import { commaEnumFilter, parse, uuid, usernameSchema } from '../validation';

const pageSize = 20;
const pageSchema = z.coerce.number().int().min(1).max(100000).default(1);
const summaryQuerySchema = z.object({
  page: pageSchema,
  kind: commaEnumFilter(PROMOTION_ENTRY_KINDS, '流水类型参数无效'),
});
const reason = z.string().trim().min(2).max(500);
const basisPoints = z.number().int().min(0).max(10000);
const money = z.number().int().min(0).max(2147483647);
const refundSchema = z.object({
  refund_id: z.string().regex(/^\d{1,64}$/),
  out_refund_no: z.string(),
  transaction_id: z.string(),
  out_trade_no: z.string(),
  status: z.literal('SUCCESS'),
  amount: z.object({
    total: money,
    refund: money,
    payer_total: money,
    payer_refund: money,
    currency: z.literal('CNY'),
  }),
});

@Injectable()
export class PromotionService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
  ) {}

  async capture(req: Request, res: Response, code: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return;
    const db = this.infra.database;
    if (!(await currentPromotionRule(db)).enabled) return;
    const key = this.infra.env.CHANNEL_ENCRYPTION_KEY;
    const previous = readPromotionCode(cookie(req, PROMOTION_COOKIE), key);
    if (previous && (await activePromotionCode(db, previous))) return;
    if (!(await activePromotionCode(db, code))) return;
    res.cookie(PROMOTION_COOKIE, signPromotionCode(code, key), {
      ...this.security.cookieOptions(req),
      maxAge: PROMOTION_COOKIE_MS,
    });
  }

  private shareLink(code: string) {
    return new URL(`/api/v1/promotion/r/${code}`, this.infra.env.WEB_ORIGIN).toString();
  }

  async poster(req: AuthRequest): Promise<PromotionPoster> {
    const userId = req.identity.user.id;
    await this.security.limit('promotion-poster', userId, 12, 60);
    const db = this.infra.database;
    if (!(await currentPromotionRule(db)).enabled) throw new BillingError(409, '推广活动暂未开放');
    await db.promotionCode.createMany({
      data: { userId, code: randomToken() },
      skipDuplicates: true,
    });
    const { code } = await db.promotionCode.findUniqueOrThrow({ where: { userId } });
    const url = this.shareLink(code);
    const png = await renderPromotionPoster(url);
    return { url, png: `data:image/png;base64,${png.toString('base64')}` };
  }

  async summary(
    userId: string,
    input: unknown,
    options: { includeShareUrl?: boolean } = {},
  ): Promise<PromotionSummary> {
    const raw = typeof input === 'object' && input !== null ? input : { page: input };
    const { page, kind } = parse(summaryQuerySchema, raw);
    const db = this.infra.database;
    if (options.includeShareUrl) {
      const [currentRule, existingCode] = await Promise.all([
        currentPromotionRule(db),
        db.promotionCode.findUnique({ where: { userId }, select: { code: true } }),
      ]);
      if (currentRule.enabled && !existingCode) {
        await db.promotionCode.createMany({
          data: { userId, code: randomToken() },
          skipDuplicates: true,
        });
      }
    }
    const paid = { orders: { some: { status: 'PAID' } } };
    const entryWhere: Prisma.PromotionLedgerWhereInput = kind
      ? { userId, kind: { in: kind } }
      : { userId };
    const [
      rule,
      account,
      codeRow,
      direct,
      directPaid,
      indirect,
      indirectPaid,
      pending,
      entries,
      total,
    ] = await db.$transaction(
      [
        currentPromotionRule(db),
        db.promotionAccount.findUnique({ where: { userId } }),
        db.promotionCode.findUnique({ where: { userId }, select: { code: true } }),
        db.promotionReferral.count({ where: { directId: userId } }),
        db.promotionReferral.count({ where: { directId: userId, buyer: paid } }),
        db.promotionReferral.count({ where: { indirectId: userId } }),
        db.promotionReferral.count({ where: { indirectId: userId, buyer: paid } }),
        db.$queryRaw<{ amount: string }[]>`
          SELECT COALESCE(SUM(FLOOR((o."paidMinor" - o."refundedMinor")::numeric * r."rateBps" / 10000)), 0)::text AS amount
          FROM "PromotionReward" r JOIN "PromotionOrder" o ON o."orderId" = r."orderId"
          WHERE r."userId" = ${userId}::uuid AND o."settledAt" IS NULL AND o."paidMinor" IS NOT NULL`,
        db.promotionLedger.findMany({
          where: entryWhere,
          include: {
            reward: { select: { order: { select: { order: { select: { orderNo: true } } } } } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.promotionLedger.count({ where: entryWhere }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      enabled: rule.enabled,
      rules: {
        directBps: rule.directBps,
        indirectBps: rule.indirectBps,
        holdHours: rule.holdHours,
      },
      shareUrl:
        options.includeShareUrl && rule.enabled && codeRow ? this.shareLink(codeRow.code) : null,
      balance: creditsString(account?.balance ?? 0n),
      pending: creditsString(BigInt(pending[0]?.amount ?? '0')),
      direct: { registered: direct, paid: directPaid },
      indirect: { registered: indirect, paid: indirectPaid },
      entries: entries.map((entry) => ({
        id: entry.id,
        kind: entry.kind as PromotionEntryKind,
        delta: creditsString(entry.delta),
        level: entry.level,
        reason: entry.reason,
        orderRef: entry.reward?.order.order.orderNo.slice(-8) ?? null,
        createdAt: entry.createdAt.toISOString(),
      })),
      total,
    };
  }

  async settings(): Promise<PromotionRules> {
    return currentPromotionRule(this.infra.database);
  }

  async account(input: unknown): Promise<PromotionSummary & { username: string }> {
    const data = parse(z.object({ username: usernameSchema, page: pageSchema }), input);
    const user = await this.infra.database.user.findUnique({
      where: { username: data.username },
      select: { id: true, username: true },
    });
    if (!user) throw new BillingError(404, '用户不存在');
    return {
      ...(await this.summary(user.id, { page: data.page }, { includeShareUrl: false })),
      username: user.username,
    };
  }

  async save(req: AuthRequest, input: unknown): Promise<PromotionRules> {
    const patch = parse(
      z
        .object({
          revision: z.number().int().min(0),
          enabled: z.boolean(),
          directBps: basisPoints,
          indirectBps: basisPoints,
          manualEnabled: z.boolean(),
          holdHours: z.number().int().min(0).max(720),
        })
        .strict()
        .refine((r) => r.directBps + r.indirectBps <= 10000, '两级奖励比例之和不能超过 100%'),
      input,
    );
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      await tx.$queryRaw`SELECT revision FROM "PromotionRule" WHERE revision = 0 FOR UPDATE`;
      const current = await currentPromotionRule(tx);
      if (current.revision !== patch.revision)
        throw new BillingError(409, '推广配置已变化，请刷新后重试');
      const updated = await tx.promotionRule.create({
        data: { ...patch, revision: current.revision + 1 },
      });
      await this.audit(
        tx,
        req,
        'promotion.rule-published',
        'PromotionRule',
        String(updated.revision),
        patch,
      );
      return updated;
    });
  }

  async orders(input: unknown): Promise<{ items: AdminPromotionOrder[]; total: number }> {
    const query = parse(
      z.object({
        page: pageSchema,
        search: z.string().trim().max(100).optional(),
        review: z.enum(['true', 'false']).optional(),
      }),
      input,
    );
    const where: Prisma.PromotionOrderWhereInput = {
      settleAfter: { not: null },
      ...(query.review === 'true'
        ? { OR: [{ reviewReason: { not: null } }, { paused: true }] }
        : {}),
      ...(query.search
        ? {
            order: {
              OR: [
                { orderNo: { contains: query.search, mode: 'insensitive' } },
                { user: { username: { contains: query.search.toLowerCase() } } },
              ],
            },
          }
        : {}),
    };
    const db = this.infra.database;
    const [orders, total] = await db.$transaction([
      db.promotionOrder.findMany({
        where,
        include: {
          order: { select: { orderNo: true, user: { select: { username: true } } } },
          rewards: { orderBy: { level: 'asc' }, include: { user: { select: { username: true } } } },
        },
        orderBy: [{ settleAfter: 'desc' }, { orderId: 'desc' }],
        skip: (query.page - 1) * pageSize,
        take: pageSize,
      }),
      db.promotionOrder.count({ where }),
    ]);
    return {
      total,
      items: orders.map((order) => ({
        orderId: order.orderId,
        orderNo: order.order.orderNo,
        buyer: order.order.user.username,
        channel: order.channel!,
        ruleRevision: order.ruleRevision,
        paidMinor: order.paidMinor?.toString() ?? null,
        refundedMinor: order.refundedMinor.toString(),
        settleAfter: order.settleAfter!.toISOString(),
        settledAt: order.settledAt?.toISOString() ?? null,
        reviewReason: order.reviewReason,
        paused: order.paused,
        rewards: order.rewards.map((reward) => ({
          userId: reward.userId,
          username: reward.user.username,
          level: reward.level,
          rateBps: reward.rateBps,
          credited: creditsString(reward.credited),
        })),
      })),
    };
  }

  async hold(req: AuthRequest, id: string, input: unknown) {
    const orderId = uuid(id);
    const patch = parse(z.object({ paused: z.boolean(), reason }).strict(), input);
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      const order = await lockPromotionOrder(tx, orderId);
      if (!order?.settleAfter) throw new BillingError(404, '推广订单不存在');
      if (order.settledAt) throw new BillingError(409, '已到账的奖励不能暂停');
      if (order.paused === patch.paused) return { message: '推广奖励状态已更新' };
      await tx.promotionOrder.update({ where: { orderId }, data: { paused: patch.paused } });
      await this.audit(tx, req, 'promotion.hold', 'Order', orderId, patch);
      return { message: patch.paused ? '已暂停奖励' : '已恢复奖励结算' };
    });
  }

  async refund(req: AuthRequest, id: string, input: unknown) {
    const orderId = uuid(id);
    const data = parse(
      z
        .object({
          refundNo: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9_*-]{1,64}$/),
          completeReview: z.boolean(),
        })
        .strict(),
      input,
    );
    const db = this.infra.database;
    await this.security.limit('promotion-refund-verify', req.identity.user.id, 30, 3600);
    const payment = await db.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      const found = await tx.wechatPayment.findUnique({
        where: { orderId },
        include: { configuration: true, order: { include: { promotion: true } } },
      });
      if (!found?.transactionId || found.order.promotion?.channel !== 'WECHAT')
        throw new BillingError(404, '没有可核对的微信推广订单');
      return found;
    });
    let result: z.infer<typeof refundSchema>;
    try {
      const response = await this.payments.engine
        .client(payment.configuration)
        .json('GET', `/v3/refund/domestic/refunds/${encodeURIComponent(data.refundNo)}`);
      result = refundSchema.parse(response);
    } catch {
      throw new BillingError(409, '未取得已验签的成功退款，请核对退款单号和退款状态');
    }
    if (
      result.out_refund_no !== data.refundNo ||
      result.out_trade_no !== payment.outTradeNo ||
      result.transaction_id !== payment.transactionId ||
      BigInt(result.amount.total) !== payment.order.amountMinor ||
      result.amount.payer_total > result.amount.total ||
      result.amount.refund > result.amount.total ||
      result.amount.payer_refund > result.amount.refund
    )
      throw new BillingError(409, '微信退款单与原订单不匹配');
    return db.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      const changed = await recordPromotionRefund(tx, orderId, {
        key: `wechat:${result.refund_id}`,
        amountMinor: BigInt(result.amount.payer_refund),
        paidMinor: BigInt(result.amount.payer_total),
      });
      const cleared = data.completeReview
        ? await tx.promotionOrder.updateMany({
            where: { orderId, reviewReason: { not: null } },
            data: { reviewReason: null, nextCheckAt: null },
          })
        : { count: 0 };
      if (changed || cleared.count)
        await this.audit(tx, req, 'promotion.verified-refund', 'Order', orderId, {
          refundId: result.refund_id,
          refundedMinor: result.amount.payer_refund,
          completeReview: data.completeReview,
        });
      return { message: changed ? '退款已核实并记账' : '该退款已核实' };
    });
  }

  async adjust(req: AuthRequest, input: unknown) {
    const data = parse(
      z
        .object({
          username: usernameSchema,
          amount: z.string().regex(/^(0|[1-9][0-9]{0,16})(\.[0-9]{1,2})?$/),
          reason,
          requestId: z.string().regex(/^[0-9a-f]{32}$/),
        })
        .strict(),
      input,
    );
    let amount: bigint;
    try {
      amount = parseCredits(data.amount);
    } catch {
      throw new BillingError(400, '积分金额超出范围');
    }
    if (amount <= 0n) throw new BillingError(400, '扣减积分须大于零');
    await this.security.limit('promotion-adjust', req.identity.user.id, 30, 3600);
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      const user = await tx.user.findUnique({
        where: { username: data.username },
        select: { id: true },
      });
      if (!user) throw new BillingError(404, '用户不存在');
      const operationKey = `promotion:adjust:${req.identity.user.id}:${data.requestId}`;
      const changed = await postPromotionEntry(tx, {
        userId: user.id,
        kind: 'ADJUST',
        operationKey,
        delta: -amount,
        reason: data.reason,
      });
      if (changed)
        await this.audit(tx, req, 'promotion.adjust', 'User', user.id, {
          requestId: data.requestId,
          delta: creditsString(-amount),
          reason: data.reason,
        });
      else {
        const entry = await tx.promotionLedger.findUniqueOrThrow({ where: { operationKey } });
        if (entry.userId !== user.id || entry.delta !== -amount || entry.reason !== data.reason)
          throw new BillingError(409, '扣减请求标识已用于不同的操作');
      }
      const account = await tx.promotionAccount.findUniqueOrThrow({ where: { userId: user.id } });
      return { balance: creditsString(account.balance) };
    });
  }

  private audit(
    tx: Prisma.TransactionClient,
    req: AuthRequest,
    action: string,
    targetType: string,
    targetId: string,
    detail: Prisma.InputJsonObject,
  ) {
    return tx.auditLog.create({
      data: { actorId: req.identity.user.id, action, targetType, targetId, detail },
    });
  }
}
