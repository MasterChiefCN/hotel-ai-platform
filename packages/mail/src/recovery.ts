import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { Environment } from '../../config/src';
import { decryptSecret, encryptSecret, tokenHash } from '../../security/src';
import { sendPlatformMail } from './index';
import { platformMailSchema } from './templates';

const topic = 'auth.recovery-mail';
const addressFields = {
  to: z.email(),
  verificationId: z.string().length(64).optional(),
};
const queuedMailSchema = z
  .object({
    version: z.literal(2),
    ...addressFields,
    message: platformMailSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.message.template === 'RESET_PASSWORD_CODE') !== Boolean(value.verificationId))
      ctx.addIssue({ code: 'custom', message: 'MAIL_PROOF_REQUIRED' });
  });
// 兼容升级前队列中的加密纯文本事件，不从正文猜测邮件类型。
const messageSchema = z.union([
  queuedMailSchema,
  z
    .object({
      ...addressFields,
      subject: z.string().max(150),
      text: z.string().max(2000),
    })
    .strict(),
]);
type RecoveryMessage = Omit<z.infer<typeof queuedMailSchema>, 'version'>;

export async function queueRecoveryMail(
  tx: Prisma.TransactionClient,
  key: string,
  message: RecoveryMessage,
) {
  const queued = queuedMailSchema.parse({ version: 2, ...message });
  const id = randomUUID();
  await tx.outboxEvent.create({
    data: {
      id,
      topic,
      dedupeKey: `recovery:${id}`,
      payload: {
        encryptedMessage: encryptSecret(JSON.stringify(queued), key, `recovery-mail:${id}`),
      },
    },
  });
}

// 持久化异步投递使匿名申请不等待 SMTP，避免用响应时间探测已注册邮箱。
export class RecoveryMailer {
  constructor(
    private readonly db: PrismaClient,
    private readonly env: Environment,
  ) {}

  async tick() {
    const now = new Date();
    const available = {
      topic,
      publishedAt: null,
      nextAttemptAt: { lte: now },
      OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
    };
    const events = await this.db.outboxEvent.findMany({
      where: available,
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    const result = { sent: 0, failed: 0, skipped: 0 };
    for (const event of events) {
      const lease = new Date(Date.now() + 120000);
      const claimed = await this.db.outboxEvent.updateMany({
        where: { ...available, id: event.id, attempts: event.attempts },
        data: { leaseExpiresAt: lease, attempts: { increment: 1 } },
      });
      if (!claimed.count) continue;
      const finish = (lastError: string | null = null) =>
        this.db.outboxEvent.updateMany({
          where: { id: event.id, leaseExpiresAt: lease, publishedAt: null },
          data: { publishedAt: new Date(), leaseExpiresAt: null, payload: {}, lastError },
        });
      try {
        if (event.attempts >= 3 || Date.now() - event.createdAt.getTime() > 86400000) {
          await finish('MAIL_RETRY_EXHAUSTED');
          result.skipped++;
          continue;
        }
        const { encryptedMessage } = z
          .object({ encryptedMessage: z.string() })
          .parse(event.payload);
        const message = messageSchema.parse(
          JSON.parse(
            decryptSecret(
              encryptedMessage,
              this.env.CHANNEL_ENCRYPTION_KEY,
              `recovery-mail:${event.id}`,
            ),
          ),
        );
        if (message.verificationId) {
          const proof = await this.db.emailVerification.findUnique({
            where: { id: message.verificationId },
          });
          const [policy, user] = await Promise.all([
            this.db.platformSettings.findUnique({ where: { id: 'default' } }),
            proof?.userId ? this.db.user.findUnique({ where: { id: proof.userId } }) : null,
          ]);
          if (
            !proof ||
            proof.purpose !== 'RESET_PASSWORD' ||
            proof.consumedAt ||
            proof.expiresAt <= new Date() ||
            proof.attempts >= 5 ||
            policy?.authPolicyVersion !== proof.policyVersion ||
            !user ||
            user.status !== 'ACTIVE' ||
            !user.emailVerifiedAt ||
            user.email !== message.to ||
            proof.email !== user.email ||
            proof.credentialHash !== tokenHash(user.passwordHash)
          ) {
            await finish('MAIL_PROOF_INVALID');
            result.skipped++;
            continue;
          }
        }
        await sendPlatformMail(
          this.db,
          this.env,
          message.to,
          'message' in message ? message.message : { subject: message.subject, text: message.text },
          true,
        );
        await finish();
        result.sent++;
      } catch {
        // 只保存固定错误码；日志和错误列不保存邮箱、正文、验证码或 SMTP 报文。
        if (event.attempts >= 2) await finish('MAIL_DELIVERY_FAILED');
        else
          await this.db.outboxEvent.updateMany({
            where: { id: event.id, leaseExpiresAt: lease, publishedAt: null },
            data: {
              leaseExpiresAt: null,
              nextAttemptAt: new Date(Date.now() + 60000),
              lastError: 'MAIL_DELIVERY_FAILED',
            },
          });
        result.failed++;
      }
    }
    return result;
  }
}
