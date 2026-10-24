import { createHash } from 'node:crypto';
import type { PrismaClient, Prisma } from '@prisma/client';
import { z } from 'zod';
import { WechatError } from './wechat';
import { WechatEngine } from './engine';

export function billDateWindow(date: string, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new WechatError('INVALID_BILL_DATE');
  const startsAt = new Date(`${date}T00:00:00+08:00`);
  if (
    !Number.isFinite(startsAt.getTime()) ||
    new Date(startsAt.getTime() + 8 * 3600000).toISOString().slice(0, 10) !== date
  )
    throw new WechatError('INVALID_BILL_DATE');
  const today = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  if (date >= today || now.getTime() - startsAt.getTime() > 90 * 86400000)
    throw new WechatError('INVALID_BILL_DATE');
  return { startsAt, endsAt: new Date(startsAt.getTime() + 86400000) };
}
export function yuanToMinor(value: string) {
  if (!/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,2})?$/.test(value))
    throw new WechatError('INVALID_BILL_AMOUNT');
  const [whole, cents = ''] = value.split('.');
  return BigInt(whole!) * 100n + BigInt(cents.padEnd(2, '0'));
}
export type BillRow = {
  outTradeNo: string;
  transactionId: string;
  merchantId: string;
  appId: string;
  state: string;
  amountMinor: string;
  refundMinor: string;
  time: string;
  tradeType: string;
};
// 微信账单以反引号标识文本，商品特殊字符由微信转义；兼容标准 CSV 引号，不使用浮点金额。
function csvLine(line: string) {
  const cells: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '"' && (quoted || value === '')) {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      cells.push(value.replace(/^`/, ''));
      value = '';
    } else value += c;
  }
  if (quoted) throw new WechatError('INVALID_BILL_FORMAT');
  cells.push(value.replace(/^`/, ''));
  return cells;
}
export function parseTradeBill(bytes: Buffer): BillRow[] {
  if (bytes.length > 20 * 1024 * 1024) throw new WechatError('BILL_TOO_LARGE');
  const lines = bytes
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((v) => v.trim());
  const header = csvLine(lines.shift() ?? '');
  const required = [
    '交易时间',
    '公众账号ID',
    '商户号',
    '微信订单号',
    '商户订单号',
    '交易类型',
    '交易状态',
    '货币种类',
    '订单金额',
  ];
  if (required.some((k) => !header.includes(k))) throw new WechatError('UNSUPPORTED_BILL_FORMAT');
  const rows: BillRow[] = [];
  let footer = false;
  for (const line of lines) {
    if (line.startsWith('总交易单数')) {
      footer = true;
      break;
    }
    const cells = csvLine(line);
    if (cells.length !== header.length) throw new WechatError('INVALID_BILL_FORMAT');
    const get = (key: string) => cells[header.indexOf(key)] ?? '';
    if (
      !/^[a-zA-Z0-9_|*-]{6,32}$/.test(get('商户订单号')) ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(get('微信订单号')) ||
      !['CNY', '人民币'].includes(get('货币种类'))
    )
      throw new WechatError('INVALID_BILL_FORMAT');
    rows.push({
      outTradeNo: get('商户订单号'),
      transactionId: get('微信订单号'),
      merchantId: get('商户号'),
      appId: get('公众账号ID'),
      state: get('交易状态'),
      amountMinor: yuanToMinor(get('订单金额')).toString(),
      refundMinor: yuanToMinor(get('退款金额') || '0').toString(),
      time: get('交易时间'),
      tradeType: get('交易类型'),
    });
    if (rows.length > 100000) throw new WechatError('BILL_TOO_LARGE');
  }
  if (!footer) throw new WechatError('INCOMPLETE_BILL');
  return rows;
}
export type BillDifference = {
  kind: string;
  outTradeNo: string;
  orderId: string | null;
  transactionId: string | null;
  localAmountMinor: string | null;
  wechatAmountMinor: string | null;
  note: string;
};
export class WechatReconciler {
  constructor(
    private readonly db: PrismaClient,
    private readonly engine: WechatEngine,
  ) {}
  async run(id: string) {
    const claimed = await this.db.wechatReconciliation.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'RUNNING', leaseExpiresAt: new Date(Date.now() + 300000) },
    });
    if (!claimed.count) return;
    const run = await this.db.wechatReconciliation.findUniqueOrThrow({
      where: { id },
      include: { configuration: true },
    });
    try {
      const date = run.billDate.toISOString().slice(0, 10);
      const window = billDateWindow(date);
      const client = this.engine.client(run.configuration);
      let fileHash: string | null = null;
      let noBill = false;
      let rows: BillRow[] = [];
      try {
        const meta = z
          .object({
            hash_type: z.literal('SHA1'),
            hash_value: z.string().regex(/^[a-fA-F0-9]{40}$/),
            download_url: z.string().url().max(2048),
          })
          .parse(await client.json('GET', `/v3/bill/tradebill?bill_date=${date}&bill_type=ALL`));
        const bytes = await client.download(meta.download_url);
        if (createHash('sha1').update(bytes).digest('hex') !== meta.hash_value.toLowerCase())
          throw new WechatError('BILL_HASH_MISMATCH');
        rows = parseTradeBill(bytes);
        fileHash = meta.hash_value.toLowerCase();
      } catch (error) {
        if (!(error instanceof WechatError) || error.code !== 'NO_STATEMENT_EXIST') throw error;
        noBill = true;
      }
      // 一个商户可以服务多个应用；账单按商户整体比对，并标记非本应用/非本系统订单。
      if (rows.some((r) => r.merchantId !== run.configuration.merchantId))
        throw new WechatError('BILL_MERCHANT_MISMATCH');
      const dayLocals = await this.db.wechatPayment.findMany({
        where: {
          configuration: { merchantId: run.configuration.merchantId },
          successAt: { gte: window.startsAt, lt: window.endsAt },
        },
        include: { order: true, configuration: { select: { appId: true } } },
      });
      const allLocals = new Map(dayLocals.map((p) => [p.id, p]));
      for (let start = 0; start < rows.length; start += 5000) {
        const batch = await this.db.wechatPayment.findMany({
          where: {
            configuration: { merchantId: run.configuration.merchantId },
            outTradeNo: { in: rows.slice(start, start + 5000).map((r) => r.outTradeNo) },
          },
          include: { order: true, configuration: { select: { appId: true } } },
        });
        for (const p of batch) allLocals.set(p.id, p);
      }
      const locals = [...allLocals.values()];
      const byNo = new Map(locals.map((p) => [p.outTradeNo, p]));
      const seen = new Set<string>();
      const details: BillDifference[] = [];
      let differenceCount = 0;
      let matched = 0;
      let wxTotal = 0n;
      let localTotal = 0n;
      const add = (d: BillDifference) => {
        differenceCount++;
        if (details.length < 1000) details.push(d);
      };
      for (const local of locals)
        if (
          local.successAt &&
          local.successAt >= window.startsAt &&
          local.successAt < window.endsAt
        )
          localTotal += local.order.amountMinor;
      for (const row of rows) {
        const local = byNo.get(row.outTradeNo);
        const base = {
          outTradeNo: row.outTradeNo,
          transactionId: row.transactionId,
          orderId: local?.orderId ?? null,
          localAmountMinor: local?.order.amountMinor.toString() ?? null,
          wechatAmountMinor: row.amountMinor,
        };
        if (seen.has(row.outTradeNo)) {
          add({ ...base, kind: 'DUPLICATE_ROW', note: '同一订单多行，请核对退款明细' });
          continue;
        }
        seen.add(row.outTradeNo);
        wxTotal += BigInt(row.amountMinor);
        if (!local) {
          add({
            ...base,
            kind: 'WECHAT_ONLY',
            note:
              row.appId === run.configuration.appId
                ? '微信有账，本系统无对应订单'
                : '此商户的其他应用订单',
          });
          continue;
        }
        if (row.appId !== local.configuration.appId || row.tradeType !== 'NATIVE') {
          add({ ...base, kind: 'IDENTITY_MISMATCH', note: 'AppID 或交易类型不同' });
          continue;
        }
        if (row.amountMinor !== local.order.amountMinor.toString()) {
          add({ ...base, kind: 'AMOUNT_MISMATCH', note: '订单金额不同' });
          continue;
        }
        if (row.state === 'REFUND' || BigInt(row.refundMinor) > 0n) {
          add({ ...base, kind: 'REFUND_REVIEW', note: '微信账单包含退款，需核对退款及套餐权益' });
          continue;
        }
        if (row.state !== 'SUCCESS') {
          add({ ...base, kind: 'STATE_MISMATCH', note: '账单交易状态不是成功' });
          continue;
        }
        if (
          local.successAt &&
          (local.successAt < window.startsAt || local.successAt >= window.endsAt)
        ) {
          add({ ...base, kind: 'DATE_MISMATCH', note: '本地到账日期与微信账单日期不一致' });
          continue;
        }
        if (local.transactionId !== row.transactionId) {
          add({
            ...base,
            kind: 'TRANSACTION_MISMATCH',
            note: '微信交易号不一致或本地尚未收到付款结果',
          });
          continue;
        }
        if (
          local.status !== 'SUCCESS' ||
          local.order.status !== 'PAID' ||
          local.fulfillment !== 'FULFILLED'
        ) {
          add({ ...base, kind: 'UNFULFILLED', note: '已到账但套餐状态需核对' });
          continue;
        }
        matched++;
      }
      for (const local of locals)
        if (
          local.successAt &&
          local.successAt >= window.startsAt &&
          local.successAt < window.endsAt &&
          !seen.has(local.outTradeNo)
        )
          add({
            kind: 'LOCAL_ONLY',
            outTradeNo: local.outTradeNo,
            orderId: local.orderId,
            transactionId: local.transactionId,
            localAmountMinor: local.order.amountMinor.toString(),
            wechatAmountMinor: null,
            note: '本地已到账，但微信当日账单没有该订单',
          });
      const totals = {
        billRows: rows.length,
        localRows: locals.filter(
          (l) => l.successAt && l.successAt >= window.startsAt && l.successAt < window.endsAt,
        ).length,
        matched,
        differenceCount,
        wechatAmountMinor: wxTotal.toString(),
        localAmountMinor: localTotal.toString(),
        truncated: differenceCount > details.length,
      };
      await this.db.$transaction(async (tx) => {
        const current = await tx.wechatReconciliation.findUniqueOrThrow({ where: { id } });
        if (current.status !== 'RUNNING') return;
        await tx.wechatReconciliation.update({
          where: { id },
          data: {
            status: noBill ? 'NO_BILL' : 'COMPLETED',
            errorCode: noBill ? 'NO_STATEMENT_EXIST' : null,
            fileHash,
            totals,
            differences: details as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
            leaseExpiresAt: null,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: run.createdBy,
            action: 'payment.reconciliation-complete',
            targetType: 'WechatReconciliation',
            targetId: id,
            detail: { date, ...totals },
          },
        });
      });
    } catch (error) {
      const code =
        error instanceof WechatError
          ? error.code
          : error instanceof z.ZodError
            ? 'INVALID_BILL_RESPONSE'
            : 'RECONCILIATION_ERROR';
      await this.db.wechatReconciliation.updateMany({
        where: { id, status: 'RUNNING' },
        data: {
          status: code === 'NO_STATEMENT_EXIST' ? 'NO_BILL' : 'FAILED',
          errorCode: code,
          completedAt: new Date(),
          leaseExpiresAt: null,
        },
      });
    }
  }
  async tick() {
    await this.db.wechatReconciliation.updateMany({
      where: { status: 'RUNNING', leaseExpiresAt: { lte: new Date() } },
      data: {
        status: 'FAILED',
        errorCode: 'WORKER_INTERRUPTED',
        completedAt: new Date(),
        leaseExpiresAt: null,
      },
    });
    const jobs = await this.db.wechatReconciliation.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: 2,
      select: { id: true },
    });
    for (const j of jobs) await this.run(j.id);
  }
}
