import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type PromotionRedemption } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { BillingError } from '../../../../../packages/billing/src/calendar';
import {
  CREDIT_PATTERN,
  creditsString,
  parseCredits,
} from '../../../../../packages/contracts/src/credits';
import {
  PROMOTION_REDEMPTION_STATUSES,
  redemptionStatusLabels,
  type AdminPromotionRedemption,
  type PromotionProduct,
  type PromotionRedemption as RedemptionView,
} from '../../../../../packages/contracts/src/promotion';
import { digest, prepareUpload } from '../../../../../packages/materials/src/images';
import { paymentActor } from '../../../../../packages/payments/src/engine';
import {
  lockPromotionAccount,
  postPromotionEntry,
} from '../../../../../packages/promotion/src/ledger';
import { PromotionProductImages } from '../../../../../packages/promotion/src/product-images';
import { decryptSecret, encryptSecret } from '../../../../../packages/security/src';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { commaEnumFilter, parse } from '../validation';

const pageSize = 20;
const pageInput = z.coerce.number().int().min(1).max(100000).default(1);
const historyQuerySchema = z.object({
  page: pageInput,
  status: commaEnumFilter(PROMOTION_REDEMPTION_STATUSES, '兑换状态参数无效'),
});
const revision = z.number().int().min(1).max(2147483647);
const decimal = z.string().trim().regex(CREDIT_PATTERN, '请输入最多两位小数的正数');
const reason = z.string().trim().min(2).max(500);
const productInput = z
  .object({
    id: z.uuid(),
    revision: revision.or(z.literal(0)),
    name: z.string().trim().min(1).max(100),
    pointCost: decimal,
    cashAmount: decimal,
    active: z.boolean(),
  })
  .strict();
const redemptionInput = z
  .object({
    productId: z.uuid(),
    productRevision: revision,
    requestId: z.string().regex(/^[0-9a-f]{32}$/),
    alipayAccount: z
      .string()
      .trim()
      .regex(/^[^\s\p{C}]{3,128}$/u, '请输入有效的支付宝收款账号'),
  })
  .strict();
const actionInput = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['approve', 'claim']), revision }).strict(),
  z.object({ action: z.enum(['reject', 'release', 'close']), revision, reason }).strict(),
  z
    .object({
      action: z.literal('confirm'),
      revision,
      transactionNo: z
        .string()
        .trim()
        .regex(/^\d{8,64}$/, '请输入支付宝交易流水号'),
      paidAmount: decimal,
    })
    .strict(),
]);

const productSelect = {
  id: true,
  name: true,
  pointCost: true,
  cashMinor: true,
  active: true,
  revision: true,
} satisfies Prisma.PromotionProductSelect;
const productReplaySelect = {
  ...productSelect,
  image: true,
  imageFile: { select: { sha256: true } },
} satisfies Prisma.PromotionProductSelect;
const redemptionSelect = {
  id: true,
  productName: true,
  pointCost: true,
  cashMinor: true,
  status: true,
  reason: true,
  maskedAccount: true,
  createdAt: true,
  paidAt: true,
} satisfies Prisma.PromotionRedemptionSelect;
const adminSelect = {
  ...redemptionSelect,
  revision: true,
  claimedAt: true,
  claimedBy: true,
  transactionNo: true,
  account: { select: { balance: true, user: { select: { username: true } } } },
} satisfies Prisma.PromotionRedemptionSelect;

type Tx = Prisma.TransactionClient;
type AdminRow = Prisma.PromotionRedemptionGetPayload<{ select: typeof adminSelect }>;

function productView(
  row: Prisma.PromotionProductGetPayload<{ select: typeof productSelect }>,
): PromotionProduct {
  const { id, name, active, revision, cashMinor, pointCost } = row;
  return {
    id,
    name,
    active,
    revision,
    pointCost: creditsString(pointCost),
    cashAmount: creditsString(BigInt(cashMinor)),
  };
}

function redemptionView(
  row: Prisma.PromotionRedemptionGetPayload<{ select: typeof redemptionSelect }>,
): RedemptionView {
  return {
    id: row.id,
    productName: row.productName,
    pointCost: creditsString(row.pointCost),
    cashAmount: creditsString(BigInt(row.cashMinor)),
    maskedAccount: row.maskedAccount,
    status: row.status,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    paidAt: row.paidAt?.toISOString() ?? null,
  };
}

function adminView(
  row: AdminRow,
  actorId: string,
  formerClaimantInactive = false,
): AdminPromotionRedemption {
  const ownsClaim = row.claimedBy === actorId;
  return {
    ...redemptionView(row),
    username: row.account.user.username,
    balance: creditsString(row.account.balance),
    revision: row.revision,
    claimedAt: row.claimedAt?.toISOString() ?? null,
    canProcess: row.status === 'PROCESSING' && (ownsClaim || formerClaimantInactive),
    canReveal: row.status === 'PROCESSING' && ownsClaim,
    transactionNo: row.transactionNo,
  };
}

function amount(value: string, label: string, max?: bigint) {
  let units: bigint;
  try {
    units = parseCredits(value);
  } catch {
    throw new BillingError(400, label + '超出范围');
  }
  if (units <= 0n || (max && units > max)) throw new BillingError(400, label + '超出范围');
  return units;
}

function audit(
  tx: Tx,
  actorId: string,
  action: string,
  id: string,
  detail: Prisma.InputJsonObject,
  targetType = 'PromotionRedemption',
) {
  return tx.auditLog.create({ data: { actorId, action, targetType, targetId: id, detail } });
}

function changed() {
  return new BillingError(409, '记录已变化，请刷新后重试');
}

function replayProduct(
  row: Prisma.PromotionProductGetPayload<{ select: typeof productReplaySelect }>,
  values: Pick<typeof row, 'name' | 'active' | 'pointCost' | 'cashMinor'>,
  sha256: string,
) {
  const savedHash = row.imageFile?.sha256 ?? (row.image && digest(Buffer.from(row.image)));
  if (
    row.revision !== 1 ||
    row.name !== values.name ||
    row.pointCost !== values.pointCost ||
    row.cashMinor !== values.cashMinor ||
    row.active !== values.active ||
    sha256 !== savedHash
  )
    throw changed();
  return productView(row);
}

@Injectable()
export class PromotionMallService {
  private readonly images: PromotionProductImages;

  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {
    this.images = new PromotionProductImages(infra.database, infra.storage);
  }

  async products(input: unknown, platform = false) {
    const page = parse(pageInput, input);
    const db = this.infra.database;
    const where = platform ? {} : { active: true };
    const [rows, total] = await db.$transaction(
      [
        db.promotionProduct.findMany({
          where,
          select: productSelect,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.promotionProduct.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items: rows.map(productView), total };
  }

  async image(id: string, platform = false) {
    const products = this.infra.database.promotionProduct;
    const where = { id, ...(platform ? {} : { active: true }) };
    const row = await products.findFirst({
      where,
      select: { image: true, imageFile: true },
    });
    if (row?.image) return Buffer.from(row.image);
    if (!row?.imageFile) throw new BillingError(404, '商品图片不存在或商品已下架');
    const bytes = await this.images.read(row.imageFile).catch(() => {
      throw new BillingError(404, '商品图片无法读取');
    });
    if (
      !platform &&
      !(await products.count({ where: { ...where, imageFileId: row.imageFile.id } }))
    )
      throw new BillingError(404, '商品图片不存在或商品已下架');
    return bytes;
  }

  async saveProduct(req: AuthRequest, metadata: unknown, bytes?: Buffer) {
    let input: unknown;
    try {
      input = typeof metadata === 'string' ? JSON.parse(metadata) : null;
    } catch {
      throw new BillingError(400, '商品信息格式无效');
    }
    const data = parse(productInput, input);
    if (data.revision === 0 && !bytes) throw new BillingError(400, '请上传商品图');
    const values = {
      name: data.name,
      pointCost: amount(data.pointCost, '兑换积分'),
      cashMinor: Number(amount(data.cashAmount, '现金金额', 2147483647n)),
      active: data.active,
    };
    const database = this.infra.database;
    let staged: Awaited<ReturnType<PromotionProductImages['stage']>> | undefined;
    if (bytes) {
      const image = (await prepareUpload(bytes)).thumbnail;
      const existing = await database.$transaction(async (tx) => {
        await paymentActor(tx, req.identity, true);
        if (data.revision === 0)
          return tx.promotionProduct.findUnique({
            where: { id: data.id },
            select: productReplaySelect,
          });
      });
      if (existing) return replayProduct(existing, values, digest(image));
      staged = await this.images.stage(image).catch(() => {
        throw new BillingError(503, '商品图片保存失败，请重试');
      });
    }
    return database
      .$transaction(async (tx) => {
        await paymentActor(tx, req.identity, true);
        const actorId = req.identity.user.id;
        if (data.revision === 0 && staged) {
          const created = await tx.promotionProduct.createMany({
            data: { id: data.id, ...values, imageFileId: staged.id },
            skipDuplicates: true,
          });
          const row = await tx.promotionProduct.findUniqueOrThrow({
            where: { id: data.id },
            select: productReplaySelect,
          });
          if (!created.count) {
            const result = replayProduct(row, values, staged.sha256);
            await this.images.retire(tx, staged.id);
            return result;
          }
          await this.images.attach(tx, staged.id);
          await audit(
            tx,
            actorId,
            'promotion.mall.product.create',
            data.id,
            { active: values.active },
            'PromotionProduct',
          );
          return productView(row);
        }
        const previous = staged
          ? await tx.$queryRaw<{ imageFileId: string | null }[]>`
            SELECT "imageFileId" FROM "PromotionProduct"
            WHERE id = ${data.id}::uuid AND revision = ${data.revision} FOR UPDATE`
          : [];
        const updated = await tx.promotionProduct.updateMany({
          where: { id: data.id, revision: data.revision },
          data: {
            ...values,
            ...(staged && { image: null, imageFileId: staged.id }),
            revision: { increment: 1 },
          },
        });
        if (!updated.count) throw changed();
        if (staged) {
          await this.images.attach(tx, staged.id);
          if (previous[0]?.imageFileId) await this.images.retire(tx, previous[0].imageFileId);
        }
        await audit(
          tx,
          actorId,
          'promotion.mall.product.update',
          data.id,
          {
            active: values.active,
            revision: data.revision + 1,
          },
          'PromotionProduct',
        );
        return productView(
          await tx.promotionProduct.findUniqueOrThrow({
            where: { id: data.id },
            select: productSelect,
          }),
        );
      })
      .catch(async (error: unknown) => {
        if (staged) await this.images.discardPending(staged.id);
        throw error;
      });
  }

  async submit(req: AuthRequest, input: unknown): Promise<RedemptionView> {
    const data = parse(redemptionInput, input);
    const userId = req.identity.user.id;
    await this.security.limit('promotion-mall-submit', userId, 30, 3600);
    const key = this.infra.env.CHANNEL_ENCRYPTION_KEY;
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity);
      const account = await lockPromotionAccount(tx, userId);
      const existing = await tx.promotionRedemption.findUnique({
        where: { userId_requestId: { userId, requestId: data.requestId } },
      });
      if (existing) {
        if (
          data.productId !== existing.productId ||
          data.productRevision !== existing.productRevision ||
          data.alipayAccount !==
            decryptSecret(existing.encryptedAccount, key, 'promotion-redemption:' + existing.id)
        )
          throw new BillingError(409, '此兑换请求标识已用于其他内容');
        return redemptionView(existing);
      }

      await tx.$queryRaw`SELECT id FROM "PromotionProduct" WHERE id = ${data.productId}::uuid FOR SHARE`;
      const product = await tx.promotionProduct.findUnique({
        where: { id: data.productId },
        select: productSelect,
      });
      if (!product?.active || product.revision !== data.productRevision)
        throw new BillingError(409, '商品已更新或下架，请刷新商城后重试');
      if (account.balance < product.pointCost) throw new BillingError(409, '已到账推广积分不足');

      const id = randomUUID();
      const characters = Array.from(data.alipayAccount);
      const masked = '••••' + (characters.length >= 6 ? characters.slice(-3).join('') : '');
      const row = await tx.promotionRedemption.create({
        data: {
          id,
          userId,
          productId: product.id,
          productRevision: product.revision,
          productName: product.name,
          pointCost: product.pointCost,
          cashMinor: product.cashMinor,
          requestId: data.requestId,
          encryptedAccount: encryptSecret(data.alipayAccount, key, 'promotion-redemption:' + id),
          maskedAccount: masked,
        },
        select: redemptionSelect,
      });
      await postPromotionEntry(tx, {
        userId,
        redemptionId: id,
        kind: 'REDEEM',
        operationKey: 'promotion:redeem:' + id,
        delta: -product.pointCost,
        reason: '兑换现金奖励',
      });
      await audit(tx, userId, 'promotion.mall.submit', id, { productId: product.id });
      return redemptionView(row);
    });
  }

  async history(userId: string, input: unknown) {
    const raw = typeof input === 'object' && input !== null ? input : { page: input };
    const { page, status } = parse(historyQuerySchema, raw);
    const db = this.infra.database;
    const where: Prisma.PromotionRedemptionWhereInput = status
      ? { userId, status: { in: status } }
      : { userId };
    const [rows, total] = await db.$transaction(
      [
        db.promotionRedemption.findMany({
          where,
          select: redemptionSelect,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.promotionRedemption.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items: rows.map(redemptionView), total };
  }

  async queue(actorId: string, input: unknown) {
    const data = parse(
      z.object({
        page: pageInput,
        status: z
          .enum(Object.keys(redemptionStatusLabels) as (keyof typeof redemptionStatusLabels)[])
          .optional(),
      }),
      input,
    );
    const db = this.infra.database;
    const where = { status: data.status };
    const [rows, total] = await db.$transaction(
      [
        db.promotionRedemption.findMany({
          where,
          select: adminSelect,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (data.page - 1) * pageSize,
          take: pageSize,
        }),
        db.promotionRedemption.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items: rows.map((row) => adminView(row, actorId)), total };
  }

  private async claimantInactive(tx: Tx, claimedBy: string | null) {
    if (!claimedBy) return false;
    const user = await tx.user.findUnique({
      where: { id: claimedBy },
      select: { status: true, platformRole: true },
    });
    return user?.status !== 'ACTIVE' || user.platformRole !== 'ADMIN';
  }

  async detail(actorId: string, id: string) {
    const db = this.infra.database;
    const row = await db.promotionRedemption.findUnique({ where: { id }, select: adminSelect });
    if (!row) throw new BillingError(404, '兑换单不存在');
    return adminView(
      row,
      actorId,
      row.status === 'PROCESSING' && (await this.claimantInactive(db, row.claimedBy)),
    );
  }

  private async lockRedemption(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "PromotionRedemption" WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const row = await tx.promotionRedemption.findUnique({ where: { id } });
    if (!row) throw new BillingError(404, '兑换单不存在');
    return row;
  }

  async reveal(req: AuthRequest, id: string) {
    const actorId = req.identity.user.id;
    await this.security.limit('promotion-mall-reveal', actorId, 60, 60);
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      const row = await this.lockRedemption(tx, id);
      if (row.status !== 'PROCESSING' || row.claimedBy !== actorId)
        throw new BillingError(403, '领取打款的管理员才可查看完整收款账号');
      const alipayAccount = decryptSecret(
        row.encryptedAccount,
        this.infra.env.CHANNEL_ENCRYPTION_KEY,
        'promotion-redemption:' + id,
      );
      await audit(tx, actorId, 'promotion.mall.account.view', id, {});
      return { alipayAccount };
    });
  }

  async act(req: AuthRequest, id: string, input: unknown) {
    const action = parse(actionInput, input);
    const actorId = req.identity.user.id;
    await this.security.limit('promotion-mall-review', actorId, 100, 60);
    const paidMinor =
      action.action === 'confirm' ? amount(action.paidAmount, '实付金额', 2147483647n) : null;
    try {
      return await this.infra.database.$transaction(async (tx) => {
        await paymentActor(tx, req.identity, true);
        const row = await this.lockRedemption(tx, id);
        if (
          action.action === 'confirm' &&
          row.status === 'PAID' &&
          row.paidBy === actorId &&
          row.transactionNo === action.transactionNo &&
          paidMinor === BigInt(row.cashMinor)
        )
          return redemptionView(row);
        if (row.revision !== action.revision) throw changed();

        const now = new Date();
        const update = await this.transition(tx, row, actorId, now, action, paidMinor);
        const updated = await tx.promotionRedemption.update({
          where: { id },
          data: { ...update, revision: { increment: 1 } },
          select: redemptionSelect,
        });
        if (updated.status === 'REJECTED' || updated.status === 'CLOSED') {
          await postPromotionEntry(tx, {
            userId: row.userId,
            redemptionId: id,
            kind: 'REDEEM_BACK',
            operationKey: 'promotion:redeem-back:' + id,
            delta: row.pointCost,
            reason: '现金奖励兑换退回积分',
          });
        }
        await audit(tx, actorId, 'promotion.mall.' + action.action, id, {
          from: row.status,
          to: updated.status,
          ...('reason' in action ? { reason: action.reason } : {}),
        });
        return redemptionView(updated);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new BillingError(409, '支付宝交易流水号已用于其他兑换单');
      throw error;
    }
  }

  private async transition(
    tx: Tx,
    row: PromotionRedemption,
    actorId: string,
    now: Date,
    action: z.infer<typeof actionInput>,
    paidMinor: bigint | null,
  ): Promise<Prisma.PromotionRedemptionUpdateInput> {
    switch (action.action) {
      case 'approve':
      case 'reject':
        if (row.status !== 'PENDING') throw changed();
        return {
          status: action.action === 'approve' ? 'APPROVED' : 'REJECTED',
          reviewedBy: actorId,
          reviewedAt: now,
          reason: action.action === 'reject' ? action.reason : null,
        };
      case 'claim':
        if (row.status !== 'APPROVED') throw changed();
        if ((await lockPromotionAccount(tx, row.userId)).balance < 0n)
          throw new BillingError(409, '该用户推广积分余额为负，暂不能领取打款');
        return { status: 'PROCESSING', claimedBy: actorId, claimedAt: now };
      case 'close':
        if (row.status === 'APPROVED') return { status: 'CLOSED', reason: action.reason };
        break;
    }
    if (row.status !== 'PROCESSING') throw changed();
    if (row.claimedBy !== actorId && !(await this.claimantInactive(tx, row.claimedBy)))
      throw new BillingError(403, '此单由其他管理员处理');
    switch (action.action) {
      case 'confirm':
        if (paidMinor !== BigInt(row.cashMinor))
          throw new BillingError(409, '实付金额须与兑换金额一致');
        return {
          status: 'PAID',
          paidBy: actorId,
          paidAt: now,
          transactionNo: action.transactionNo,
        };
      case 'release':
        return { status: 'APPROVED', claimedBy: null, claimedAt: null };
      case 'close':
        return { status: 'CLOSED', reason: action.reason };
    }
  }
}
