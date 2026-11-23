import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient, Session, User, WechatConfiguration } from '@prisma/client';
import { toDataURL } from 'qrcode';
import { z } from 'zod';
import type { Environment } from '../../config/src';
import { BillingError } from '../../billing/src/calendar';
import { lockAccount } from '../../billing/src/credits';
import { confirmOrder, synchronize } from '../../billing/src/subscriptions';
import { flagPromotionRefund, recordPromotionPayment } from '../../promotion/src/ledger';
import { encryptSecret, decryptSecret } from '../../security/src';
import { WechatClient, WechatError, WechatTransport, transactionSchema } from './wechat';

export type PaymentIdentity = { user: User; session: Session };
type Tx = Prisma.TransactionClient;
const delay = (ms: number) => new Date(Date.now() + ms);
export async function paymentActor(tx: Tx, identity: PaymentIdentity, admin = false) {
  await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR SHARE`;
  const session = await tx.session.findUnique({
    where: { id: identity.session.id },
    include: { user: true },
  });
  const policy = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
  if (
    !session ||
    session.userId !== identity.user.id ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    session.authPolicyVersion !== policy.authPolicyVersion ||
    session.user.status !== 'ACTIVE' ||
    session.user.passwordHash !== identity.user.passwordHash ||
    (admin && session.user.platformRole !== 'ADMIN')
  )
    throw new BillingError(403, '账号或会话已变化，请重新登录');
}
export class WechatEngine {
  constructor(
    readonly db: PrismaClient,
    readonly env: Environment,
    readonly transport: WechatTransport,
  ) {}
  client(configuration: WechatConfiguration) {
    return new WechatClient(configuration, this.env.CHANNEL_ENCRYPTION_KEY, this.transport);
  }
  async capability() {
    const settings = await this.db.wechatSettings.findUniqueOrThrow({ where: { id: 'default' } });
    return {
      wechat: { implemented: true, enabled: settings.enabled, mode: 'NATIVE' as const },
      manualConfirmation: true,
    };
  }
  async view(userId: string, orderId: string, includeCode = true) {
    const order = await this.db.order.findFirst({
      where: { id: orderId, userId },
      include: { wechatPayment: true },
    });
    if (!order) throw new BillingError(404, '订单不存在');
    const p = order.wechatPayment;
    const codeUrl =
      includeCode &&
      p?.encryptedCodeUrl &&
      ['NOTPAY', 'USERPAYING'].includes(p.status) &&
      order.status === 'PENDING' &&
      order.expiresAt > new Date()
        ? decryptSecret(p.encryptedCodeUrl, this.env.CHANNEL_ENCRYPTION_KEY, `wechat-code:${p.id}`)
        : null;
    return {
      orderId: order.id,
      orderNo: order.orderNo,
      amountMinor: order.amountMinor.toString(),
      expiresAt: order.expiresAt.toISOString(),
      orderStatus: order.status,
      paymentStatus: p?.status ?? null,
      fulfillment: p?.fulfillment ?? null,
      transactionId: p?.transactionId ?? null,
      successAt: p?.successAt?.toISOString() ?? null,
      lastCheckedAt: p?.lastCheckedAt?.toISOString() ?? null,
      lastError: p?.lastError ?? null,
      reviewReason: p?.reviewReason ?? null,
      qrDataUrl: codeUrl
        ? await toDataURL(codeUrl, { width: 280, margin: 2, errorCorrectionLevel: 'M' })
        : null,
    };
  }
  async start(identity: PaymentIdentity, orderId: string) {
    const prepared = await this.db.$transaction(
      async (tx) => {
        await paymentActor(tx, identity);
        await tx.$queryRaw`SELECT id FROM "WechatSettings" WHERE id = 'default' FOR SHARE`;
        const settings = await tx.wechatSettings.findUniqueOrThrow({
          where: { id: 'default' },
          include: { configuration: true },
        });
        await lockAccount(tx, identity.user.id);
        await synchronize(tx, identity.user.id, new Date());
        const order = await tx.order.findFirst({
          where: { id: orderId, userId: identity.user.id },
          include: { wechatPayment: true, planVersion: { include: { plan: true } } },
        });
        if (!order) throw new BillingError(404, '订单不存在');
        if (
          order.wechatPayment &&
          (order.wechatPayment.encryptedCodeUrl ||
            ['SUCCESS', 'REFUND', 'CLOSED', 'REVOKED', 'PAYERROR'].includes(
              order.wechatPayment.status,
            ) ||
            (order.wechatPayment.leaseExpiresAt && order.wechatPayment.leaseExpiresAt > new Date()))
        )
          return null;
        if (!settings.enabled || !settings.configuration)
          throw new BillingError(409, '微信支付尚未启用，请联系管理员');
        if (order.status !== 'PENDING' || order.expiresAt.getTime() - Date.now() < 90000)
          throw new BillingError(409, '订单已过期或距截止不足 90 秒，请重新申请');
        if (order.amountMinor > 2147483647n || order.currency !== 'CNY')
          throw new BillingError(400, '订单金额超出微信 Native 支付支持范围');
        const old = order.wechatPayment;
        const payment = old
          ? await tx.wechatPayment.update({
              where: { id: old.id },
              data: { leaseExpiresAt: delay(45000) },
            })
          : await tx.wechatPayment.create({
              data: {
                orderId,
                configurationId: settings.configuration.id,
                outTradeNo: randomUUID().replaceAll('-', ''),
                description: `智宿AI ${order.planVersion.plan.name}`.slice(0, 100),
                leaseExpiresAt: delay(45000),
              },
            });
        if (!old) {
          await tx.order.update({ where: { id: orderId }, data: { paymentProvider: 'WECHAT' } });
          await tx.auditLog.create({
            data: {
              actorId: identity.user.id,
              action: 'payment.native-start',
              targetType: 'Order',
              targetId: orderId,
              detail: {
                configurationId: payment.configurationId,
                amountMinor: order.amountMinor.toString(),
              },
            },
          });
        }
        return { payment, order, first: !old };
      },
      { timeout: 10000 },
    );
    if (!prepared) return this.view(identity.user.id, orderId);
    const { payment, order, first } = prepared;
    const configuration = await this.db.wechatConfiguration.findUniqueOrThrow({
      where: { id: payment.configurationId },
    });
    const client = this.client(configuration);
    try {
      if (!first) {
        try {
          const result = await client.json(
            'GET',
            this.queryPath(payment.outTradeNo, configuration.merchantId),
          );
          await this.apply(payment.id, result, 'QUERY');
          if (transactionSchema.parse(result).trade_state !== 'NOTPAY')
            return await this.view(identity.user.id, orderId);
        } catch (error) {
          if (!(error instanceof WechatError) || error.code !== 'ORDER_NOT_EXIST') throw error;
        }
      }
      const result = z
        .object({
          code_url: z
            .string()
            .max(512)
            .refine((v) => /^weixin:\/\/wxpay\/bizpayurl\?[^\s]+$/.test(v)),
        })
        .parse(
          await client.json('POST', '/v3/pay/transactions/native', {
            appid: configuration.appId,
            mchid: configuration.merchantId,
            description: payment.description,
            out_trade_no: payment.outTradeNo,
            notify_url: `${configuration.notifyUrl}/${configuration.id}`,
            time_expire:
              new Date(order.expiresAt.getTime() + 8 * 3600000).toISOString().slice(0, 19) +
              '+08:00',
            amount: { total: Number(order.amountMinor), currency: 'CNY' },
          }),
        );
      await this.db.wechatPayment.updateMany({
        where: { id: payment.id, status: { notIn: ['SUCCESS', 'REFUND', 'CLOSED'] } },
        data: {
          status: 'NOTPAY',
          encryptedCodeUrl: encryptSecret(
            result.code_url,
            this.env.CHANNEL_ENCRYPTION_KEY,
            `wechat-code:${payment.id}`,
          ),
          lastError: null,
          nextCheckAt: delay(15000),
        },
      });
    } catch (error) {
      await this.failure(payment.id, error);
    } finally {
      await this.db.wechatPayment.update({
        where: { id: payment.id },
        data: { leaseExpiresAt: null },
      });
    }
    return this.view(identity.user.id, orderId);
  }
  private queryPath(outTradeNo: string, merchantId: string) {
    return `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}?mchid=${merchantId}`;
  }
  private async failure(id: string, error: unknown) {
    const code =
      error instanceof WechatError
        ? error.code
        : error instanceof z.ZodError
          ? 'INVALID_RESPONSE'
          : 'PROCESSING_ERROR';
    await this.db.wechatPayment.updateMany({
      where: { id, status: { notIn: ['SUCCESS', 'REFUND', 'CLOSED', 'REVOKED'] } },
      data: { status: 'UNKNOWN', lastError: code, nextCheckAt: delay(60000) },
    });
  }
  async apply(paymentId: string, input: unknown, source: 'CALLBACK' | 'QUERY') {
    const parsed = transactionSchema.safeParse(input);
    if (!parsed.success) throw new WechatError('INVALID_TRANSACTION');
    const result = parsed.data;
    const total = result.amount?.total;
    const payerAmountMinor =
      result.amount?.payer_total === undefined ? undefined : BigInt(result.amount.payer_total);
    const target = await this.db.wechatPayment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { configuration: true, order: true },
    });
    if (
      result.mchid !== target.configuration.merchantId ||
      result.appid !== target.configuration.appId ||
      result.out_trade_no !== target.outTradeNo ||
      (total !== undefined && BigInt(total) !== target.order.amountMinor) ||
      (result.amount?.payer_total !== undefined &&
        total !== undefined &&
        result.amount.payer_total > total)
    )
      throw new WechatError('TRANSACTION_MISMATCH');
    const paid = ['SUCCESS', 'REFUND'].includes(result.trade_state);
    if (
      paid &&
      (!result.transaction_id ||
        !result.success_time ||
        result.trade_type !== 'NATIVE' ||
        total === undefined ||
        result.amount?.currency !== 'CNY')
    )
      throw new WechatError('INVALID_TRANSACTION');
    const successAt = result.success_time ? new Date(result.success_time) : null;
    if (successAt && successAt.getTime() > Date.now() + 300000)
      throw new WechatError('INVALID_TRANSACTION');
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR SHARE`;
        await lockAccount(tx, target.order.userId);
        const current = await tx.wechatPayment.findUniqueOrThrow({ where: { id: paymentId } });
        const checkedAt = new Date();
        const refunded = current.status === 'REFUND' || result.trade_state === 'REFUND';
        if (current.transactionId && result.transaction_id !== current.transactionId)
          throw new WechatError('TRANSACTION_MISMATCH');
        if (['SUCCESS', 'REFUND'].includes(current.status) && !paid) return;
        await tx.wechatPayment.update({
          where: { id: paymentId },
          data: {
            status: current.status === 'REFUND' ? 'REFUND' : result.trade_state,
            lastCheckedAt: checkedAt,
            lastError: null,
            nextCheckAt: delay(paid ? 86400000 : 60000),
            ...(paid
              ? { transactionId: result.transaction_id!, successAt: current.successAt ?? successAt }
              : {}),
          },
        });
        if (!paid) return;
        const eventId = `success:${result.transaction_id}`;
        const duplicate = await tx.paymentEvent.findUnique({
          where: { provider_eventId: { provider: 'WECHAT', eventId } },
        });
        if (duplicate && duplicate.orderId !== current.orderId)
          throw new WechatError('DUPLICATE_TRANSACTION');
        if (!duplicate)
          await tx.paymentEvent.create({
            data: {
              provider: 'WECHAT',
              eventId,
              orderId: current.orderId,
              payload: {
                outTradeNo: result.out_trade_no,
                transactionId: result.transaction_id!,
                amountMinor: total!.toString(),
                currency: 'CNY',
                successAt: successAt!.toISOString(),
                source,
              },
            },
          });
        if (current.fulfillment === 'FULFILLED') {
          if (!refunded || current.status !== 'REFUND') {
            await recordPromotionPayment(
              tx,
              current.orderId,
              checkedAt,
              'WECHAT',
              payerAmountMinor ?? null,
              source === 'QUERY',
            );
            if (refunded) await flagPromotionRefund(tx, current.orderId);
          }
          if (refunded)
            await tx.wechatPayment.update({
              where: { id: paymentId },
              data: { reviewReason: '微信发生退款，请核对退款记录与套餐权益' },
            });
          return;
        }
        if (refunded) {
          await tx.wechatPayment.update({
            where: { id: paymentId },
            data: { fulfillment: 'REVIEW', reviewReason: '微信订单已退款，不自动发放积分' },
          });
          return;
        }
        try {
          // confirmOrder 的全部业务拒绝发生在发放之前；收款凭据与正常开通同事务。
          await confirmOrder(tx, current.orderId, null, '微信 Native 已验签收款', checkedAt, {
            transactionId: result.transaction_id!,
            paidAt: successAt!,
            payerAmountMinor,
            queried: source === 'QUERY',
          });
          await tx.wechatPayment.update({
            where: { id: paymentId },
            data: { fulfillment: 'FULFILLED', reviewReason: null },
          });
        } catch (error) {
          if (!(error instanceof BillingError)) throw error;
          await tx.wechatPayment.update({
            where: { id: paymentId },
            data: { fulfillment: 'REVIEW', reviewReason: error.message },
          });
          await tx.auditLog.create({
            data: {
              action: 'payment.fulfillment-review',
              targetType: 'Order',
              targetId: current.orderId,
              detail: { reason: error.message, transactionId: result.transaction_id!, source },
            },
          });
        }
      },
      { timeout: 10000 },
    );
  }
  async notify(configurationId: string, headers: Record<string, string | undefined>, raw: Buffer) {
    const configuration = await this.db.wechatConfiguration.findUnique({
      where: { id: configurationId },
    });
    if (!configuration || !raw.length || raw.length > 100000)
      throw new WechatError('INVALID_NOTIFICATION');
    const trusted =
      headers['wechatpay-serial'] === configuration.verificationId
        ? configuration
        : await this.db.wechatConfiguration.findFirst({
            where: {
              merchantId: configuration.merchantId,
              verificationId: headers['wechatpay-serial'] ?? '',
            },
            orderBy: { createdAt: 'desc' },
          });
    if (!trusted) throw new WechatError('INVALID_SIGNATURE');
    const result = this.client(trusted).notification(headers, raw, [
      this.client(configuration).credentials.apiV3Key,
    ]);
    const parsed = transactionSchema.safeParse(result);
    if (!parsed.success || parsed.data.trade_state !== 'SUCCESS')
      throw new WechatError('INVALID_TRANSACTION');
    const payment = await this.db.wechatPayment.findFirst({
      where: { configurationId, outTradeNo: parsed.data.out_trade_no },
    });
    if (!payment) throw new WechatError('UNKNOWN_ORDER');
    await this.apply(payment.id, result, 'CALLBACK');
  }
  async refresh(paymentId: string, close = false) {
    const claimed = await this.db.wechatPayment.updateMany({
      where: {
        id: paymentId,
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: new Date() } }],
      },
      data: { leaseExpiresAt: delay(45000), nextCheckAt: delay(60000) },
    });
    if (!claimed.count) {
      if (close) throw new BillingError(409, '支付请求处理中，请稍后查询再取消');
      return;
    }
    const payment = await this.db.wechatPayment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { configuration: true, order: true },
    });
    try {
      const client = this.client(payment.configuration);
      const result = await client.json(
        'GET',
        this.queryPath(payment.outTradeNo, payment.configuration.merchantId),
      );
      await this.apply(payment.id, result, 'QUERY');
      const current = await this.db.wechatPayment.findUniqueOrThrow({ where: { id: payment.id } });
      if (
        (close || payment.order.expiresAt <= new Date()) &&
        ['NOTPAY', 'USERPAYING'].includes(current.status)
      ) {
        await client.json('POST', `/v3/pay/transactions/out-trade-no/${payment.outTradeNo}/close`, {
          mchid: payment.configuration.merchantId,
        });
        await this.db.wechatPayment.updateMany({
          where: { id: payment.id, status: { notIn: ['SUCCESS', 'REFUND'] } },
          data: { status: 'CLOSED', lastCheckedAt: new Date(), lastError: null },
        });
      }
    } catch (error) {
      await this.failure(payment.id, error);
      if (close) throw new BillingError(409, '暂未确认微信订单关闭，请查询原订单后重试');
    } finally {
      await this.db.wechatPayment.update({
        where: { id: payment.id },
        data: { leaseExpiresAt: null },
      });
    }
  }
  async query(identity: PaymentIdentity, orderId: string, admin = false) {
    const payment = await this.db.$transaction(async (tx) => {
      await paymentActor(tx, identity, admin);
      const order = await tx.order.findFirst({
        where: { id: orderId, ...(admin ? {} : { userId: identity.user.id }) },
        include: { wechatPayment: true },
      });
      if (!order) throw new BillingError(404, '订单不存在');
      return order;
    });
    if (payment.wechatPayment) await this.refresh(payment.wechatPayment.id);
    return this.view(payment.userId, orderId, !admin);
  }
  async cancel(identity: PaymentIdentity, orderId: string) {
    const order = await this.db.$transaction(async (tx) => {
      await paymentActor(tx, identity);
      await lockAccount(tx, identity.user.id);
      const found = await tx.order.findFirst({
        where: { id: orderId, userId: identity.user.id },
        include: { wechatPayment: true },
      });
      if (!found) throw new BillingError(404, '订单不存在');
      if (!found.wechatPayment) {
        if (found.status !== 'CANCELED' && found.status !== 'PENDING')
          throw new BillingError(409, '仅可取消待付款申请');
        await tx.order.update({ where: { id: orderId }, data: { status: 'CANCELED' } });
      }
      return found;
    });
    if (!order.wechatPayment) return { canceled: true };
    await this.refresh(order.wechatPayment.id, true);
    await this.db.$transaction(async (tx) => {
      await paymentActor(tx, identity);
      await lockAccount(tx, identity.user.id);
      const current = await tx.wechatPayment.findUniqueOrThrow({
        where: { id: order.wechatPayment!.id },
        include: { order: true },
      });
      if (
        current.status !== 'CLOSED' ||
        !['PENDING', 'CANCELED', 'EXPIRED'].includes(current.order.status)
      )
        throw new BillingError(409, '订单已支付或尚未确认关闭，请刷新状态');
      if (current.order.status === 'PENDING')
        await tx.order.update({ where: { id: orderId }, data: { status: 'CANCELED' } });
    });
    return { canceled: true };
  }
  async tick(limit = 20) {
    const payments = await this.db.wechatPayment.findMany({
      where: {
        nextCheckAt: { lte: new Date() },
        status: { in: ['CREATING', 'NOTPAY', 'USERPAYING', 'UNKNOWN'] },
      },
      orderBy: { nextCheckAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    for (const p of payments) await this.refresh(p.id);
    return payments.length;
  }
  async checkDuePromotions(now = new Date(), limit = 20) {
    const due = await this.db.promotionOrder.findMany({
      where: { nextCheckAt: { lte: now } },
      orderBy: [{ nextCheckAt: 'asc' }, { orderId: 'asc' }],
      take: limit,
      select: { orderId: true, order: { select: { wechatPayment: { select: { id: true } } } } },
    });
    for (const item of due) {
      if (!item.order.wechatPayment) continue;
      const claimed = await this.db.promotionOrder.updateMany({
        where: { orderId: item.orderId, nextCheckAt: { lte: now } },
        data: { nextCheckAt: new Date(now.getTime() + 300000) },
      });
      if (claimed.count) await this.refresh(item.order.wechatPayment.id);
    }
  }
}
