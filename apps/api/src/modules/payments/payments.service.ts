import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { InfrastructureService } from '../../infrastructure.service';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { parse } from '../validation';
import { encryptSecret, verifyPassword } from '../../../../../packages/security/src';
import { BillingError } from '../../../../../packages/billing/src/calendar';
import { normalizeBaseUrl } from '../../../../../packages/providers/src/transport';
import { WechatEngine, paymentActor } from '../../../../../packages/payments/src/engine';
import {
  billDateWindow,
  WechatReconciler,
} from '../../../../../packages/payments/src/reconciliation';
import {
  configurationSchema,
  credentialsSchema,
  validateKeys,
  WechatError,
  WechatTransport,
} from '../../../../../packages/payments/src/wechat';

const proof = z.object({ currentPassword: z.string().min(1).max(128) });
const revisionProof = proof.extend({ revision: z.number().int().positive() }).strict();
const pageSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1) });
@Injectable()
export class PaymentsService {
  readonly engine: WechatEngine;
  readonly reconciler: WechatReconciler;
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(WechatTransport) transport: WechatTransport,
  ) {
    this.engine = new WechatEngine(infra.database, infra.env, transport);
    this.reconciler = new WechatReconciler(infra.database, this.engine);
  }
  async password(req: AuthRequest, input: unknown) {
    const data = parse(proof.passthrough(), input);
    await this.security.limit('payment-sensitive', req.identity.user.id, 20, 3600);
    if (!(await verifyPassword(req.identity.user.passwordHash, data.currentPassword)))
      throw new BadRequestException('当前管理员密码错误');
  }
  async settings() {
    const s = await this.infra.database.wechatSettings.findUniqueOrThrow({
      where: { id: 'default' },
      include: { configuration: true },
    });
    const c = s.configuration;
    return {
      enabled: s.enabled,
      revision: s.revision,
      testedAt: s.testedAt,
      hasCredentials: Boolean(c),
      configuration: c
        ? {
            id: c.id,
            merchantId: c.merchantId,
            appId: c.appId,
            merchantSerial: c.merchantSerial,
            verificationId: c.verificationId,
            notifyUrl: c.notifyUrl,
            effectiveNotifyUrl: `${c.notifyUrl}/${c.id}`,
            createdAt: c.createdAt,
          }
        : null,
    };
  }
  private async lock(tx: Prisma.TransactionClient, req: AuthRequest, revision: number) {
    await paymentActor(tx, req.identity, true);
    await tx.$queryRaw`SELECT id FROM "WechatSettings" WHERE id = 'default' FOR UPDATE`;
    const settings = await tx.wechatSettings.findUniqueOrThrow({ where: { id: 'default' } });
    if (settings.revision !== revision)
      throw new BillingError(409, '微信支付配置已变化，请刷新后重试');
    return settings;
  }
  async save(req: AuthRequest, input: unknown) {
    const data = parse(
      revisionProof
        .extend({
          enabled: z.boolean(),
          configuration: configurationSchema.optional(),
          credentials: credentialsSchema.optional(),
        })
        .strict(),
      input,
    );
    await this.password(req, data);
    if (Boolean(data.configuration) !== Boolean(data.credentials))
      throw new BadRequestException('修改配置时须同时提供完整商户字段和密钥');
    if (data.configuration && data.credentials) {
      try {
        normalizeBaseUrl(data.configuration.notifyUrl);
        validateKeys(data.credentials, data.configuration.verificationId);
      } catch {
        throw new BadRequestException('回调地址或 RSA2048 密钥材料无效，请核对配置');
      }
    }
    await this.infra.database.$transaction(async (tx) => {
      const old = await this.lock(tx, req, data.revision);
      if (old.enabled && data.configuration)
        throw new BadRequestException('请先停用微信支付，再修改配置；历史订单仍可查单与回调');
      let configurationId = old.configurationId;
      if (data.configuration && data.credentials) {
        const id = randomUUID();
        await tx.wechatConfiguration.create({
          data: {
            id,
            ...data.configuration,
            encryptedCredentials: encryptSecret(
              JSON.stringify(data.credentials),
              this.infra.env.CHANNEL_ENCRYPTION_KEY,
              `wechat:${id}`,
            ),
          },
        });
        configurationId = id;
      }
      if (data.enabled && (!configurationId || data.configuration || !old.testedAt))
        throw new BadRequestException('请先保存配置并检查商户连接，再启用支付');
      await tx.wechatSettings.update({
        where: { id: 'default' },
        data: {
          enabled: data.enabled,
          configurationId,
          revision: { increment: 1 },
          ...(data.configuration ? { testedAt: null } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'payment.settings-change',
          targetType: 'WechatSettings',
          targetId: 'default',
          detail: {
            enabled: data.enabled,
            configurationId,
            credentialsChanged: Boolean(data.credentials),
          },
        },
      });
    });
    return this.settings();
  }
  async test(req: AuthRequest, input: unknown) {
    const data = parse(revisionProof, input);
    await this.password(req, data);
    const settings = await this.infra.database.$transaction(async (tx) => {
      const s = await this.lock(tx, req, data.revision);
      if (!s.configurationId) throw new BadRequestException('请先保存商户配置');
      return {
        ...s,
        configuration: await tx.wechatConfiguration.findUniqueOrThrow({
          where: { id: s.configurationId },
        }),
      };
    });
    let responseVerified = true;
    try {
      await this.engine
        .client(settings.configuration)
        .json(
          'GET',
          `/v3/pay/transactions/out-trade-no/TEST${randomUUID().replaceAll('-', '').slice(0, 28)}?mchid=${settings.configuration.merchantId}`,
        );
    } catch (error) {
      if (!(error instanceof WechatError) || error.code !== 'ORDER_NOT_EXIST')
        throw new BillingError(
          502,
          `微信商户连接检查失败：${error instanceof WechatError ? error.code : 'CONNECTION_ERROR'}`,
        );
      responseVerified = error.verified;
    }
    await this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, req, data.revision);
      await tx.wechatSettings.update({
        where: { id: 'default' },
        data: { testedAt: new Date(), revision: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'payment.connection-test',
          targetType: 'WechatConfiguration',
          targetId: settings.configuration.id,
          detail: { responseVerified, noPaymentCreated: true },
        },
      });
    });
    return {
      ...(await this.settings()),
      responseVerified,
      message: responseVerified
        ? '商户签名和应答验签通过；未创建支付订单'
        : '商户查单鉴权通过；查无订单的错误应答没有签名，支付公钥将在成功应答和回调中验证',
    };
  }
  async start(req: AuthRequest, orderId: string) {
    await this.security.limit('payment-create', req.identity.user.id, 60, 3600);
    return this.engine.start(req.identity, orderId);
  }
  async query(req: AuthRequest, orderId: string, admin = false) {
    await this.security.limit('payment-query', req.identity.user.id, 300, 3600);
    return this.engine.query(req.identity, orderId, admin);
  }
  async createReconciliation(req: AuthRequest, input: unknown) {
    const data = parse(
      proof
        .extend({
          billDate: z.string(),
          configurationId: z.string().uuid().optional(),
          idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
        })
        .strict(),
      input,
    );
    await this.password(req, data);
    try {
      billDateWindow(data.billDate);
    } catch {
      throw new BadRequestException('账单日期须为北京时间过去 90 天内的日期，不能选择今天或未来');
    }
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      await tx.$queryRaw`SELECT id FROM "WechatSettings" WHERE id = 'default' FOR UPDATE`;
      const s = await tx.wechatSettings.findUniqueOrThrow({ where: { id: 'default' } });
      const configurationId = data.configurationId ?? s.configurationId;
      if (
        !configurationId ||
        !(await tx.wechatConfiguration.findUnique({ where: { id: configurationId } }))
      )
        throw new BadRequestException('请先配置微信支付商户');
      const old = await tx.wechatReconciliation.findUnique({
        where: { idempotencyKey: data.idempotencyKey },
      });
      if (old) {
        if (
          old.createdBy !== req.identity.user.id ||
          old.configurationId !== configurationId ||
          old.billDate.toISOString().slice(0, 10) !== data.billDate
        )
          throw new BillingError(409, '对账标识对应的参数不同');
        return { id: old.id, status: old.status };
      }
      if (
        (await tx.wechatReconciliation.count({
          where: { status: { in: ['PENDING', 'RUNNING'] } },
        })) >= 3
      )
        throw new BillingError(409, '已有对账任务执行中，请稍后重试');
      const created = await tx.wechatReconciliation.create({
        data: {
          configurationId,
          billDate: new Date(`${data.billDate}T00:00:00Z`),
          idempotencyKey: data.idempotencyKey,
          createdBy: req.identity.user.id,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'payment.reconciliation-start',
          targetType: 'WechatReconciliation',
          targetId: created.id,
          detail: { configurationId, billDate: data.billDate },
        },
      });
      return { id: created.id, status: created.status };
    });
  }
  async configurations() {
    return this.infra.database.wechatConfiguration.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, merchantId: true, appId: true, createdAt: true },
    });
  }
  async reconciliations(input: unknown) {
    const { page } = parse(pageSchema, input);
    const [items, total] = await Promise.all([
      this.infra.database.wechatReconciliation.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 20,
        take: 20,
        select: {
          id: true,
          configurationId: true,
          billDate: true,
          status: true,
          totals: true,
          errorCode: true,
          fileHash: true,
          createdAt: true,
          completedAt: true,
        },
      }),
      this.infra.database.wechatReconciliation.count(),
    ]);
    return { items, total, page };
  }
  async reconciliation(id: string, input: unknown) {
    const { page } = parse(pageSchema, input);
    const run = await this.infra.database.wechatReconciliation.findUnique({ where: { id } });
    if (!run) throw new BillingError(404, '对账任务不存在');
    const differences = Array.isArray(run.differences) ? run.differences : [];
    return {
      id: run.id,
      status: run.status,
      totals: run.totals,
      errorCode: run.errorCode,
      fileHash: run.fileHash,
      items: differences.slice((page - 1) * 20, page * 20),
      total: differences.length,
      page,
    };
  }
}
